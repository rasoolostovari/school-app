const express = require('express');
const router = express.Router();
const db = require('../../config/database');
const { authenticate, authorize, isSchoolAdmin, assertSameSchool } = require('../../middleware/auth');
const { generateId, now } = require('../../utils/dbHelpers');
const { emitToUser, emitToSchoolAdmins, emitNotifications } = require('../../utils/realtime');

const ADMIN_ROLES = ['admin', 'manager', 'school_admin', 'principal', 'headmaster'];

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function hydrateRow(row) {
  if (!row) return row;
  return {
    id: row.id,
    school_id: row.school_id,
    class_id: row.class_id,
    session_id: row.session_id,
    teacher_id: row.teacher_id,
    teacher_name: row.teacher_name || 'دبیر محترم',
    teacher_code: row.teacher_code || '',
    subject: row.subject || 'عمومی',
    class_name: row.class_name || 'کلاس',
    grade: row.grade || '',
    date: row.report_date || (row.created_at ? new Date(row.created_at).toLocaleDateString('fa-IR') : ''),
    time: row.report_time || '',
    present_count: Number(row.present_count || 0),
    absent_count: Number(row.absent_count || 0),
    late_count: Number(row.late_count || 0),
    attendance_percentage: Number(row.attendance_percentage || 0),
    present_students: parseJsonArray(row.present_students),
    absent_students: parseJsonArray(row.absent_students),
    teacher_note: row.teacher_note || '',
    status: row.status || 'submitted',
    acknowledged_by: row.acknowledged_by || null,
    acknowledged_at: row.acknowledged_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

router.use(authenticate);

/**
 * GET /api/v1/attendance-reports
 * Admins see all shared attendance reports in their school; teachers see reports they submitted.
 */
router.get(
  '/',
  authorize('teacher', 'admin', 'manager', 'school_admin', 'principal', 'headmaster'),
  async (req, res, next) => {
    try {
      const schoolId = req.user.school_id;
      if (!schoolId) {
        return res.json({ success: true, data: { reports: [] } });
      }
      let query = db('attendance_shared_reports').where({ school_id: schoolId });
      if (!isSchoolAdmin(req.user)) {
        query = query.andWhere({ teacher_id: req.user.id });
      }
      const rows = await query.orderBy('created_at', 'desc').limit(200);
      return res.json({
        success: true,
        data: { reports: rows.map(hydrateRow) },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/attendance-reports
 * Teacher submits an attendance report to school management (persisted + realtime + notification).
 */
router.post(
  '/',
  authorize('teacher', 'admin', 'manager', 'school_admin', 'principal', 'headmaster'),
  async (req, res, next) => {
    try {
      const schoolId = req.user.school_id;
      if (!schoolId) {
        return res.status(400).json({ success: false, message: 'مدرسه کاربر مشخص نیست' });
      }

      const body = req.body || {};
      const presentStudents = Array.isArray(body.present_students) ? body.present_students : [];
      const absentStudents = Array.isArray(body.absent_students) ? body.absent_students : [];
      const presentCount = Number.isFinite(Number(body.present_count))
        ? Number(body.present_count)
        : presentStudents.length;
      const absentCount = Number.isFinite(Number(body.absent_count))
        ? Number(body.absent_count)
        : absentStudents.length;
      const lateCount = Number.isFinite(Number(body.late_count)) ? Number(body.late_count) : 0;
      const total = presentCount + absentCount;
      const attendancePct = Number.isFinite(Number(body.attendance_percentage))
        ? Number(body.attendance_percentage)
        : total > 0
        ? Math.round((presentCount / total) * 100)
        : 0;

      const ts = now();
      const id = generateId();
      const teacherName = body.teacher_name || req.user.display_name || req.user.username || 'دبیر محترم';
      const className = String(body.class_name || 'کلاس انتخابی').trim().slice(0, 200);
      const reportDate = String(body.date || new Date().toLocaleDateString('fa-IR')).slice(0, 60);
      const reportTime = String(
        body.time || new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
      ).slice(0, 60);
      const teacherNote = String(
        body.teacher_note || 'گزارش رسمی حضور و غیاب توسط دبیر تایید و برای مدیریت ارسال شد.'
      ).slice(0, 2000);

      const row = {
        id,
        school_id: schoolId,
        class_id: body.class_id || null,
        session_id: body.session_id || null,
        teacher_id: req.user.id,
        teacher_name: teacherName,
        teacher_code: String(body.teacher_code || req.user.personnel_code || '').slice(0, 100),
        subject: String(body.subject || 'عمومی').slice(0, 200),
        class_name: className,
        grade: String(body.grade || '').slice(0, 120),
        report_date: reportDate,
        report_time: reportTime,
        present_count: presentCount,
        absent_count: absentCount,
        late_count: lateCount,
        attendance_percentage: attendancePct,
        present_students: JSON.stringify(presentStudents),
        absent_students: JSON.stringify(absentStudents),
        teacher_note: teacherNote,
        status: 'submitted',
        created_at: ts,
        updated_at: ts,
      };

      await db('attendance_shared_reports').insert(row);

      // Notify all admins/principals in the same school
      const admins = await db('users')
        .where({ school_id: schoolId })
        .whereIn('role', ADMIN_ROLES)
        .whereNot('id', req.user.id)
        .select('id');

      if (admins.length > 0) {
        const notifRows = admins.map((a) => ({
          id: generateId(),
          user_id: a.id,
          title: `📋 گزارش جدید حضور و غیاب: ${className}`,
          body: `دبیر محترم ${teacherName} نتیجه حضور و غیاب کلاس ${className} را با ${presentCount} حاضر و ${absentCount} غایب برای مدیریت ارسال کردند.`,
          type: 'attendance_report',
          data: JSON.stringify({
            report_id: id,
            class_id: row.class_id,
            session_id: row.session_id,
          }),
          is_read: false,
          created_at: ts,
        }));
        await db('notifications').insert(notifRows).catch(() => {});
        emitNotifications(notifRows);
      }

      const hydrated = hydrateRow(row);
      emitToSchoolAdmins(schoolId, 'attendance:report_shared', { report: hydrated });
      emitToUser(req.user.id, 'attendance:report_shared', { report: hydrated });

      return res.status(201).json({
        success: true,
        message: 'گزارش حضور و غیاب با موفقیت برای مدیریت مدرسه ارسال شد',
        data: { report: hydrated },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/v1/attendance-reports/:id/acknowledge
 * Principal/admin acknowledges receipt of teacher's attendance report.
 */
router.put(
  '/:id/acknowledge',
  authorize('admin', 'manager', 'school_admin', 'principal', 'headmaster'),
  async (req, res, next) => {
    try {
      const existing = await db('attendance_shared_reports')
        .where({ id: req.params.id, school_id: req.user.school_id })
        .first();
      if (!existing) {
        return res.status(404).json({ success: false, message: 'گزارش حضور و غیاب یافت نشد' });
      }
      assertSameSchool(req.user, existing);
      const ts = now();
      await db('attendance_shared_reports')
        .where({ id: existing.id })
        .update({
          status: 'acknowledged',
          acknowledged_by: req.user.id,
          acknowledged_at: ts,
          updated_at: ts,
        });
      const updated = await db('attendance_shared_reports').where({ id: existing.id }).first();
      const hydrated = hydrateRow(updated);
      emitToSchoolAdmins(req.user.school_id, 'attendance:report_updated', { report: hydrated });
      emitToUser(existing.teacher_id, 'attendance:report_updated', { report: hydrated });
      return res.json({
        success: true,
        message: 'گزارش توسط مدیریت تأیید شد',
        data: { report: hydrated },
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
