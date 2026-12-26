const db = require('../config/database');

const SCHOOL_ADMIN_ROLES = new Set(['admin', 'manager', 'school_admin', 'principal', 'headmaster']);

function normalizeRole(role) {
  return String(role || '').trim().toLowerCase();
}

function isAdminRole(role) {
  return SCHOOL_ADMIN_ROLES.has(normalizeRole(role));
}

/**
 * Resolves ALL child student user IDs linked to a parent within the same school,
 * unifying all 3 linking sources used across EduConnect:
 *   1. `parents` table (`user_id` -> `student_user_id`, migration 021)
 *   2. `parent_student_links` table (`parent_id` -> `student_id`, legacy/manual)
 *   3. `users.student_code` fallback within the same `school_id`
 *
 * @param {object|string} parentUserOrId
 * @param {string|null} [schoolIdOverride]
 * @returns {Promise<string[]>} deduplicated student user IDs
 */
async function getParentChildIds(parentUserOrId, schoolIdOverride = null) {
  if (!parentUserOrId) return [];

  let parentUser = typeof parentUserOrId === 'object' ? parentUserOrId : null;
  const parentId = parentUser ? parentUser.id : String(parentUserOrId);
  if (!parentId) return [];

  if (!parentUser) {
    parentUser = await db('users')
      .where({ id: parentId })
      .first('id', 'school_id', 'student_code', 'role');
  }
  const schoolId = schoolIdOverride || parentUser?.school_id || null;
  const childIds = new Set();

  // Source 1: Hierarchical `parents` table (populated by /register-parent)
  if (schoolId) {
    try {
      const rows = await db('parents')
        .join('users as stu', 'stu.id', 'parents.student_user_id')
        .where({
          'parents.user_id': parentId,
          'parents.school_id': schoolId,
          'stu.school_id': schoolId,
        })
        .select('parents.student_user_id as student_id');
      for (const r of rows) {
        if (r.student_id) childIds.add(String(r.student_id));
      }
    } catch (_e) {
      // Table may not exist in minimal unit-test schemas
    }
  }

  // Source 2: Legacy/manual `parent_student_links` table (strictly same school)
  try {
    let q = db('parent_student_links as psl')
      .join('users as stu', 'stu.id', 'psl.student_id')
      .where({ 'psl.parent_id': parentId });
    if (schoolId) {
      q = q.andWhere('stu.school_id', schoolId);
    }
    const rows = await q.select('psl.student_id');
    for (const r of rows) {
      if (r.student_id) childIds.add(String(r.student_id));
    }
  } catch (_e) {}

  // Source 3: Same-school `users.student_code` fallback
  const studentCode = parentUser?.student_code ? String(parentUser.student_code).trim() : '';
  if (schoolId && studentCode) {
    try {
      const rows = await db('users')
        .where({
          school_id: schoolId,
          role: 'student',
          student_code: studentCode,
        })
        .select('id');
      for (const r of rows) {
        if (r.id) childIds.add(String(r.id));
      }
    } catch (_e) {}
  }

  return Array.from(childIds);
}

/**
 * Resolves ALL parent user IDs linked to one or more students within the same school,
 * unifying `parents`, `parent_student_links`, and `users.student_code`.
 *
 * @param {string[]} studentIds
 * @param {string|null} [schoolId]
 * @returns {Promise<{ allParentIds: string[], byStudent: Map<string, Set<string>> }>}
 */
