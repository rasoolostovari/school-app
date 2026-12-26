const db = require('../../config/database');
const { insertAndReturn, updateAndReturn } = require('../../utils/dbHelpers');
const {
  isSchoolAdmin,
  assertOwnsClass,
  forbiddenError,
  notFoundError,
} = require('../../middleware/auth');
const {
  getParentChildIds,
  getStudentParentIds,
  getClassStudentIds,
  getClassTeacherIds,
} = require('../../utils/parentLinkHelper');
const {
  emitToUsers,
  emitToClassFeed,
  emitToSchoolAdmins,
  emitNotifications,
} = require('../../utils/realtime');

class AssignmentService {
  async create(teacherId, classId, { title, description, due_date, allow_late, attachments }, currentUser = null) {
    const cls = currentUser ? await assertOwnsClass(currentUser, classId) : await db('classes').where({ id: classId }).first();

    const rawAttachments = Array.isArray(attachments)
      ? JSON.stringify(attachments)
      : (typeof attachments === 'string' ? attachments : '[]');

    const assignment = await insertAndReturn(db, 'assignments', {
      class_id: classId,
      teacher_id: teacherId,
      title,
      description: description || '',
      due_date: due_date || null,
      allow_late: allow_late ? 1 : 0,
      attachments: rawAttachments,
    });

    try {
      const schoolId = cls?.school_id || currentUser?.school_id || null;
      const studentIds = await getClassStudentIds(classId, schoolId);
      const { allParentIds: parentIds } = await getStudentParentIds(studentIds, schoolId);
      const createdNotifs = [];
      for (const uid of studentIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: uid,
          type: 'assignment',
          title: 'تکلیف جدید',
          body: `تکلیف "${title}" در کلاس ${cls?.name || ''} اضافه شد`,
          data: JSON.stringify({ assignment_id: assignment.id, class_id: classId }),
        }).catch(() => null);
        if (n) createdNotifs.push(n);
      }
      for (const pid of parentIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: pid,
          type: 'assignment',
          title: 'تکلیف جدید فرزند شما',
          body: `تکلیف "${title}" در کلاس ${cls?.name || ''} ثبت شد`,
          data: JSON.stringify({ assignment_id: assignment.id, class_id: classId }),
        }).catch(() => null);
        if (n) createdNotifs.push(n);
      }
      emitNotifications(createdNotifs);
      const payload = { assignment_id: assignment.id, class_id: classId, title };
      emitToClassFeed(classId, 'assignment:created', payload);
      emitToUsers([...studentIds, ...parentIds], 'assignment:created', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'assignment:created', payload);
    } catch (notifErr) {
      console.warn('Could not dispatch notifications:', notifErr.message);
    }
    return assignment;
  }

  async getByClass(classId, userId, role, currentUser = null) {
    const assignments = await db('assignments').where({ class_id: classId }).orderBy('created_at', 'desc');
    if (assignments.length === 0) return assignments;

    const assignmentIds = assignments.map((a) => a.id);
    const normRole = String(role || '').toLowerCase();
    const isAdminOrTeacher = normRole === 'teacher' || isSchoolAdmin(currentUser || { role });

    for (const a of assignments) {
      if (typeof a.attachments === 'string') {
        try { a.attachments = JSON.parse(a.attachments); } catch (_e) { a.attachments = []; }
      } else if (!a.attachments) {
        a.attachments = [];
      }
    }

    if (normRole === 'student') {
      const subs = await db('submissions')
        .whereIn('assignment_id', assignmentIds)
        .andWhere({ student_id: userId });
      const subByAssignment = new Map(subs.map((s) => [s.assignment_id, s]));
      for (const a of assignments) {
        a.submission = subByAssignment.get(a.id) || null;
      }
    } else if (normRole === 'parent') {
      const cls = await db('classes').where({ id: classId }).first('school_id');
      const childIds = await getParentChildIds(currentUser || userId, cls?.school_id || currentUser?.school_id);
      if (childIds.length > 0) {
        const subs = await db('submissions')
          .whereIn('assignment_id', assignmentIds)
          .whereIn('student_id', childIds);
        const subByAssignment = new Map();
        for (const s of subs) {
          if (!subByAssignment.has(s.assignment_id)) subByAssignment.set(s.assignment_id, s);
        }
        const childUser = await db('users').whereIn('id', childIds).first('display_name');
        for (const a of assignments) {
          a.submission = subByAssignment.get(a.id) || null;
          if (childUser) a.child_name = childUser.display_name;
        }
      } else {
        for (const a of assignments) a.submission = null;
      }
    } else if (isAdminOrTeacher) {
      const statsRows = await db('submissions')
        .whereIn('assignment_id', assignmentIds)
        .select(
          'assignment_id',
          db.raw('COUNT(*) as total'),
          db.raw("COUNT(CASE WHEN status = 'graded' THEN 1 END) as graded")
        )
        .groupBy('assignment_id');
      const statsByAssignment = new Map(statsRows.map((r) => [r.assignment_id, r]));
      for (const a of assignments) {
        const st = statsByAssignment.get(a.id);
        a.submission_count = parseInt(st ? st.total : 0, 10);
        a.graded_count = parseInt(st ? st.graded : 0, 10);
      }
    }
    return assignments;
  }

  async getAllUserAssignments(userId, role, schoolId = null) {
    const user = schoolId ? { id: userId, role, school_id: schoolId } : await db('users').where({ id: userId }).first();
    const effectiveSchoolId = user?.school_id;
    if (!effectiveSchoolId) return [];

    const normRole = String(role || '').toLowerCase();
    const adminUser = isSchoolAdmin(user);

    let assignmentsQuery = db('assignments')
      .join('classes', 'classes.id', 'assignments.class_id')
      .where('classes.school_id', effectiveSchoolId)
      .select(
        'assignments.*',
        'classes.name as class_name',
        'classes.subject as class_subject',
        'classes.grade as class_grade'
      );

    let childIds = [];
    if (adminUser) {
      // School admins see assignments in their own school only
    } else if (normRole === 'teacher' || normRole === 'counselor') {
      assignmentsQuery = assignmentsQuery.where(function () {
        this.where({ 'assignments.teacher_id': userId })
          .orWhere({ 'classes.teacher_id': userId })
          .orWhereIn(
            'assignments.class_id',
            db('class_members')
              .where({ user_id: userId, role: 'teacher' })
              .select('class_id')
          );
      });
    } else if (normRole === 'parent') {
      childIds = await getParentChildIds(user, effectiveSchoolId);
      if (childIds.length === 0) return [];
      const classIds = await db('class_members').whereIn('user_id', childIds).pluck('class_id');
      if (classIds.length === 0) return [];
      assignmentsQuery = assignmentsQuery.whereIn('assignments.class_id', classIds);
    } else {
      const classIds = await db('class_members').where({ user_id: userId }).pluck('class_id');
      if (classIds.length === 0) return [];
      assignmentsQuery = assignmentsQuery.whereIn('assignments.class_id', classIds);
    }

    const assignments = await assignmentsQuery.orderBy('assignments.created_at', 'desc');
    if (assignments.length === 0) return assignments;

    const assignmentIds = assignments.map((a) => a.id);

    let subByAssignment = new Map();
    let statsByAssignment = new Map();
    let childName = null;

    if (normRole === 'student') {
      const subs = await db('submissions')
        .whereIn('assignment_id', assignmentIds)
        .andWhere({ student_id: userId });
      subByAssignment = new Map(subs.map((s) => [s.assignment_id, s]));
    } else if (normRole === 'parent' && childIds.length > 0) {
      const subs = await db('submissions')
        .whereIn('assignment_id', assignmentIds)
        .whereIn('student_id', childIds);
      for (const s of subs) {
        if (!subByAssignment.has(s.assignment_id)) {
          subByAssignment.set(s.assignment_id, s);
        }
      }
      const childUser = await db('users').whereIn('id', childIds).first('display_name');
      if (childUser) childName = childUser.display_name;
    } else if (normRole === 'teacher' || normRole === 'counselor' || adminUser) {
      const statsRows = await db('submissions')
        .whereIn('assignment_id', assignmentIds)
        .select(
          'assignment_id',
          db.raw('COUNT(*) as total'),
          db.raw("COUNT(CASE WHEN status = 'graded' THEN 1 END) as graded")
        )
        .groupBy('assignment_id');
      statsByAssignment = new Map(statsRows.map((r) => [r.assignment_id, r]));
    }

    for (const a of assignments) {
      if (typeof a.attachments === 'string') {
        try { a.attachments = JSON.parse(a.attachments); } catch (_e) { a.attachments = []; }
      }
      if (normRole === 'student') {
        a.submission = subByAssignment.get(a.id) || null;
      } else if (normRole === 'parent') {
        a.submission = subByAssignment.get(a.id) || null;
        if (childName) a.child_name = childName;
      } else if (normRole === 'teacher' || normRole === 'counselor' || adminUser) {
        const st = statsByAssignment.get(a.id);
        a.submission_count = parseInt(st ? st.total : 0, 10);
        a.graded_count = parseInt(st ? st.graded : 0, 10);
      }
    }
    return assignments;
  }

  async getById(assignmentId, userId, role, classId = null, currentUser = null) {
    const assignment = await db('assignments')
      .join('classes', 'classes.id', 'assignments.class_id')
      .where({ 'assignments.id': assignmentId })
      .select(
        'assignments.*',
        'classes.name as class_name',
        'classes.subject as class_subject',
        'classes.grade as class_grade',
        'classes.school_id as class_school_id',
        'classes.teacher_id as class_teacher_id'
      )
      .first();

    if (!assignment) return null;

    if (classId && assignment.class_id !== classId) {
      throw forbiddenError('این تکلیف متعلق به کلاس انتخاب‌شده نیست');
    }
    if (currentUser) {
      await assertOwnsClass(currentUser, assignment.class_id, { allowEnrolled: true });
    }

    if (typeof assignment.attachments === 'string') {
      try { assignment.attachments = JSON.parse(assignment.attachments); } catch (_e) { assignment.attachments = []; }
    }

    const canManage = (role === 'teacher' && assignment.class_teacher_id === userId)
      || (isSchoolAdmin(currentUser || { role }) && (!currentUser || assignment.class_school_id === currentUser.school_id));

    if (canManage) {
      assignment.submissions = await db('submissions')
        .join('users', 'users.id', 'submissions.student_id')
        .where({ assignment_id: assignmentId })
        .select('submissions.*', 'users.display_name as student_name')
        .orderBy('submissions.submitted_at', 'desc');
    } else if (String(role || '').toLowerCase() === 'parent') {
      const childIds = await getParentChildIds(currentUser || userId, assignment.class_school_id);
      assignment.submission = childIds.length > 0
        ? (await db('submissions').where({ assignment_id: assignmentId }).whereIn('student_id', childIds).first() || null)
        : null;
      if (childIds.length > 0) {
        const childUser = await db('users').whereIn('id', childIds).first('display_name');
        if (childUser) assignment.child_name = childUser.display_name;
      }
    } else {
      assignment.submission = await db('submissions').where({ assignment_id: assignmentId, student_id: userId }).first();
    }
    return assignment;
  }

  async submit(assignmentId, studentId, { files, student_note }, classId = null, currentUser = null) {
    const assignment = await db('assignments').where({ id: assignmentId }).first();
    if (!assignment) {
      throw notFoundError('تکلیف یافت نشد');
    }
    if (classId && assignment.class_id !== classId) {
      throw forbiddenError('این تکلیف متعلق به کلاس انتخاب‌شده نیست');
    }
    if (currentUser) {
      await assertOwnsClass(currentUser, assignment.class_id, { allowEnrolled: true });
    }

    const isAllowLate = assignment.allow_late === true || assignment.allow_late === 1 || assignment.allow_late === '1' || assignment.allow_late === 'true';
    const isLate = assignment.due_date && new Date() > new Date(assignment.due_date);
    if (isLate && !isAllowLate) {
      const e = new Error('مهلت ارسال این تکلیف به پایان رسیده و طبق تنظیم دبیر امکان آپلود بسته شده است ⛔');
      e.statusCode = 400;
      throw e;
    }

    const existing = await db('submissions').where({ assignment_id: assignmentId, student_id: studentId }).first();
    const saved = existing
      ? await updateAndReturn(db, 'submissions', { id: existing.id }, {
          files: JSON.stringify(files || []),
          student_note,
          status: isLate ? 'late' : 'submitted',
          submitted_at: new Date().toISOString(),
        })
      : await insertAndReturn(db, 'submissions', {
          assignment_id: assignmentId,
          student_id: studentId,
          files: JSON.stringify(files || []),
          student_note,
          status: isLate ? 'late' : 'submitted',
        });

    try {
      const cls = await db('classes').where({ id: assignment.class_id }).first('id', 'school_id', 'name', 'teacher_id');
      const schoolId = cls?.school_id || currentUser?.school_id || null;
      const teacherIds = await getClassTeacherIds(assignment.class_id, schoolId);
      const { allParentIds: parentIds } = await getStudentParentIds([studentId], schoolId);
      const studentName = currentUser?.display_name || (await db('users').where({ id: studentId }).first('display_name'))?.display_name || 'دانش‌آموز';
      const notifs = [];
      for (const tid of teacherIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: tid,
          type: 'assignment',
          title: 'تحویل تکلیف جدید',
          body: `${studentName} پاسخ تکلیف «${assignment.title}» را ارسال کرد`,
          data: JSON.stringify({ assignment_id: assignmentId, class_id: assignment.class_id, submission_id: saved?.id, student_id: studentId }),
        }).catch(() => null);
        if (n) notifs.push(n);
      }
      emitNotifications(notifs);
      const payload = { assignment_id: assignmentId, class_id: assignment.class_id, submission_id: saved?.id, student_id: studentId };
      emitToUsers([...teacherIds, ...parentIds, studentId], 'assignment:submitted', payload);
      emitToClassFeed(assignment.class_id, 'assignment:submitted', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'assignment:submitted', payload);
    } catch (_e) {}

    return saved;
  }

  async grade(submissionId, { grade, feedback_text, feedback_audio_url }, assignmentId = null, classId = null, currentUser = null) {
    const sub = await db('submissions').where({ id: submissionId }).first();
    if (!sub) {
      throw notFoundError('پاسخ تکلیف یافت نشد');
    }
    if (assignmentId && sub.assignment_id !== assignmentId) {
      throw forbiddenError('این پاسخ متعلق به تکلیف انتخاب‌شده نیست');
    }

    const assignment = await db('assignments').where({ id: sub.assignment_id }).first();
    if (!assignment) {
      throw notFoundError('تکلیف یافت نشد');
    }
    if (classId && assignment.class_id !== classId) {
      throw forbiddenError('این تکلیف متعلق به کلاس انتخاب‌شده نیست');
    }
    const cls = currentUser ? await assertOwnsClass(currentUser, assignment.class_id) : await db('classes').where({ id: assignment.class_id }).first('id', 'school_id');

    const updated = await updateAndReturn(db, 'submissions', { id: submissionId }, {
      grade,
      feedback_text,
      feedback_audio_url,
      status: 'graded',
      graded_at: new Date().toISOString(),
    });

    if (updated) {
      const schoolId = cls?.school_id || currentUser?.school_id || null;
      const notifs = [];
      const stuNotif = await insertAndReturn(db, 'notifications', {
        user_id: updated.student_id,
        type: 'grade',
        title: 'نمره جدید ثبت شد',
        body: `نمره ${grade} برای تکلیف «${assignment.title}» ثبت شد`,
        data: JSON.stringify({ assignment_id: updated.assignment_id, submission_id: updated.id, class_id: assignment.class_id }),
      }).catch(() => null);
      if (stuNotif) notifs.push(stuNotif);

      const { allParentIds: parentIds } = await getStudentParentIds([updated.student_id], schoolId);
      const stuUser = await db('users').where({ id: updated.student_id }).first('display_name');
      for (const pid of parentIds) {
        const pn = await insertAndReturn(db, 'notifications', {
          user_id: pid,
          type: 'grade',
          title: 'ثبت نمره تکلیف فرزند شما',
          body: `نمره ${grade} برای تکلیف «${assignment.title}» (${stuUser?.display_name || 'فرزند شما'}) ثبت شد`,
          data: JSON.stringify({ assignment_id: updated.assignment_id, submission_id: updated.id, class_id: assignment.class_id, student_id: updated.student_id }),
        }).catch(() => null);
        if (pn) notifs.push(pn);
      }
      emitNotifications(notifs);
      const payload = { assignment_id: updated.assignment_id, submission_id: updated.id, class_id: assignment.class_id, student_id: updated.student_id, grade };
      emitToUsers([updated.student_id, ...parentIds], 'assignment:graded', payload);
      emitToClassFeed(assignment.class_id, 'assignment:graded', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'assignment:graded', payload);
    }
    return updated;
  }
}

module.exports = new AssignmentService();
