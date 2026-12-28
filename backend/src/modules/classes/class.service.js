const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../../config/database');
const { generateId, insertAndReturn, updateAndReturn } = require('../../utils/dbHelpers');
const {
  isSchoolAdmin,
  assertSameSchool,
  assertOwnsClass,
  forbiddenError,
  notFoundError,
} = require('../../middleware/auth');
const {
  matchSchoolStudent,
  isExactStudentMatch,
  buildRosterGroupSnapshot,
  parseRosterGroupRow,
} = require('../../utils/classRosterHelper');
const { getParentChildIds, getStudentParentIds } = require('../../utils/parentLinkHelper');
const {
  emitToUsers,
  emitToClassFeed,
  emitToSchool,
  emitToSchoolAdmins,
  emitNotifications,
  refreshUserRooms,
} = require('../../utils/realtime');

function sanitizeClassSecrets(cls) {
  if (!cls) return cls;
  const copy = { ...cls };
  delete copy.skyroom_api_key;
  delete copy.bbb_secret;
  return copy;
}

class ClassService {
  generateJoinCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }

  toAsciiDigits(raw) {
    return String(raw || '')
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  }

  normalizeGradeLabel(rawGrade) {
    return this.toAsciiDigits(rawGrade)
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/پایه/g, '')
      .replace(/[\u200c\s]+/g, ' ')
      .trim()
      .toLowerCase();
  }

  extractGradeNumber(rawGrade) {
    const norm = this.normalizeGradeLabel(rawGrade);
    if (!norm) return null;
    const wordMap = [
      ['دوازدهم', 12],
      ['یازدهم', 11],
      ['دهم', 10],
      ['نهم', 9],
      ['هشتم', 8],
      ['هفتم', 7],
      ['ششم', 6],
      ['پنجم', 5],
      ['چهارم', 4],
      ['سوم', 3],
      ['دوم', 2],
      ['اول', 1],
    ];
    for (const [word, num] of wordMap) {
      if (norm.includes(word)) return num;
    }
    const digitMatch = norm.match(/\b(1[0-2]|[1-9])\b/);
    return digitMatch ? parseInt(digitMatch[1], 10) : null;
  }

  gradesMatch(studentGradeRaw, classGradeRaw) {
    const sNorm = this.normalizeGradeLabel(studentGradeRaw);
    const cNorm = this.normalizeGradeLabel(classGradeRaw);
    if (!sNorm || !cNorm) return false;
    const sNum = this.extractGradeNumber(sNorm);
    const cNum = this.extractGradeNumber(cNorm);
    if (sNum !== null && cNum !== null) {
      return sNum === cNum;
    }
    return sNorm === cNorm || sNorm.includes(cNorm) || cNorm.includes(sNorm);
  }

  majorsCompatible(studentMajorRaw, classMajorRaw) {
    const sMaj = this.normalizeGradeLabel(studentMajorRaw);
    const cMaj = this.normalizeGradeLabel(classMajorRaw);
    if (!sMaj || !cMaj) return true;
    return sMaj === cMaj || sMaj.includes(cMaj) || cMaj.includes(sMaj);
  }

  async createClass(actorOrId, { name, subject, grade, major, school_id, teacher_id, teacher_name, auto_enroll_grade = false }) {
    const actor = typeof actorOrId === 'object' && actorOrId !== null
      ? actorOrId
      : await db('users').where({ id: actorOrId }).first();

    if (!actor) {
      throw forbiddenError();
    }

    let joinCode;
    let codeExists = true;
    while (codeExists) {
      joinCode = this.generateJoinCode();
      const existing = await db('classes').where({ join_code: joinCode }).first();
      codeExists = !!existing;
    }

    const effectiveSchoolId = actor.school_id || school_id || null;
    if (school_id && actor.school_id && school_id !== actor.school_id) {
      throw forbiddenError('ایجاد کلاس برای مدرسه دیگر مجاز نیست');
    }

    let validTeacherId = actor.id;
    if (teacher_id && isSchoolAdmin(actor)) {
      const teacherById = await db('users')
        .where({ id: teacher_id, school_id: effectiveSchoolId })
        .first();
      if (teacherById) validTeacherId = teacherById.id;
    } else if (teacher_name && isSchoolAdmin(actor)) {
      const teacherByName = await db('users')
        .where({ school_id: effectiveSchoolId })
        .andWhere(function () {
          this.where('display_name', teacher_name).orWhere('username', teacher_name);
        })
        .first();
      if (teacherByName) validTeacherId = teacherByName.id;
    }

    const teacherRecord = await db('users').where({ id: validTeacherId }).first();

    const cls = await insertAndReturn(db, 'classes', {
      name,
      subject: subject || 'عمومی',
      grade: grade || 'عمومی',
      major: major ? String(major).trim() : null,
      join_code: joinCode,
      school_id: effectiveSchoolId,
      teacher_id: validTeacherId,
    });

    if (teacherRecord) {
      cls.teacher_name = teacherRecord.display_name;
      cls.teacher_username = teacherRecord.username || '';
    }

    // Auto-enroll matching students strictly inside the same school:
    // 1) Students explicitly linked to this teacher in student_teacher_links (matching grade/major, or all if general)
    // 2) If caller sets auto_enroll_grade=true, also enroll same-school students whose normalized grade (incl. Persian/Arabic digits & grade words) matches
    const enrolledStudentIds = new Set();
    if (effectiveSchoolId) {
      const normClassGrade = this.normalizeGradeLabel(cls.grade);
      const classGradeFromName =
        !normClassGrade || normClassGrade === 'عمومی' ? this.extractGradeNumber(cls.name) : null;
      const effectiveClassGrade = classGradeFromName !== null ? String(classGradeFromName) : cls.grade;
      const isGeneralGrade =
        classGradeFromName === null && (!normClassGrade || normClassGrade === 'عمومی');

      try {
        const hasLinksTable = await db.schema.hasTable('student_teacher_links');
        if (hasLinksTable && validTeacherId) {
          const linkedRows = await db('student_teacher_links as stl')
            .join('users as u', 'u.id', 'stl.student_user_id')
            .where({
              'stl.teacher_user_id': validTeacherId,
              'u.school_id': effectiveSchoolId,
              'u.role': 'student',
            })
            .select('stl.student_user_id', 'stl.grade', 'stl.major', 'u.department');

          for (const row of linkedRows) {
            const rowGrade = row.grade || row.department;
            const gradeOk =
              isGeneralGrade ||
              !this.normalizeGradeLabel(rowGrade) ||
              this.gradesMatch(rowGrade, effectiveClassGrade);
            const majorOk = this.majorsCompatible(row.major, cls.major);
            if (gradeOk && majorOk) {
              enrolledStudentIds.add(row.student_user_id);
            }
          }
        }
      } catch (_e) {}

      if (auto_enroll_grade === true) {
        try {
          const hasStudentsTable = await db.schema.hasTable('students');
          let schoolStudents = [];
          if (hasStudentsTable) {
            schoolStudents = await db('users as u')
              .leftJoin('students as st', 'st.user_id', 'u.id')
              .where({ 'u.school_id': effectiveSchoolId, 'u.role': 'student' })
              .where(function () {
                this.where('u.is_active', true).orWhere('u.is_active', 1).orWhereNull('u.is_active');
              })
              .select('u.id', 'u.department', 'st.grade as student_grade', 'st.major as student_major');
          } else {
            schoolStudents = await db('users as u')
              .where({ 'u.school_id': effectiveSchoolId, 'u.role': 'student' })
              .select('u.id', 'u.department');
          }

          for (const st of schoolStudents) {
            const stGrade = st.student_grade || st.department;
            const gradeOk =
              isGeneralGrade || this.gradesMatch(stGrade, effectiveClassGrade);
            const majorOk = this.majorsCompatible(st.student_major, cls.major);
            if (gradeOk && majorOk) {
              enrolledStudentIds.add(st.id);
            }
          }
        } catch (_e) {}
      }

      if (enrolledStudentIds.size > 0) {
        const joinedAt = new Date().toISOString();
        const studentIdList = Array.from(enrolledStudentIds);
        const existingMemberIds = new Set(
          await db('class_members').where({ class_id: cls.id }).pluck('user_id')
        );
        const toInsert = studentIdList
          .filter((sid) => !existingMemberIds.has(sid))
          .map((sid) => ({
            id: generateId(),
            class_id: cls.id,
            user_id: sid,
            role: 'student',
            joined_at: joinedAt,
          }));
        if (toInsert.length > 0) {
          await db('class_members').insert(toInsert);
          try {
            const notifRows = toInsert.map((m) => ({
              id: generateId(),
              user_id: m.user_id,
              title: `🏫 کلاس جدید: ${cls.name}`,
              body: `${teacherRecord?.display_name || 'معلم'} شما را به کلاس «${cls.name}» اضافه کرد.`,
              type: 'class_enroll',
              data: JSON.stringify({ class_id: cls.id }),
              is_read: false,
              created_at: joinedAt,
            }));
            await db('notifications').insert(notifRows);
            emitNotifications(notifRows);
          } catch (_e) {}
        }
      }
    }

    cls.students_count = enrolledStudentIds.size;
    cls.enrolled_count = enrolledStudentIds.size;

    await this.syncClassRosterGroup(cls.id);
    try {
      const enrolledList = Array.from(enrolledStudentIds);
      let parentIds = [];
      if (enrolledList.length > 0) {
        const pInfo = await getStudentParentIds(enrolledList, effectiveSchoolId).catch(() => ({ allParentIds: [] }));
        parentIds = pInfo?.allParentIds || [];
      }
      const targetUserIds = Array.from(new Set([validTeacherId, actor.id, ...enrolledList, ...parentIds]));
      await refreshUserRooms(targetUserIds);
      const payload = { class_id: cls.id, name: cls.name, teacher_id: validTeacherId };
      emitToUsers(targetUserIds, 'class:updated', payload);
      if (enrolledList.length > 0 || parentIds.length > 0) {
        emitToUsers([...enrolledList, ...parentIds], 'class:member_added', payload);
        emitToClassFeed(cls.id, 'class:roster_updated', payload);
      }
      if (effectiveSchoolId) emitToSchoolAdmins(effectiveSchoolId, 'class:updated', payload);
    } catch (_e) {}
    return sanitizeClassSecrets(cls);
  }

  async updateClass(classId, actorOrId, { name, subject, grade, teacher_id, teacher_name }) {
    const actor = typeof actorOrId === 'object' && actorOrId !== null
      ? actorOrId
      : await db('users').where({ id: actorOrId }).first();

    const cls = await assertOwnsClass(actor, classId);

    let validTeacherId = cls.teacher_id;
    if (teacher_id && isSchoolAdmin(actor)) {
      const teacherExists = await db('users')
        .where({ id: teacher_id, school_id: cls.school_id })
        .first();
      if (teacherExists) validTeacherId = teacher_id;
    } else if (teacher_name && isSchoolAdmin(actor)) {
      const teacherByName = await db('users')
        .where({ school_id: cls.school_id })
        .andWhere(function () {
          this.where('display_name', teacher_name).orWhere('username', teacher_name);
        })
        .first();
      if (teacherByName) validTeacherId = teacherByName.id;
    }

    const updates = {
      updated_at: new Date().toISOString(),
    };
    if (name && name.trim()) updates.name = name.trim();
    if (subject && subject.trim()) updates.subject = subject.trim();
    if (grade && grade.trim()) updates.grade = grade.trim();
    if (validTeacherId) updates.teacher_id = validTeacherId;

    await db('classes').where({ id: classId }).update(updates);
    const updatedCls = await db('classes')
      .leftJoin('users as teachers', 'classes.teacher_id', 'teachers.id')
      .select('classes.*', 'teachers.display_name as teacher_name')
      .where({ 'classes.id': classId })
      .first();

    await this.syncClassRosterGroup(classId);
    try {
      await refreshUserRooms([cls.teacher_id, validTeacherId]);
      const payload = { class_id: classId, teacher_id: validTeacherId };
      emitToClassFeed(classId, 'class:updated', payload);
      if (cls.school_id) emitToSchoolAdmins(cls.school_id, 'class:updated', payload);
    } catch (_e) {}
    return sanitizeClassSecrets(updatedCls);
  }

  async attachStudentCounts(classesList) {
    if (!Array.isArray(classesList) || classesList.length === 0) return classesList;
    const classIds = classesList.map((c) => c.id);
    const counts = await db('class_members')
      .whereIn('class_id', classIds)
      .andWhere(function () {
        this.where('role', 'student').orWhereNull('role');
      })
      .groupBy('class_id')
      .select('class_id')
      .count('id as count');

    const countMap = new Map();
    for (const row of counts) {
      countMap.set(row.class_id, parseInt(row.count || 0, 10));
    }

    for (const c of classesList) {
      c.students_count = countMap.get(c.id) || 0;
    }
    return classesList;
  }

  async getUserClasses(userId, role) {
    const user = await db('users').where({ id: userId }).first();
    const userSchoolId = user?.school_id || null;

    if (isSchoolAdmin({ role })) {
      if (!userSchoolId) return [];
      const list = await db('classes')
        .leftJoin('users as teachers', 'classes.teacher_id', 'teachers.id')
        .select('classes.*', 'teachers.display_name as teacher_name', 'teachers.username as teacher_username')
        .where({ 'classes.is_active': true, 'classes.school_id': userSchoolId })
        .orderBy('classes.created_at', 'desc');

      await this.attachStudentCounts(list);
      return list.map(sanitizeClassSecrets);
    }

    if (role === 'teacher') {
      let query = db('classes')
        .leftJoin('users as teachers', 'classes.teacher_id', 'teachers.id')
        .select('classes.*', 'teachers.display_name as teacher_name', 'teachers.username as teacher_username')
        .where('classes.is_active', true)
        .andWhere(function () {
          this.where('classes.teacher_id', userId).orWhereExists(function () {
            this.select('*')
              .from('class_members')
              .whereRaw('class_members.class_id = classes.id')
              .where('class_members.user_id', userId)
              .where('class_members.role', 'teacher');
          });
        });

      if (userSchoolId) {
        query = query.andWhere('classes.school_id', userSchoolId);
      }

      const list = await query.orderBy('classes.created_at', 'desc');
      await this.attachStudentCounts(list);
      return list.map(sanitizeClassSecrets);
    }

    if (role === 'parent') {
      const childIds = await getParentChildIds(user || userId, userSchoolId);
      if (childIds.length === 0) return [];

      let query = db('class_members')
        .join('classes', 'classes.id', 'class_members.class_id')
        .join('users', 'users.id', 'class_members.user_id')
        .leftJoin('users as teachers', 'classes.teacher_id', 'teachers.id')
        .whereIn('class_members.user_id', childIds)
        .andWhere({ 'classes.is_active': true });

      if (userSchoolId) {
        query = query.andWhere('classes.school_id', userSchoolId);
      }

      const results = await query
        .select(
          'classes.*',
          'teachers.display_name as teacher_name',
          'users.display_name as student_name',
          'users.id as student_id'
        )
        .orderBy('classes.created_at', 'desc');
      await this.attachStudentCounts(results);
      return results.map(sanitizeClassSecrets);
    }

    let studentQuery = db('class_members')
      .join('classes', 'classes.id', 'class_members.class_id')
      .join('users as teacher', 'teacher.id', 'classes.teacher_id')
      .where({ 'class_members.user_id': userId, 'classes.is_active': true });

    if (userSchoolId) {
      studentQuery = studentQuery.andWhere('classes.school_id', userSchoolId);
    }

    const rows = await studentQuery
      .select('classes.*', 'teacher.display_name as teacher_name')
      .orderBy('class_members.joined_at', 'desc');
    await this.attachStudentCounts(rows);
    return rows.map(sanitizeClassSecrets);
  }

  async getParentChildren(parentId) {
    const parentUser = await db('users').where({ id: parentId }).first();
    if (!parentUser) return [];

    const childIds = await getParentChildIds(parentUser, parentUser.school_id);
    if (childIds.length === 0) return [];

    let childrenQuery = db('users')
      .whereIn('id', childIds)
      .select('id', 'display_name', 'student_code', 'department', 'avatar_url', 'school_id');
    if (parentUser.school_id) {
      childrenQuery = childrenQuery.andWhere('school_id', parentUser.school_id);
    }
    const children = await childrenQuery;

    const relationMap = new Map();
    try {
      const pRows = await db('parents')
        .where({ user_id: parentId, school_id: parentUser.school_id })
        .select('student_user_id', 'relation');
      for (const r of pRows) {
        if (r.student_user_id && r.relation) relationMap.set(String(r.student_user_id), r.relation);
      }
    } catch (_e) {}
    try {
      const lRows = await db('parent_student_links')
        .where({ parent_id: parentId })
        .select('student_id', 'relation');
      for (const r of lRows) {
        if (r.student_id && r.relation && !relationMap.has(String(r.student_id))) {
          relationMap.set(String(r.student_id), r.relation);
        }
      }
    } catch (_e) {}

    let schoolNamesMap = new Map();
    const schoolIds = Array.from(new Set(children.map((c) => c.school_id).filter(Boolean)));
    if (schoolIds.length > 0) {
      try {
        const sRows = await db('schools').whereIn('id', schoolIds).select('id', 'name');
        schoolNamesMap = new Map(sRows.map((s) => [String(s.id), s.name]));
      } catch (_e) {}
    }

    const activeChildIds = children.map((c) => c.id);
    const classIdsByChild = new Map();
    const classNameById = new Map();
    try {
      let enrollQuery = db('class_members')
        .join('classes', 'classes.id', 'class_members.class_id')
        .whereIn('class_members.user_id', activeChildIds)
        .select('class_members.user_id', 'class_members.class_id', 'classes.name as class_name', 'classes.school_id');
      if (parentUser.school_id) {
        enrollQuery = enrollQuery.andWhere('classes.school_id', parentUser.school_id);
      }
      const enrollRows = await enrollQuery;
      for (const r of enrollRows) {
        const uid = String(r.user_id);
        if (!classIdsByChild.has(uid)) classIdsByChild.set(uid, new Set());
        classIdsByChild.get(uid).add(r.class_id);
        if (r.class_id && r.class_name) classNameById.set(String(r.class_id), r.class_name);
      }
    } catch (_e) {}

    const attendanceByChild = new Map();
    try {
      const attRows = await db('attendance_records')
        .whereIn('student_id', activeChildIds)
        .select('student_id', 'status');
      for (const r of attRows) {
        const uid = String(r.student_id);
        if (!attendanceByChild.has(uid)) attendanceByChild.set(uid, { total: 0, present: 0 });
        const entry = attendanceByChild.get(uid);
        entry.total += 1;
        if (r.status === 'present' || r.status === 'late') entry.present += 1;
      }
    } catch (_e) {}

    const pendingByChild = new Map();
    try {
      const allClassIds = Array.from(classNameById.keys());
      if (allClassIds.length > 0) {
        const assignRows = await db('assignments')
          .whereIn('class_id', allClassIds)
          .select('id', 'class_id');
        const assignIds = assignRows.map((a) => a.id);
        const submittedSet = new Set();
        if (assignIds.length > 0) {
          const subRows = await db('submissions')
            .whereIn('assignment_id', assignIds)
            .whereIn('student_id', activeChildIds)
            .select('assignment_id', 'student_id');
          for (const s of subRows) submittedSet.add(`${s.student_id}:${s.assignment_id}`);
        }
        for (const c of children) {
          const cidSet = classIdsByChild.get(String(c.id)) || new Set();
          let pending = 0;
          for (const a of assignRows) {
            if (cidSet.has(a.class_id) && !submittedSet.has(`${c.id}:${a.id}`)) pending += 1;
          }
          pendingByChild.set(String(c.id), pending);
        }
      }
    } catch (_e) {}

    const lastGradeByChild = new Map();
    try {
      const scoreRows = await db('gradebook_scores as gs')
        .join('gradebook_categories as gc', 'gc.id', 'gs.category_id')
        .whereIn('gs.student_id', activeChildIds)
        .orderBy('gs.graded_at', 'desc')
        .select('gs.student_id', 'gs.score', 'gc.title', 'gc.class_id');
      for (const s of scoreRows) {
        const uid = String(s.student_id);
        if (lastGradeByChild.has(uid)) continue;
        const numScore = Number(s.score);
        if (Number.isNaN(numScore)) continue;
        lastGradeByChild.set(uid, {
          score: numScore,
          title: s.title || '',
          class_name: classNameById.get(String(s.class_id)) || '',
        });
      }
    } catch (_e) {}

    return children.map((c) => {
      const uid = String(c.id);
      const classSet = classIdsByChild.get(uid) || new Set();
      const att = attendanceByChild.get(uid);
      const attendanceRate = att && att.total > 0 ? Math.round((att.present / att.total) * 100) : null;
      return {
        id: c.id,
        display_name: c.display_name,
        student_code: c.student_code,
        department: c.department,
        avatar_url: c.avatar_url,
        relation: relationMap.get(uid) || 'ولی',
        school_name: schoolNamesMap.get(String(c.school_id)) || null,
        class_count: classSet.size,
        attendance_rate: attendanceRate,
        pending_assignments: pendingByChild.has(uid) ? pendingByChild.get(uid) : 0,
        last_grade: lastGradeByChild.get(uid) || null,
      };
    });
  }

  async getClassById(classId) {
    const cls = await db('classes')
      .join('users as teacher', 'teacher.id', 'classes.teacher_id')
      .where({ 'classes.id': classId })
      .select('classes.*', 'teacher.display_name as teacher_name', 'teacher.avatar_url as teacher_avatar')
      .first();

    if (!cls) return null;

    const memberCount = await db('class_members').where({ class_id: classId }).count('id as count').first();
    cls.member_count = parseInt(memberCount.count, 10);
    return sanitizeClassSecrets(cls);
  }

  async joinClass(actorOrId, role, joinCode) {
    const actor = typeof actorOrId === 'object' && actorOrId !== null
      ? actorOrId
      : await db('users').where({ id: actorOrId }).first();

    const cls = await db('classes').where({ join_code: joinCode.toUpperCase(), is_active: true }).first();
    if (!cls) {
      throw notFoundError('کد کلاس نامعتبر است', 'Invalid class code');
    }

    assertSameSchool(actor, cls);

    const existingMember = await db('class_members').where({ class_id: cls.id, user_id: actor.id }).first();
    if (existingMember) {
      const error = new Error('شما قبلاً عضو این کلاس هستید');
      error.statusCode = 409;
      throw error;
    }

    try {
      await insertAndReturn(db, 'class_members', {
        class_id: cls.id,
        user_id: actor.id,
        role: role === 'parent' ? 'parent' : 'student',
      });
    } catch (err) {
      if (String(err.message || '').includes('UNIQUE') || err.code === 'SQLITE_CONSTRAINT') {
        const dupErr = new Error('شما قبلاً عضو این کلاس هستید');
        dupErr.statusCode = 409;
        throw dupErr;
      }
      throw err;
    }

    await this.syncClassRosterGroup(cls.id);
    try {
      await refreshUserRooms([actor.id]);
      const { allParentIds: parentIds } = await getStudentParentIds([actor.id], cls.school_id);
      if (parentIds.length > 0) await refreshUserRooms(parentIds);
      const teacherNotif = await insertAndReturn(db, 'notifications', {
        user_id: cls.teacher_id,
        type: 'class',
        title: 'عضویت جدید در کلاس',
        body: `${actor.display_name || 'کاربر جدید'} با کد کلاس به «${cls.name}» پیوست`,
        data: JSON.stringify({ class_id: cls.id, user_id: actor.id }),
      }).catch(() => null);
      if (teacherNotif) emitNotifications(teacherNotif);
      const payload = { class_id: cls.id, user_id: actor.id };
      emitToUsers([actor.id, cls.teacher_id, ...parentIds], 'class:member_added', payload);
      emitToClassFeed(cls.id, 'class:roster_updated', payload);
      if (cls.school_id) emitToSchoolAdmins(cls.school_id, 'class:roster_updated', payload);
    } catch (_e) {}
    return sanitizeClassSecrets(cls);
  }

  async getClassMembers(classId) {
    return db('class_members')
      .join('users', 'users.id', 'class_members.user_id')
      .where({ 'class_members.class_id': classId })
      .select('users.id', 'users.display_name', 'users.avatar_url', 'users.role', 'class_members.joined_at')
      .orderBy('users.display_name');
  }

  async createInviteLink(classId, actor, targetRole, maxUses = 0, expiresInHours = 48) {
    await assertOwnsClass(actor, classId);

    const token = generateId().replace(/-/g, '').substring(0, 16);
    const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();

    const invite = await insertAndReturn(db, 'invite_links', {
      class_id: classId,
      token,
      target_role: targetRole === 'parent' ? 'parent' : 'student',
      max_uses: maxUses,
      expires_at: expiresAt,
    });

    return invite;
  }

  async updateQuietHours(classId, actor, quietHours) {
    await assertOwnsClass(actor, classId);
    const updated = await updateAndReturn(db, 'classes', { id: classId }, {
      quiet_hours: JSON.stringify(quietHours),
    });
    return sanitizeClassSecrets(updated);
  }

  async deleteClass(classId, actorOrId, userRole) {
    const actor = typeof actorOrId === 'object' && actorOrId !== null
      ? actorOrId
      : await db('users').where({ id: actorOrId }).first();

    const cls = await assertOwnsClass(actor || { id: actorOrId, role: userRole }, classId);

    await db.transaction(async (trx) => {
      await trx('class_members').where({ class_id: classId }).del();
      await trx('assignments').where({ class_id: classId }).del();
      await trx('announcements').where({ class_id: classId }).del();
      await trx('invite_links').where({ class_id: classId }).del();
      await trx('messages').where({ class_id: classId }).del();
      try { await trx('class_roster_groups').where({ class_id: classId }).del(); } catch (_e) {}
      await trx('classes').where({ id: classId }).del();
    });
    try {
      const payload = { class_id: classId };
      emitToClassFeed(classId, 'class:deleted', payload);
      if (cls.school_id) emitToSchool(cls.school_id, 'class:deleted', payload);
    } catch (_e) {}
    return sanitizeClassSecrets(cls);
  }

  /**
   * ── Class Rosters & Student Database Management ──
   */
  async getClassRoster(classId, actor) {
    const cls = actor
      ? await assertOwnsClass(actor, classId)
      : await db('classes').where({ id: classId }).first();

    if (!cls) {
      throw notFoundError('کلاس مورد نظر یافت نشد');
    }

    let teacherInfo = null;
    if (cls.teacher_id) {
      teacherInfo = await db('users')
        .where({ id: cls.teacher_id })
        .select('display_name', 'username')
        .first();
    }

    const enrolledStudents = await db('class_members')
      .join('users', 'users.id', 'class_members.user_id')
      .leftJoin('students as st', 'st.user_id', 'users.id')
      .where({ 'class_members.class_id': classId })
      .where(function () {
        this.where('class_members.role', 'student')
          .orWhere('users.role', 'student');
      })
      .select(
        'users.id',
        'users.display_name',
        'users.username',
        'users.student_code',
        'users.department',
        'users.phone',
        'users.avatar_url',
        'st.education_level',
        'st.grade as student_grade',
        'st.major as student_major',
        'class_members.joined_at'
      )
      .orderBy('users.display_name');

    const studentIds = enrolledStudents.map((s) => s.id);
    const parentLinks = studentIds.length > 0
      ? await db('parent_student_links')
          .join('users', 'users.id', 'parent_student_links.parent_id')
          .whereIn('parent_student_links.student_id', studentIds)
          .select(
            'parent_student_links.student_id',
            'users.display_name as parent_name',
            'users.phone as parent_phone'
          )
      : [];

    const parentMap = new Map();
    parentLinks.forEach((p) => {
      parentMap.set(p.student_id, { name: p.parent_name, phone: p.parent_phone });
    });

    const allParents = cls.school_id
      ? await db('users')
          .where({ role: 'parent', school_id: cls.school_id })
          .select('id', 'display_name', 'phone', 'student_code')
      : [];

    allParents.forEach((p) => {
      if (p.student_code) {
        const matchingStudent = enrolledStudents.find(
          (s) => s.student_code && s.student_code.toLowerCase() === p.student_code.toLowerCase()
        );
        if (matchingStudent && !parentMap.has(matchingStudent.id)) {
          parentMap.set(matchingStudent.id, { name: p.display_name, phone: p.phone });
        }
      }
    });

    const studentsWithParent = enrolledStudents.map((s) => {
      const parent = parentMap.get(s.id);
      return {
        ...s,
        grade: s.student_grade || cls.grade || s.department || '',
        major: s.student_major || cls.major || '',
        parent_name: parent ? parent.name : null,
        parent_phone: parent ? parent.phone : null,
      };
    });

    const enrolledIds = new Set(studentIds);
    const allSchoolStudents = cls.school_id
      ? await db('users')
          .leftJoin('students as st', 'st.user_id', 'users.id')
          .where({ 'users.role': 'student', 'users.school_id': cls.school_id })
          .select(
            'users.id',
            'users.display_name',
            'users.username',
            'users.student_code',
            'users.department',
            'users.phone',
            'st.grade as student_grade',
            'st.major as student_major'
          )
          .orderBy('users.display_name')
      : [];

    const availableStudents = allSchoolStudents.filter((s) => !enrolledIds.has(s.id));

    const rosterGroup = await this.syncClassRosterGroup(cls.id);

    return {
      class: sanitizeClassSecrets({
        ...cls,
        teacher_name: teacherInfo?.display_name || cls.teacher_name || '',
        teacher_username: teacherInfo?.username || '',
      }),
      students: studentsWithParent,
      total_students: studentsWithParent.length,
      available_students: availableStudents,
      roster_group: rosterGroup,
    };
  }

  /**
   * Synchronize a class's enrolled students into the persisted `class_roster_groups` table
   * so every class roster is saved in the database as a group of people.
   */
  async syncClassRosterGroup(classId, knexInstance = db) {
    try {
      const hasTable = await knexInstance.schema.hasTable('class_roster_groups');
      if (!hasTable) return null;

      const cls = await knexInstance('classes').where({ id: classId }).first();
      if (!cls) return null;

      const enrolledStudents = await knexInstance('class_members')
        .join('users', 'users.id', 'class_members.user_id')
        .leftJoin('students as st', 'st.user_id', 'users.id')
        .where({ 'class_members.class_id': classId })
        .where(function () {
          this.where('class_members.role', 'student')
            .orWhere('users.role', 'student');
        })
        .select(
          'users.id',
          'users.display_name',
          'users.username',
          'users.student_code',
          'st.grade as student_grade',
          'st.major as student_major'
        )
        .orderBy('users.display_name');

      const snapshot = buildRosterGroupSnapshot(cls, enrolledStudents);
      const now = new Date().toISOString();

      const existing = await knexInstance('class_roster_groups')
        .where({ class_id: classId })
        .first();

      let savedRow;
      if (existing) {
        await knexInstance('class_roster_groups')
          .where({ id: existing.id })
          .update({
            ...snapshot,
            updated_at: now,
          });
        savedRow = await knexInstance('class_roster_groups').where({ id: existing.id }).first();
      } else {
        const id = generateId();
        await knexInstance('class_roster_groups').insert({
          id,
          ...snapshot,
          created_at: now,
          updated_at: now,
        });
        savedRow = await knexInstance('class_roster_groups').where({ id }).first();
      }

      return parseRosterGroupRow(savedRow);
    } catch (_err) {
      return null;
    }
  }

  /**
   * Search registered students in the class's school DB by name, @username, or student code.
   */
  async searchSchoolStudentsForClass(classId, actor, rawQuery = '') {
    const cls = await assertOwnsClass(actor, classId);
    const schoolId = cls.school_id || actor.school_id;
    if (!schoolId) {
      return {
        students: [],
        query: String(rawQuery || '').trim(),
        not_found: true,
        message: 'نام کاربری وجود ندارد',
      };
    }

    const enrolledIds = new Set(
      await db('class_members').where({ class_id: cls.id }).pluck('user_id')
    );

    const allSchoolStudents = await db('users')
      .leftJoin('students as st', 'st.user_id', 'users.id')
      .where({ 'users.role': 'student', 'users.school_id': schoolId })
      .where(function () {
        this.where('users.is_active', true).orWhere('users.is_active', 1).orWhereNull('users.is_active');
      })
      .select(
        'users.id',
        'users.display_name',
        'users.username',
        'users.student_code',
        'users.department',
        'st.education_level',
        'st.grade as student_grade',
        'st.major as student_major'
      )
      .orderBy('users.display_name');

    const cleanQuery = String(rawQuery || '').trim();
    const matched = allSchoolStudents
      .filter((s) => matchSchoolStudent(s, cleanQuery))
      .slice(0, 30)
      .map((s) => ({
        id: s.id,
        display_name: s.display_name,
        username: s.username || '',
        student_code: s.student_code || '',
        education_level: s.education_level || '',
        grade: s.student_grade || s.department || '',
        major: s.student_major || '',
        already_in_class: enrolledIds.has(s.id),
      }));

    return {
      students: matched,
      query: cleanQuery,
      not_found: matched.length === 0,
      message: matched.length === 0 ? 'نام کاربری وجود ندارد' : null,
    };
  }

  /**
   * Strictly add existing registered school students (selected from DB search or matched by name/@username)
   * into the class roster and persist the class roster group in `class_roster_groups`.
   */
  async addRegisteredStudentsToRoster(classId, actor, { student_ids = [], query = '' } = {}) {
    const cls = await assertOwnsClass(actor, classId);
    const schoolId = cls.school_id || actor.school_id;
    const requestedIds = Array.isArray(student_ids)
      ? Array.from(new Set(student_ids.map((id) => String(id || '').trim()).filter(Boolean)))
      : [];
    const cleanQuery = String(query || '').trim();

    if (requestedIds.length === 0 && !cleanQuery) {
      const err = new Error('لطفاً حداقل یک دانش‌آموز را جستجو و انتخاب کنید');
      err.statusCode = 400;
      throw err;
    }

    let targetStudents = [];

    if (requestedIds.length > 0) {
      const rows = await db('users')
        .leftJoin('students as st', 'st.user_id', 'users.id')
        .whereIn('users.id', requestedIds)
        .select(
          'users.id',
          'users.display_name',
          'users.username',
          'users.student_code',
          'users.role',
          'users.school_id',
          'users.department',
          'st.education_level',
          'st.grade as student_grade',
          'st.major as student_major'
        );

      if (rows.length !== requestedIds.length) {
        const err = new Error('نام کاربری وجود ندارد');
        err.statusCode = 404;
        throw err;
      }

      for (const row of rows) {
        assertSameSchool(actor, row);
        if (row.role !== 'student') {
          throw forbiddenError('فقط کاربران دانش‌آموز می‌توانند به لیست کلاس اضافه شوند');
        }
      }
      targetStudents = rows;
    } else {
      const schoolStudents = await db('users')
        .leftJoin('students as st', 'st.user_id', 'users.id')
        .where({ 'users.role': 'student', 'users.school_id': schoolId })
        .select(
          'users.id',
          'users.display_name',
          'users.username',
          'users.student_code',
          'users.role',
          'users.school_id',
          'users.department',
          'st.education_level',
          'st.grade as student_grade',
          'st.major as student_major'
        );

      const exactMatches = schoolStudents.filter((s) => isExactStudentMatch(s, cleanQuery));
      if (exactMatches.length > 0) {
        targetStudents = [exactMatches[0]];
      } else {
        const partialMatches = schoolStudents.filter((s) => matchSchoolStudent(s, cleanQuery));
        if (partialMatches.length === 1) {
          targetStudents = [partialMatches[0]];
        } else if (partialMatches.length === 0) {
          const err = new Error('نام کاربری وجود ندارد');
          err.statusCode = 404;
          throw err;
        } else {
          const err = new Error('چند دانش‌آموز با این نام یافت شد؛ لطفاً فرد مورد نظر را از لیست نتایج انتخاب کنید');
          err.statusCode = 400;
          throw err;
        }
      }
    }

    const result = await db.transaction(async (trx) => {
      const existingMemberIds = new Set(
        await trx('class_members').where({ class_id: cls.id }).pluck('user_id')
      );
      const hasLinksTable = await trx.schema.hasTable('student_teacher_links');
      const now = new Date().toISOString();

      const addedStudents = [];
      let alreadyEnrolledCount = 0;

      for (const st of targetStudents) {
        if (existingMemberIds.has(st.id)) {
          alreadyEnrolledCount += 1;
        } else {
          await trx('class_members').insert({
            id: generateId(),
            class_id: cls.id,
            user_id: st.id,
            role: 'student',
            joined_at: now,
          });
          existingMemberIds.add(st.id);
          addedStudents.push({
            id: st.id,
            display_name: st.display_name,
            username: st.username || '',
            student_code: st.student_code || '',
            grade: st.student_grade || cls.grade || st.department || '',
            major: st.student_major || cls.major || '',
          });
        }

        if (hasLinksTable && cls.teacher_id) {
          const existingLink = await trx('student_teacher_links')
            .where({ student_user_id: st.id, teacher_user_id: cls.teacher_id })
            .first();
          if (existingLink) {
            await trx('student_teacher_links')
              .where({ id: existingLink.id })
              .update({
                class_id: cls.id,
                grade: st.student_grade || cls.grade || existingLink.grade,
                major: st.student_major || cls.major || existingLink.major,
                updated_at: now,
              });
          } else {
            await trx('student_teacher_links').insert({
              id: generateId(),
              school_id: schoolId || null,
              student_user_id: st.id,
              teacher_user_id: cls.teacher_id,
              class_id: cls.id,
              education_level: st.education_level || null,
              grade: st.student_grade || cls.grade || null,
              major: st.student_major || cls.major || null,
              created_at: now,
              updated_at: now,
            });
          }
        }
      }

      const rosterGroup = await this.syncClassRosterGroup(cls.id, trx);
      return {
        added_students: addedStudents,
        already_enrolled_count: alreadyEnrolledCount,
        roster_group: rosterGroup,
        total_students: rosterGroup ? rosterGroup.member_count : existingMemberIds.size,
      };
    });

    return result;
  }

  async addStudentToClass(classId, actor, { student_id, display_name, student_code, department, phone, parent_name, parent_phone }) {
    const cls = await assertOwnsClass(actor, classId);
    let targetStudentId = student_id;

    if (targetStudentId) {
      const existingStudent = await db('users').where({ id: targetStudentId }).first();
      if (!existingStudent) {
        throw notFoundError('دانش‌آموز یافت نشد');
      }
      assertSameSchool(actor, existingStudent);
      if (existingStudent.role !== 'student') {
        throw forbiddenError('فقط کاربران دانش‌آموز می‌توانند به کلاس اضافه شوند');
      }
    } else {
      if (!display_name || !display_name.trim()) {
        const error = new Error('نام و نام خانوادگی دانش‌آموز الزامی است');
        error.statusCode = 400;
        throw error;
      }

      let existingUser = null;
      if (student_code && student_code.trim()) {
        existingUser = await db('users')
          .where({ student_code: student_code.trim(), school_id: cls.school_id })
          .first();
      }
      if (!existingUser && display_name && display_name.trim()) {
        existingUser = await db('users')
          .where({ display_name: display_name.trim(), role: 'student', school_id: cls.school_id })
          .first();
      }

      if (existingUser) {
        targetStudentId = existingUser.id;
        const updates = {};
        if (department && !existingUser.department) updates.department = department.trim();
        if (phone && !existingUser.phone) updates.phone = phone.trim();
        if (Object.keys(updates).length > 0) {
          await db('users').where({ id: existingUser.id }).update(updates);
        }
      } else {
        const defaultCode = student_code && student_code.trim()
          ? student_code.trim()
          : `STD-${Math.floor(10000 + Math.random() * 90000)}`;
        const password_hash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);

        try {
          const newUser = await insertAndReturn(db, 'users', {
            display_name: display_name.trim(),
            student_code: defaultCode,
            department: department ? department.trim() : null,
            phone: phone ? phone.trim() : null,
            role: 'student',
            school_id: cls.school_id,
            password_hash,
          });
          targetStudentId = newUser.id;
        } catch (insertErr) {
          const fallbackUser = await insertAndReturn(db, 'users', {
            display_name: display_name.trim(),
            student_code: `STD-${Date.now().toString().slice(-6)}`,
            department: department ? department.trim() : null,
            phone: phone ? phone.trim() : null,
            role: 'student',
            school_id: cls.school_id,
            password_hash,
          });
          targetStudentId = fallbackUser.id;
        }
      }
    }

    if (targetStudentId) {
      const alreadyMember = await db('class_members')
        .where({ class_id: cls.id, user_id: targetStudentId })
        .first();

      if (!alreadyMember) {
        await insertAndReturn(db, 'class_members', {
          class_id: cls.id,
          user_id: targetStudentId,
          role: 'student',
        });
      }
    }

    if (parent_name && parent_name.trim()) {
      try {
        const studentUser = await db('users').where({ id: targetStudentId }).first();
        const defaultParentPass = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
        let parentUser = null;
        if (parent_phone && parent_phone.trim()) {
          parentUser = await db('users')
            .where({ phone: parent_phone.trim(), role: 'parent', school_id: cls.school_id })
            .first();
        }
        if (!parentUser) {
          parentUser = await insertAndReturn(db, 'users', {
            display_name: parent_name.trim(),
            phone: parent_phone ? parent_phone.trim() : null,
            student_code: studentUser ? studentUser.student_code : null,
            role: 'parent',
            school_id: cls.school_id,
            password_hash: defaultParentPass,
          });
        }
        const existingLink = await db('parent_student_links')
          .where({ parent_id: parentUser.id, student_id: targetStudentId })
          .first();
        if (!existingLink) {
          await insertAndReturn(db, 'parent_student_links', {
            parent_id: parentUser.id,
            student_id: targetStudentId,
          });
        }
      } catch (e) {}
    }

    await this.syncClassRosterGroup(cls.id);
    try {
      if (targetStudentId) {
        await refreshUserRooms([targetStudentId]);
        const { allParentIds: parentIds } = await getStudentParentIds([targetStudentId], cls.school_id);
        if (parentIds.length > 0) await refreshUserRooms(parentIds);
        const sn = await insertAndReturn(db, 'notifications', {
          user_id: targetStudentId,
          type: 'class',
          title: 'ثبت‌نام در کلاس جدید',
          body: `شما به کلاس «${cls.name}» اضافه شدید`,
          data: JSON.stringify({ class_id: cls.id }),
        }).catch(() => null);
        if (sn) emitNotifications(sn);
        const payload = { class_id: cls.id, user_id: targetStudentId };
        emitToUsers([targetStudentId, ...parentIds, cls.teacher_id], 'class:member_added', payload);
        emitToClassFeed(cls.id, 'class:roster_updated', payload);
        if (cls.school_id) emitToSchoolAdmins(cls.school_id, 'class:roster_updated', payload);
      }
    } catch (_e) {}

    const enrolled = await db('users').where({ id: targetStudentId }).first();
    if (enrolled) delete enrolled.password_hash;
    return {
      ...(enrolled || {
        id: targetStudentId,
        display_name: display_name ? display_name.trim() : '',
        student_code: student_code || 'STD-1000',
        department: department || null,
        phone: phone || null,
      }),
      parent_name: parent_name ? parent_name.trim() : null,
      parent_phone: parent_phone ? parent_phone.trim() : null,
    };
  }

  async batchAddStudents(classId, actor, { raw_text = '', students = [] }) {
    const cls = await assertOwnsClass(actor, classId);

    const parsedList = [...students];

    if (raw_text && raw_text.trim()) {
      const lines = raw_text.split('\n');
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        const parts = line.split(/[,;\t\-–—]+/).map((p) => p.trim()).filter(Boolean);
        if (parts.length > 0) {
          const name = parts[0];
          let code = parts[1] || '';
          let dept = parts[2] || '';

          if (code && !/^\d+$/.test(code) && !dept) {
            dept = code;
            code = '';
          }

          parsedList.push({
            display_name: name,
            student_code: code,
            department: dept,
          });
        }
      }
    }

    if (parsedList.length === 0) {
      const error = new Error('هیچ نام یا اطلاعاتی برای افزودن یافت نشد');
      error.statusCode = 400;
      throw error;
    }

    const validItems = parsedList.filter((item) => item && item.display_name && item.display_name.trim());
    if (validItems.length === 0) {
      return { added_count: 0, students: [] };
    }

    // Batch-fetch existing students by student_code in this school (1 query instead of N)
    const codesToLookup = Array.from(
      new Set(
        validItems
          .map((item) => (item.student_code ? item.student_code.trim() : ''))
          .filter(Boolean)
      )
    );

    const existingUsersByCode = new Map();
    if (codesToLookup.length > 0) {
      const foundUsers = await db('users')
        .where({ school_id: cls.school_id })
        .whereIn('student_code', codesToLookup);
      for (const u of foundUsers) {
        if (u.student_code) {
          existingUsersByCode.set(u.student_code.trim(), u);
        }
      }
    }

    // Batch-fetch existing class_members for this class (1 query instead of N)
    const existingMemberIds = new Set(
      await db('class_members').where({ class_id: classId }).pluck('user_id')
    );

    const addedStudents = [];
    const newMembershipsToInsert = [];

    for (const item of validItems) {
      const cleanCode = item.student_code ? item.student_code.trim() : '';
      let studentUser = cleanCode ? existingUsersByCode.get(cleanCode) : null;

      if (!studentUser) {
        const assignedCode = cleanCode || Math.floor(100000 + Math.random() * 900000).toString();
        // Generate an independent cryptographically random password hash per student (BL-ENR-002)
        const perStudentPasswordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 8);
        studentUser = await insertAndReturn(db, 'users', {
          display_name: item.display_name.trim(),
          student_code: assignedCode,
          department: item.department ? item.department.trim() : cls.grade || null,
          role: 'student',
          school_id: cls.school_id,
          password_hash: perStudentPasswordHash,
        });
        if (cleanCode) {
          existingUsersByCode.set(cleanCode, studentUser);
        }
      }

      if (!existingMemberIds.has(studentUser.id)) {
        existingMemberIds.add(studentUser.id);
        newMembershipsToInsert.push({
          id: generateId(),
          class_id: classId,
          user_id: studentUser.id,
          role: 'student',
          joined_at: new Date().toISOString(),
        });
        const sanitizedUser = { ...studentUser };
        delete sanitizedUser.password_hash;
        addedStudents.push(sanitizedUser);
      }
    }

    if (newMembershipsToInsert.length > 0) {
      await db('class_members').insert(newMembershipsToInsert);
    }

    await this.syncClassRosterGroup(classId);
    try {
      const addedIds = addedStudents.map((s) => s.id).filter(Boolean);
      if (addedIds.length > 0) {
        await refreshUserRooms(addedIds);
        const { allParentIds: parentIds } = await getStudentParentIds(addedIds, cls.school_id);
        if (parentIds.length > 0) await refreshUserRooms(parentIds);
        emitToUsers([...addedIds, ...parentIds, cls.teacher_id], 'class:roster_updated', { class_id: classId });
      }
      emitToClassFeed(classId, 'class:roster_updated', { class_id: classId });
      if (cls.school_id) emitToSchoolAdmins(cls.school_id, 'class:roster_updated', { class_id: classId });
    } catch (_e) {}

    return {
      added_count: addedStudents.length,
      students: addedStudents,
    };
  }

  async removeStudentFromClass(classId, studentId, actor) {
    const cls = await assertOwnsClass(actor, classId);
    await db('class_members')
      .where({ class_id: classId, user_id: studentId })
      .del();
    await this.syncClassRosterGroup(classId);
    try {
      await refreshUserRooms([studentId]);
      const { allParentIds: parentIds } = await getStudentParentIds([studentId], cls.school_id);
      if (parentIds.length > 0) await refreshUserRooms(parentIds);
      const payload = { class_id: classId, user_id: studentId };
      emitToUsers([studentId, ...parentIds, cls.teacher_id], 'class:member_removed', payload);
      emitToClassFeed(classId, 'class:roster_updated', payload);
      if (cls.school_id) emitToSchoolAdmins(cls.school_id, 'class:roster_updated', payload);
    } catch (_e) {}
    return { success: true, message: 'دانش‌آموز از کلاس حذف شد' };
  }

  async updateStudentInRoster(classId, studentId, actor, { display_name, student_code, department, phone }) {
    const cls = await assertOwnsClass(actor, classId);

    const targetUser = await db('users').where({ id: studentId }).first();
    if (!targetUser) {
      throw notFoundError('دانش‌آموز یافت نشد');
    }

    assertSameSchool(actor, targetUser);

    if (targetUser.role !== 'student') {
      throw forbiddenError('فقط مشخصات دانش‌آموزان قابل ویرایش است', 'Only student records may be modified');
    }

    const membership = await db('class_members')
      .where({ class_id: cls.id, user_id: studentId })
      .first();
    if (!membership) {
      throw forbiddenError('این دانش‌آموز عضو این کلاس نیست', 'Student is not enrolled in this class');
    }

    const updateData = {};
    if (display_name !== undefined) updateData.display_name = display_name.trim();
    if (student_code !== undefined) updateData.student_code = student_code.trim();
    if (department !== undefined) updateData.department = department.trim();
    if (phone !== undefined) updateData.phone = phone.trim();

    const updated = await updateAndReturn(db, 'users', { id: studentId }, updateData);
    if (updated) delete updated.password_hash;
    return updated;
  }
}

module.exports = new ClassService();