async function getStudentParentIds(studentIds, schoolId = null) {
  const uniqueIds = Array.from(
    new Set((Array.isArray(studentIds) ? studentIds : [studentIds]).filter(Boolean).map(String))
  );
  const byStudent = new Map();
  const allParents = new Set();

  if (uniqueIds.length === 0) {
    return { allParentIds: [], byStudent };
  }

  const addLink = (studentId, parentId) => {
    if (!studentId || !parentId) return;
    const sKey = String(studentId);
    const pKey = String(parentId);
    if (!byStudent.has(sKey)) byStudent.set(sKey, new Set());
    byStudent.get(sKey).add(pKey);
    allParents.add(pKey);
  };

  // Source 1: `parents` table
  try {
    let q = db('parents')
      .join('users as pu', 'pu.id', 'parents.user_id')
      .whereIn('parents.student_user_id', uniqueIds);
    if (schoolId) {
      q = q.andWhere({ 'parents.school_id': schoolId, 'pu.school_id': schoolId });
    }
    const rows = await q.select('parents.student_user_id as student_id', 'parents.user_id as parent_id');
    for (const r of rows) addLink(r.student_id, r.parent_id);
  } catch (_e) {}

  // Source 2: `parent_student_links` table
  try {
    let q = db('parent_student_links as psl')
      .join('users as pu', 'pu.id', 'psl.parent_id')
      .whereIn('psl.student_id', uniqueIds);
    if (schoolId) {
      q = q.andWhere('pu.school_id', schoolId);
    }
    const rows = await q.select('psl.student_id', 'psl.parent_id');
    for (const r of rows) addLink(r.student_id, r.parent_id);
  } catch (_e) {}

  // Source 3: Same-school `users.student_code` fallback
  if (schoolId) {
    try {
      const students = await db('users')
        .where({ school_id: schoolId })
        .whereIn('id', uniqueIds)
        .whereNotNull('student_code')
        .select('id', 'student_code');
      const codeToStudents = new Map();
      for (const s of students) {
        const code = String(s.student_code || '').trim();
        if (!code) continue;
        if (!codeToStudents.has(code)) codeToStudents.set(code, []);
        codeToStudents.get(code).push(String(s.id));
      }
      const codes = Array.from(codeToStudents.keys());
      if (codes.length > 0) {
        const parents = await db('users')
          .where({ school_id: schoolId, role: 'parent' })
          .whereIn('student_code', codes)
          .select('id', 'student_code');
        for (const p of parents) {
          const code = String(p.student_code || '').trim();
          const linkedStudents = codeToStudents.get(code) || [];
          for (const sid of linkedStudents) addLink(sid, p.id);
        }
      }
    } catch (_e) {}
  }

  return {
    allParentIds: Array.from(allParents),
    byStudent,
  };
}

/**
 * Returns true if `parentUserOrId` is linked to `studentId` within the same school.
 */
async function isParentOfStudent(parentUserOrId, studentId, schoolId = null) {
  if (!parentUserOrId || !studentId) return false;
  const childIds = await getParentChildIds(parentUserOrId, schoolId);
  return childIds.includes(String(studentId));
}

/**
 * Resolves all enrolled student user IDs for a class (handles legacy `class_members.role IS NULL`).
 */
async function getClassStudentIds(classId, schoolId = null) {
  if (!classId) return [];
  let q = db('class_members as cm')
    .join('users as u', 'u.id', 'cm.user_id')
    .where('cm.class_id', classId)
    .andWhere(function () {
      this.where('cm.role', 'student').orWhereNull('cm.role');
    })
    .andWhere(function () {
      this.where('u.role', 'student').orWhereNull('u.role');
    });
  if (schoolId) {
    q = q.andWhere('u.school_id', schoolId);
  }
  const rows = await q.distinct('u.id');
  return rows.map((r) => String(r.id));
}

/**
 * Resolves primary teacher + co-teachers for a class within the same school.
 */
async function getClassTeacherIds(classId, schoolId = null) {
  if (!classId) return [];
  const teacherIds = new Set();
  const cls = await db('classes').where({ id: classId }).first('id', 'teacher_id', 'school_id');
  if (!cls) return [];
  const effectiveSchoolId = schoolId || cls.school_id || null;
  if (cls.teacher_id) teacherIds.add(String(cls.teacher_id));

  let q = db('class_members as cm')
    .join('users as u', 'u.id', 'cm.user_id')
    .where({ 'cm.class_id': classId, 'cm.role': 'teacher' });
  if (effectiveSchoolId) {
    q = q.andWhere('u.school_id', effectiveSchoolId);
  }
  const rows = await q.distinct('u.id');
  for (const r of rows) {
    if (r.id) teacherIds.add(String(r.id));
  }
  return Array.from(teacherIds);
}

