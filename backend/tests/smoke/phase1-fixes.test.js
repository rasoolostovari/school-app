/**
 * Phase 1 regression tests:
 * - PUT /api/v1/school/teachers/:id updates teacher in DB & blocks cross-school edits
 * - GET /api/v1/school/members returns real class_ids for students and status/personnel_code for teachers
 * - GET /api/v1/classes/parent/children returns real DB metrics (school_name, class_count, attendance_rate, pending_assignments, last_grade)
 * - DELETE /api/v1/classes/:id/students/:studentId unenrolls without deleting the student user
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupHarness, teardownHarness } = require('../support/harness');
const { get, put, del } = require('../support/http');
const { loginAs } = require('../support/auth');
const { USERS, CLASSES } = require('../fixtures/twoSchools');

describe('Phase 1 critical fixes', () => {
  let baseUrl;
  let adminA;
  let adminB;
  let parentA;

  before(async () => {
    ({ baseUrl } = await setupHarness());
    adminA = (await loginAs(baseUrl, 'a', 'admin')).accessToken;
    adminB = (await loginAs(baseUrl, 'b', 'admin')).accessToken;
    parentA = (await loginAs(baseUrl, 'a', 'parent')).accessToken;
  });

  after(async () => {
    await teardownHarness();
  });

  it('PUT /school/teachers/:id updates real DB record and blocks cross-school edits', async () => {
    const updRes = await put(baseUrl, `/api/v1/school/teachers/${USERS.a.teacher}`, {
      token: adminA,
      body: {
        name: 'دبیر ویرایش‌شده',
        subject: 'فیزیک پیشرفته',
        personnel_code: 'TCH-999',
        grades: ['پایه دهم', 'پایه یازدهم'],
        status: 'active',
      },
    });
    assert.equal(updRes.status, 200);
    assert.equal(updRes.body.data.teacher.name, 'دبیر ویرایش‌شده');
    assert.equal(updRes.body.data.teacher.personnel_code, 'TCH-999');
    assert.deepEqual(updRes.body.data.teacher.grades, ['پایه دهم', 'پایه یازدهم']);

    const crossRes = await put(baseUrl, `/api/v1/school/teachers/${USERS.a.teacher}`, {
      token: adminB,
      body: { name: 'نفوذ' },
    });
    assert.ok(crossRes.status === 403 || crossRes.status === 404, `Expected 403/404, got ${crossRes.status}`);
  });

  it('GET /school/members returns real class_ids and teacher status/personnel_code', async () => {
    const memRes = await get(baseUrl, '/api/v1/school/members', { token: adminA });
    assert.equal(memRes.status, 200);

    const teacherRow = memRes.body.data.teachers.find((t) => t.id === USERS.a.teacher);
    assert.ok(teacherRow);
    assert.equal(teacherRow.personnel_code, 'TCH-999');
    assert.equal(teacherRow.status, 'active');

    const studentRow = memRes.body.data.students.find((s) => s.id === USERS.a.student);
    assert.ok(studentRow);
    assert.ok(Array.isArray(studentRow.class_ids), 'student.class_ids must be an array');
    assert.ok(studentRow.class_ids.includes(CLASSES.a), 'student.class_ids must include real DB class id');
  });

  it('GET /classes/parent/children returns real DB metrics without demo placeholders', async () => {
    const res = await get(baseUrl, '/api/v1/classes/parent/children', { token: parentA });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.data.children) && res.body.data.children.length >= 1);

    const child = res.body.data.children[0];
    assert.ok('school_name' in child);
    assert.ok('class_count' in child && typeof child.class_count === 'number');
    assert.ok('attendance_rate' in child);
    assert.ok('pending_assignments' in child && typeof child.pending_assignments === 'number');
    assert.ok('last_grade' in child);
  });

  it('DELETE /classes/:id/students/:studentId unenrolls without deleting the student account', async () => {
    const rmRes = await del(baseUrl, `/api/v1/classes/${CLASSES.a}/students/${USERS.a.student}`, {
      token: adminA,
    });
    assert.equal(rmRes.status, 200);

    const memAfter = await get(baseUrl, '/api/v1/school/members', { token: adminA });
    assert.equal(memAfter.status, 200);
    const studentAfter = memAfter.body.data.students.find((s) => s.id === USERS.a.student);
    assert.ok(studentAfter, 'student must still exist in school after removal from class');
    assert.ok(!studentAfter.class_ids.includes(CLASSES.a), 'class must be removed from student.class_ids');
  });
});
