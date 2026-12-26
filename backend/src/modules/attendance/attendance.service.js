const db = require('../../config/database');
const { generateId, insertAndReturn, updateAndReturn } = require('../../utils/dbHelpers');
const {
  assertOwnsClass,
  assertSameSchool,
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

class AttendanceService {
  async assertSessionBelongsToClass(sessionId, classId, currentUser = null, { allowEnrolled = false } = {}) {
    const session = await db('attendance_sessions').where({ id: sessionId }).first();
    if (!session) {
      throw notFoundError('جلسه حضور و غیاب یافت نشد');
    }
    if (classId && session.class_id !== classId) {
      throw forbiddenError('این جلسه حضور و غیاب متعلق به کلاس انتخاب‌شده نیست');
    }
    if (currentUser) {
      await assertOwnsClass(currentUser, session.class_id, { allowEnrolled });
    }
    return session;
  }

  async createSession(teacherId, classId, data = {}, currentUser = null) {
    if (currentUser) {
      await assertOwnsClass(currentUser, classId);
    }

    const durationMinutes = Number(data.duration_minutes) || 15;
    const now = new Date();
    const opensAt = now.toISOString();
    const closesAt = new Date(now.getTime() + durationMinutes * 60 * 1000).toISOString();
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();

    const activeSessions = await db('attendance_sessions')
      .where({ class_id: classId, status: 'active' });
    for (const prev of activeSessions) {
      await this.closeSession(prev.id, classId);
    }

    const session = await insertAndReturn(db, 'attendance_sessions', {
      class_id: classId,
      teacher_id: teacherId,
      session_code: code,
      opens_at: opensAt,
      closes_at: closesAt,
      status: 'active',
    });

    try {
      const cls = await db('classes').where({ id: classId }).first('school_id', 'name');
      const schoolId = cls?.school_id || currentUser?.school_id || null;
      const studentIds = await getClassStudentIds(classId, schoolId);
      const { allParentIds: parentIds } = await getStudentParentIds(studentIds, schoolId);
      const notifs = [];
      for (const uid of studentIds) {
        const n = await insertAndReturn(db, 'notifications', {
          user_id: uid,
          type: 'attendance',
          title: 'شروع حضور و غیاب کلاسی',
          body: `جلسه حضور و غیاب کلاس ${cls?.name || ''} آغاز شد. لطفاً در مهلت ${durationMinutes} دقیقه حضور خود را ثبت کنید.`,
          data: JSON.stringify({ session_id: session.id, class_id: classId }),
        }).catch(() => null);
        if (n) notifs.push(n);
      }
      emitNotifications(notifs);
      const payload = { session_id: session.id, class_id: classId, status: 'active' };
      emitToClassFeed(classId, 'attendance:session_started', payload);
      emitToUsers([...studentIds, ...parentIds], 'attendance:session_started', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'attendance:session_started', payload);
    } catch (_e) {}

    return session;
  }

  async getSessionsByClass(classId) {
    const sessions = await db('attendance_sessions')
      .where({ class_id: classId })
      .orderBy('created_at', 'desc');

    const now = new Date();
    for (const s of sessions) {
      if (s.status === 'active' && s.closes_at && new Date(s.closes_at) <= now) {
        await this.closeSession(s.id, classId);
        s.status = 'closed';
      }
    }

    return sessions;
  }

  async checkIn(sessionId, studentId, classId = null, currentUser = null) {
    const session = await this.assertSessionBelongsToClass(sessionId, classId, currentUser, { allowEnrolled: true });

    const now = new Date();

    if (session.status !== 'active' || (session.closes_at && new Date(session.closes_at) <= now)) {
      if (session.status === 'active') {
        await this.closeSession(session.id, session.class_id);
      }
      const e = new Error('مهلت ربع ساعت (۱۵ دقیقه) برای اعلام حضور به پایان رسیده است');
      e.statusCode = 400;
      throw e;
    }

    // Require existing class membership — never auto-enroll students on check-in (#20/A26)
    const membership = await db('class_members')
      .where({ class_id: session.class_id, user_id: studentId })
      .first();
    if (!membership) {
      throw forbiddenError('شما عضو این کلاس نیستید');
    }

    const existing = await db('attendance_records')
      .where({ session_id: sessionId, student_id: studentId })
      .first();

    const recordedAt = now.toISOString();

    if (existing) {
      if (existing.status === 'present' || existing.status === 'late') {
        return existing;
      }
      return updateAndReturn(db, 'attendance_records', { id: existing.id }, {
        status: 'present',
        recorded_at: recordedAt,
      });
    }

    const opensAt = new Date(session.opens_at || session.created_at);
    const elapsedMinutes = (now - opensAt) / (60 * 1000);
    const isLate = elapsedMinutes > 10;

    const saved = await insertAndReturn(db, 'attendance_records', {
      session_id: sessionId,
      student_id: studentId,
      status: isLate ? 'late' : 'present',
      recorded_at: recordedAt,
    });

    try {
      const cls = await db('classes').where({ id: session.class_id }).first('school_id');
      const schoolId = cls?.school_id || currentUser?.school_id || null;
      const teacherIds = await getClassTeacherIds(session.class_id, schoolId);
      const { allParentIds: parentIds } = await getStudentParentIds([studentId], schoolId);
      const payload = { session_id: sessionId, class_id: session.class_id, student_id: studentId, status: saved.status };
      emitToClassFeed(session.class_id, 'attendance:updated', payload);
      emitToUsers([...teacherIds, ...parentIds, studentId], 'attendance:updated', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'attendance:updated', payload);
    } catch (_e) {}

    return saved;
  }

  async recordStudentAttendance(sessionId, studentId, status, classId = null, currentUser = null) {
    const session = await this.assertSessionBelongsToClass(sessionId, classId, currentUser);

    const student = await db('users').where({ id: studentId }).first();
    if (!student || student.role !== 'student') {
      throw notFoundError('دانش‌آموز یافت نشد');
    }
    if (currentUser) {
      assertSameSchool(currentUser, student);
    }

    const membership = await db('class_members')
      .where({ class_id: session.class_id, user_id: studentId })
      .first();
    if (!membership) {
      throw forbiddenError('این دانش‌آموز عضو کلاس مورد نظر نیست');
    }

    const existing = await db('attendance_records')
      .where({ session_id: sessionId, student_id: studentId })
      .first();

    const recordedAt = status === 'absent' ? null : new Date().toISOString();

    const saved = existing
      ? await updateAndReturn(db, 'attendance_records', { id: existing.id }, {
          status,
          recorded_at: recordedAt,
        })
      : await insertAndReturn(db, 'attendance_records', {
          session_id: sessionId,
          student_id: studentId,
          status,
          recorded_at: recordedAt,
        });

    try {
      const cls = await db('classes').where({ id: session.class_id }).first('school_id', 'name');
      const schoolId = cls?.school_id || currentUser?.school_id || student.school_id || null;
      const { allParentIds: parentIds } = await getStudentParentIds([studentId], schoolId);
      const statusFa = { present: 'حاضر', late: 'با تاخیر', excused: 'موجه', absent: 'غایب' }[status] || status;
      const notifs = [];
      const sn = await insertAndReturn(db, 'notifications', {
        user_id: studentId,
        type: 'attendance',
        title: `ثبت وضعیت حضور و غیاب: ${statusFa}`,
        body: `وضعیت شما در کلاس ${cls?.name || ''} به «${statusFa}» ثبت شد`,
        data: JSON.stringify({ session_id: sessionId, class_id: session.class_id, status }),
      }).catch(() => null);
      if (sn) notifs.push(sn);
      if (status === 'absent' || status === 'late' || status === 'excused') {
        for (const pid of parentIds) {
          const pn = await insertAndReturn(db, 'notifications', {
            user_id: pid,
            type: 'attendance',
            title: `وضعیت حضور فرزند شما (${student.display_name}): ${statusFa}`,
            body: `وضعیت حضور ${student.display_name} در کلاس ${cls?.name || ''} به «${statusFa}» ثبت شد`,
            data: JSON.stringify({ session_id: sessionId, class_id: session.class_id, student_id: studentId, status }),
          }).catch(() => null);
          if (pn) notifs.push(pn);
        }
      }
      emitNotifications(notifs);
      const payload = { session_id: sessionId, class_id: session.class_id, student_id: studentId, status };
      emitToClassFeed(session.class_id, 'attendance:updated', payload);
      emitToUsers([studentId, ...parentIds], 'attendance:updated', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'attendance:updated', payload);
    } catch (_e) {}

    return saved;
  }

  async closeSession(sessionId, classId = null, currentUser = null) {
    if (currentUser || classId) {
      await this.assertSessionBelongsToClass(sessionId, classId, currentUser);
    }

    let session = null;
    let absentStudentIds = [];

    await db.transaction(async (trx) => {
      session = await updateAndReturn(trx, 'attendance_sessions', { id: sessionId }, { status: 'closed' });
      if (!session) return;

      const classMembers = await trx('class_members')
        .where({ class_id: session.class_id })
        .andWhere(function () {
          this.where('role', 'student').orWhereNull('role');
        })
        .select('user_id');

      const checkedIn = await trx('attendance_records')
        .where({ session_id: sessionId })
        .select('student_id');

      const checkedInIds = new Set(checkedIn.map((r) => r.student_id));

      absentStudentIds = classMembers
        .map((m) => m.user_id)
        .filter((userId) => !checkedInIds.has(userId));

      if (absentStudentIds.length > 0) {
        const absentRecords = absentStudentIds.map((studentId) => ({
          id: generateId(),
          session_id: sessionId,
          student_id: studentId,
          status: 'absent',
          recorded_at: null,
        }));
        await trx('attendance_records')
          .insert(absentRecords)
          .onConflict(['session_id', 'student_id'])
          .ignore();
      }
    });

    if (!session) return null;

    const clsInfo = await db('classes').where({ id: session.class_id }).select('id', 'name', 'school_id').first();
    const schoolId = clsInfo?.school_id || currentUser?.school_id || null;

    if (absentStudentIds.length > 0) {
      const { allParentIds: parentIds, byStudent: parentsByStudent } = await getStudentParentIds(absentStudentIds, schoolId);
      const nowIso = new Date().toISOString();
      const notificationRows = [];

      for (const sid of absentStudentIds) {
        notificationRows.push({
          id: generateId(),
          user_id: sid,
          type: 'attendance',
          title: 'ثبت غیبت در کلاس',
          body: `حضور شما در جلسه کلاس ${clsInfo?.name || ''} ثبت نشد و غایب منظور گردید`,
          data: JSON.stringify({ session_id: sessionId, class_id: session.class_id, status: 'absent' }),
          is_read: false,
          created_at: nowIso,
        });
        const linkedParents = parentsByStudent.get(String(sid));
        if (linkedParents) {
          for (const pid of linkedParents) {
            notificationRows.push({
              id: generateId(),
              user_id: pid,
              type: 'attendance',
              title: 'غیبت در حضور و غیاب کلاسی',
              body: `فرزند شما در مهلت حضور و غیاب کلاس ${clsInfo?.name || ''} حاضر نشد و غایب ثبت گردید`,
              data: JSON.stringify({ session_id: sessionId, class_id: session.class_id, student_id: sid, status: 'absent' }),
              is_read: false,
              created_at: nowIso,
            });
          }
        }
      }

      if (notificationRows.length > 0) {
        await db('notifications').insert(notificationRows).catch(() => {});
        emitNotifications(notificationRows);
      }

      try {
        const smsGateway = require('../../services/smsGateway');
        const absentStudents = await db('users')
          .whereIn('id', absentStudentIds)
          .select('id', 'display_name', 'phone', 'settings', 'school_id');
        for (const st of absentStudents) {
          let stSettings = {};
          try { stSettings = typeof st.settings === 'string' ? JSON.parse(st.settings) : (st.settings || {}); } catch (_e) {}
          const parentPhone = stSettings.parent_phone || st.phone;
          if (parentPhone) {
            await smsGateway.sendAbsenceAlert({
              schoolId: schoolId || st.school_id,
              parentPhone,
              studentName: st.display_name,
              className: clsInfo?.name || 'کلاس درسی',
            });
          }
        }
      } catch (_smsErr) {}

      emitToUsers(parentIds, 'attendance:session_closed', { session_id: sessionId, class_id: session.class_id });
    }

    try {
      const payload = { session_id: sessionId, class_id: session.class_id, status: 'closed' };
      emitToClassFeed(session.class_id, 'attendance:session_closed', payload);
      if (schoolId) emitToSchoolAdmins(schoolId, 'attendance:session_closed', payload);
    } catch (_e) {}

    return session;
  }

  async getSessionReport(sessionId, classId, currentUser = null) {
    let session = await db('attendance_sessions').where({ id: sessionId }).first();
    if (!session) return null;

    if (classId && session.class_id !== classId) {
      throw forbiddenError('این جلسه حضور و غیاب متعلق به کلاس انتخاب‌شده نیست');
    }
    if (currentUser) {
      await assertOwnsClass(currentUser, session.class_id, { allowEnrolled: true });
    }

    const now = new Date();
    if (session.status === 'active' && session.closes_at && new Date(session.closes_at) <= now) {
      await this.closeSession(session.id, session.class_id);
      session = await db('attendance_sessions').where({ id: sessionId }).first();
    }

    const isParent = currentUser && String(currentUser.role || '').toLowerCase() === 'parent';
    let allowedParentChildIds = null;
    if (isParent) {
      const childIds = await getParentChildIds(currentUser, currentUser.school_id);
      allowedParentChildIds = new Set(childIds);
    }

    let studentsQuery = db('class_members')
      .join('users', 'users.id', 'class_members.user_id')
      .where({ 'class_members.class_id': classId || session.class_id })
      .andWhere(function () {
        this.where('class_members.role', 'student').orWhereNull('class_members.role');
      });

    if (isParent && allowedParentChildIds) {
      studentsQuery = allowedParentChildIds.size > 0
        ? studentsQuery.whereIn('users.id', Array.from(allowedParentChildIds))
        : studentsQuery.whereRaw('1 = 0');
    }

    const students = await studentsQuery
      .select('users.id', 'users.display_name', 'users.avatar_url', 'users.phone', 'users.email')
      .orderBy('users.display_name', 'asc');

    const records = await db('attendance_records')
      .where({ session_id: sessionId });

    const recordMap = {};
    records.forEach((r) => { recordMap[r.student_id] = r; });

    const opensAtTime = new Date(session.opens_at || session.created_at).getTime();

    const studentList = students.map((s) => {
      const rec = recordMap[s.id];
      let status = 'unrecorded';
      let recordedAt = null;

      if (rec) {
        status = rec.status;
        recordedAt = rec.recorded_at;
      } else if (session.status === 'closed') {
        status = 'absent';
      }

      let elapsedMinutes = null;
      if (recordedAt) {
        const recTime = new Date(recordedAt).getTime();
        elapsedMinutes = Math.max(0, Math.round((recTime - opensAtTime) / 60000));
      }

      const item = {
        student_id: s.id,
        display_name: s.display_name,
        avatar_url: s.avatar_url,
        status,
        recorded_at: recordedAt,
        elapsed_minutes: elapsedMinutes,
      };

      if (!isParent) {
        item.phone = s.phone;
        item.email = s.email;
      }

      return item;
    });

    const presentStudents = studentList
      .filter((s) => s.status === 'present' || s.status === 'late' || s.status === 'excused')
      .sort((a, b) => {
        if (!a.recorded_at) return 1;
        if (!b.recorded_at) return -1;
        return new Date(a.recorded_at) - new Date(b.recorded_at);
      });

    const absentStudents = studentList
      .filter((s) => s.status === 'absent' || s.status === 'unrecorded')
      .sort((a, b) => (a.display_name || '').localeCompare(b.display_name || '', 'fa'));

    const counts = {
      total: students.length,
      present: presentStudents.filter((s) => s.status === 'present').length,
      late: presentStudents.filter((s) => s.status === 'late').length,
      excused: presentStudents.filter((s) => s.status === 'excused').length,
      total_attended: presentStudents.length,
      absent: absentStudents.length,
      attendance_percentage: students.length > 0
        ? Math.round((presentStudents.length / students.length) * 100)
        : 0,
      is_expired: session.status === 'closed' || (session.closes_at && new Date(session.closes_at) <= now),
      remaining_seconds: Math.max(0, Math.floor((new Date(session.closes_at) - now) / 1000)),
    };

    return {
      session,
      students: studentList,
      present_students: presentStudents,
      absent_students: absentStudents,
      summary: counts,
    };
  }

  async getHistory(classId, studentId, currentUser = null) {
    let cls = null;
    if (currentUser) {
      cls = await assertOwnsClass(currentUser, classId, { allowEnrolled: true });
    }

    let effectiveStudentId = studentId || null;
    const callerRole = String(currentUser?.role || '').toLowerCase();
    if (callerRole === 'parent') {
      const childIds = await getParentChildIds(currentUser, cls?.school_id || currentUser.school_id);
      if (childIds.length === 0) {
        return [];
      }
      if (effectiveStudentId) {
        if (!childIds.includes(String(effectiveStudentId))) {
          throw forbiddenError('شما فقط مجاز به مشاهده سابقه حضور و غیاب فرزند خود هستید');
        }
      } else {
        effectiveStudentId = childIds[0];
      }
    } else if (callerRole === 'student') {
      effectiveStudentId = currentUser.id;
    }

    const sessions = await db('attendance_sessions')
      .where({ class_id: classId })
      .orderBy('created_at', 'desc')
      .limit(30);

    if (sessions.length === 0) {
      return [];
    }

    const sessionIds = sessions.map((s) => s.id);

    if (effectiveStudentId) {
      const records = await db('attendance_records')
        .whereIn('session_id', sessionIds)
        .andWhere({ student_id: effectiveStudentId });

      const recBySession = new Map();
      for (const rec of records) {
        recBySession.set(rec.session_id, rec);
      }

      return sessions.map((session) => {
        const rec = recBySession.get(session.id);
        return {
          ...session,
          student_status: rec ? rec.status : 'absent',
          recorded_at: rec ? rec.recorded_at : null,
        };
      });
    }

    const statsRows = await db('attendance_records')
      .whereIn('session_id', sessionIds)
      .groupBy('session_id')
      .select(
        'session_id',
        db.raw('COUNT(*) as total_recorded'),
        db.raw("COUNT(CASE WHEN status = 'present' THEN 1 END) as present_count"),
        db.raw("COUNT(CASE WHEN status = 'late' THEN 1 END) as late_count"),
        db.raw("COUNT(CASE WHEN status = 'absent' THEN 1 END) as absent_count")
      );

    const statsBySession = new Map();
    for (const row of statsRows) {
      statsBySession.set(row.session_id, {
        total_recorded: parseInt(row.total_recorded || 0, 10),
        present: parseInt(row.present_count || 0, 10),
        late: parseInt(row.late_count || 0, 10),
        absent: parseInt(row.absent_count || 0, 10),
      });
    }

    return sessions.map((session) => ({
      ...session,
      stats: statsBySession.get(session.id) || {
        total_recorded: 0,
        present: 0,
        late: 0,
        absent: 0,
      },
    }));
  }
}

module.exports = new AttendanceService();