/**
 * Resolves student IDs, parent IDs, and teacher IDs belonging to a class (for notifications & real-time events).
 */
async function getClassAudienceIds(classId, schoolId = null, { includeParents = true, includeTeachers = true } = {}) {
  const cls = await db('classes').where({ id: classId }).first('id', 'teacher_id', 'school_id');
  if (!cls) {
    return { studentIds: [], parentIds: [], teacherIds: [], allIds: [], schoolId: null };
  }
  const effectiveSchoolId = schoolId || cls.school_id || null;
  const studentIds = await getClassStudentIds(classId, effectiveSchoolId);
  const { allParentIds: parentIds } = includeParents
    ? await getStudentParentIds(studentIds, effectiveSchoolId)
    : { allParentIds: [] };
  const teacherIds = includeTeachers ? await getClassTeacherIds(classId, effectiveSchoolId) : [];

  const allIds = Array.from(new Set([...studentIds, ...parentIds, ...teacherIds]));
  return { studentIds, parentIds, teacherIds, allIds, schoolId: effectiveSchoolId };
}

/**
 * Resolves all school admin user IDs (`admin`, `manager`, `school_admin`, `principal`, `headmaster`).
 */
async function getSchoolAdminIds(schoolId) {
  if (!schoolId) return [];
  const rows = await db('users')
    .where({ school_id: schoolId })
    .whereIn('role', Array.from(SCHOOL_ADMIN_ROLES))
    .select('id');
  return rows.map((r) => String(r.id));
}

/**
 * Resolves all class IDs visible to a user for passive real-time feed subscriptions.
 */
async function getUserFeedClassIds(user) {
  if (!user || !user.id || !user.school_id) return [];
  const role = normalizeRole(user.role);
  const classIds = new Set();

  if (isAdminRole(role)) {
    const rows = await db('classes').where({ school_id: user.school_id }).select('id');
    rows.forEach((r) => classIds.add(String(r.id)));
    return Array.from(classIds);
  }

  if (role === 'teacher' || role === 'counselor') {
    const owned = await db('classes')
      .where({ school_id: user.school_id, teacher_id: user.id })
      .select('id');
    owned.forEach((r) => classIds.add(String(r.id)));

    const memberClasses = await db('class_members as cm')
      .join('classes as c', 'c.id', 'cm.class_id')
      .where({ 'cm.user_id': user.id, 'c.school_id': user.school_id })
      .select('c.id');
    memberClasses.forEach((r) => classIds.add(String(r.id)));
    return Array.from(classIds);
  }

  if (role === 'student') {
    const memberClasses = await db('class_members as cm')
      .join('classes as c', 'c.id', 'cm.class_id')
      .where({ 'cm.user_id': user.id, 'c.school_id': user.school_id })
      .select('c.id');
    memberClasses.forEach((r) => classIds.add(String(r.id)));
    return Array.from(classIds);
  }

  if (role === 'parent') {
    const childIds = await getParentChildIds(user, user.school_id);
    if (childIds.length > 0) {
      const childClasses = await db('class_members as cm')
        .join('classes as c', 'c.id', 'cm.class_id')
        .whereIn('cm.user_id', childIds)
        .andWhere('c.school_id', user.school_id)
        .select('c.id');
      childClasses.forEach((r) => classIds.add(String(r.id)));
    }
    return Array.from(classIds);
  }

  return [];
}

module.exports = {
  SCHOOL_ADMIN_ROLES,
  isAdminRole,
  getParentChildIds,
  getStudentParentIds,
  isParentOfStudent,
  getClassStudentIds,
  getClassTeacherIds,
  getClassAudienceIds,
  getSchoolAdminIds,
  getUserFeedClassIds,
};
