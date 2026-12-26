/**
 * End-to-end multi-role cross-panel & real-time Socket.IO sync test.
 *
 * Verifies Admin, Teacher, Student, and a parent linked ONLY through the
 * `parents` table (as created by `/auth/register-parent`) receive instant
 * Socket.IO events, DB notifications, and consistent cross-panel HTTP reads
 * across Assignments, Quizzes, Attendance, Announcements, Discipline,
 * Schedules, Study Planner, Messages, Groups, Classes, and Webinars.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { io: ioClient } = require('socket.io-client');
const { setupHarness, teardownHarness, db } = require('../support/harness');
const { get, post, put, del } = require('../support/http');
const { login, loginAs } = require('../support/auth');
const { CLASSES, USERS, SCHOOLS, FIXTURE_PASSWORD } = require('../fixtures/twoSchools');

function connectSocket(baseUrl, token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      forceNew: true,
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connection timed out'));
    }, 5000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for socket event "${eventName}"`));
    }, timeoutMs);
    socket.once(eventName, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

function closeSocket(socket) {
  if (!socket) return;
  try {
    socket.removeAllListeners();
    socket.disconnect();
  } catch {}
}

describe('E2E multi-role sync & Socket.IO real-time delivery', () => {
  let baseUrl;
  let adminSession;
  let teacherSession;
  let studentSession;
  let parentOnlySession; // linked ONLY via `parents` table (no parent_student_links)
  let adminSock;
  let teacherSock;
  let studentSock;
  let parentSock;

  before(async () => {
    const ctx = await setupHarness();
    baseUrl = ctx.baseUrl;

    // Seed a parent linked ONLY via `parents` table (no parent_student_links, no matching student_code)
    const hash = await bcrypt.hash(FIXTURE_PASSWORD, 8);
    await db('users').insert({
      id: 'a-parent-table-only',
      email: 'a.parent.only@school.test',
      phone: '09120009988',
      username: 'parent_table_only_a',
      password_hash: hash,
      display_name: 'ولی ثبت‌نامی الف',
      role: 'parent',
      school_id: SCHOOLS.a.id,
      student_code: null,
      is_active: true,
      is_verified: true,
    });
    await db('parents').insert({
      id: 'parent-row-a-only',
      user_id: 'a-parent-table-only',
      student_user_id: USERS.a.student,
      school_id: SCHOOLS.a.id,
      school_name: SCHOOLS.a.name,
      student_name: 'دانش‌آموز الف',
      student_username: 'student_a_fixture',
      full_name: 'ولی ثبت‌نامی الف',
      phone: '09120009988',
      username: 'parent_table_only_a',
      relation_type: 'father',
      relation: 'پدر',
      password_hash: hash,
    });

    adminSession = await loginAs(baseUrl, 'a', 'admin');
    teacherSession = await loginAs(baseUrl, 'a', 'teacher');
    studentSession = await loginAs(baseUrl, 'a', 'student');
    parentOnlySession = await login(baseUrl, 'a.parent.only@school.test', FIXTURE_PASSWORD);

    [adminSock, teacherSock, studentSock, parentSock] = await Promise.all([
      connectSocket(baseUrl, adminSession.accessToken),
      connectSocket(baseUrl, teacherSession.accessToken),
      connectSocket(baseUrl, studentSession.accessToken),
      connectSocket(baseUrl, parentOnlySession.accessToken),
    ]);

    // Give syncPassiveRooms a brief tick to finish joining class_feed:*
    await new Promise((r) => setTimeout(r, 150));
  });

  after(async () => {
    closeSocket(adminSock);
    closeSocket(teacherSock);
    closeSocket(studentSock);
    closeSocket(parentSock);
    await teardownHarness();
  });

  it('parent linked only via `parents` table sees child, classes, and passes assertOwnsClass', async () => {
    const childrenRes = await get(baseUrl, '/api/v1/classes/parent/children', { token: parentOnlySession.accessToken });
    assert.equal(childrenRes.status, 200);
    assert.ok(childrenRes.body.data.children.some((c) => c.id === USERS.a.student));

    const classesRes = await get(baseUrl, '/api/v1/classes', { token: parentOnlySession.accessToken });
    assert.equal(classesRes.status, 200);
    assert.ok(classesRes.body.data.classes.some((c) => c.id === CLASSES.a));

    const detailRes = await get(baseUrl, `/api/v1/classes/${CLASSES.a}`, { token: parentOnlySession.accessToken });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.class.id, CLASSES.a);
  });

  it('assignment create -> submit -> grade syncs in real time to Teacher, Student, Parent & Admin', async () => {
    const stuEv = waitForEvent(studentSock, 'assignment:created');
    const parEv = waitForEvent(parentSock, 'assignment:created');
    const admEv = waitForEvent(adminSock, 'assignment:created');
    const stuNotifEv = waitForEvent(studentSock, 'notification:new');

    const createRes = await post(baseUrl, `/api/v1/classes/${CLASSES.a}/assignments`, {
      token: teacherSession.accessToken,
      body: {
        title: 'تکلیف سینک لحظه‌ای',
        description: 'حل تمرین صفحه ۱۲',
        attachments: [{ name: 'hw.pdf', url: '/uploads/hw.pdf' }],
      },
    });
    assert.equal(createRes.status, 201);
    const assignmentId = createRes.body.data.assignment.id;

    const [sPayload, pPayload, aPayload, nPayload] = await Promise.all([stuEv, parEv, admEv, stuNotifEv]);
    assert.equal(sPayload.assignment_id, assignmentId);
    assert.equal(pPayload.assignment_id, assignmentId);
    assert.equal(aPayload.assignment_id, assignmentId);
    assert.equal(nPayload.type, 'assignment');

    // Student submits -> Teacher notified in real time
    const teacherSubEv = waitForEvent(teacherSock, 'assignment:submitted');
    const subRes = await post(baseUrl, `/api/v1/classes/${CLASSES.a}/assignments/${assignmentId}/submit`, {
      token: studentSession.accessToken,
      body: { student_note: 'پاسخ کامل ارسال شد', files: [] },
    });
    assert.equal(subRes.status, 200);
    const submissionId = subRes.body.data.submission.id;
    assert.equal((await teacherSubEv).submission_id, submissionId);

    // Teacher grades -> Student & Parent notified in real time
    const stuGradeEv = waitForEvent(studentSock, 'assignment:graded');
    const parGradeEv = waitForEvent(parentSock, 'assignment:graded');
    const gradeRes = await put(baseUrl, `/api/v1/classes/${CLASSES.a}/assignments/${assignmentId}/submissions/${submissionId}/grade`, {
      token: teacherSession.accessToken,
      body: { grade: '19.5', feedback_text: 'عالی' },
    });
    assert.equal(gradeRes.status, 200);
    assert.equal((await stuGradeEv).grade, '19.5');
    assert.equal((await parGradeEv).grade, '19.5');

    // Parent GET /classes/:classId/assignments includes parsed attachments AND child's graded submission
    const parentClassAsg = await get(baseUrl, `/api/v1/classes/${CLASSES.a}/assignments`, { token: parentOnlySession.accessToken });
    assert.equal(parentClassAsg.status, 200);
    const found = parentClassAsg.body.data.assignments.find((a) => a.id === assignmentId);
    assert.ok(found);
    assert.ok(Array.isArray(found.attachments));
    assert.equal(Number(found.submission?.grade), 19.5);
  });

  it('quiz unpublished hidden from students, share & submit sync to Student, Teacher & Parent', async () => {
    const stuQuizEv = waitForEvent(studentSock, 'quiz:created');
    const parQuizEv = waitForEvent(parentSock, 'quiz:created');
    const createRes = await post(baseUrl, `/api/v1/classes/${CLASSES.a}/quizzes`, {
      token: teacherSession.accessToken,
      body: {
        title: 'کوییز لحظه‌ای',
        duration_minutes: 20,
        questions: [
          { question_text: '2 + 2 = ?', options: ['3', '4', '5', '6'], correct_option: '1', points: 2 },
        ],
      },
    });
    assert.equal(createRes.status, 201);
    const quizId = createRes.body.data.quiz.id;
    assert.equal((await stuQuizEv).quiz_id, quizId);
    assert.equal((await parQuizEv).quiz_id, quizId);

    // Mark quiz unpublished directly to verify student/parent filtering in GET /classes/:classId/quizzes
    await db('quizzes').where({ id: quizId }).update({ is_published: false });
    const stuHiddenList = await get(baseUrl, `/api/v1/classes/${CLASSES.a}/quizzes`, { token: studentSession.accessToken });
    assert.equal(stuHiddenList.status, 200);
    assert.ok(!stuHiddenList.body.data.quizzes.some((q) => q.id === quizId));

    // Teacher shares quiz -> publishes + emits quiz:shared & announcement:new
    const shareEv = waitForEvent(studentSock, 'quiz:shared');
    const annEv = waitForEvent(parentSock, 'announcement:new');
    const shareRes = await post(baseUrl, `/api/v1/classes/${CLASSES.a}/quizzes/${quizId}/share`, {
      token: teacherSession.accessToken,
      body: { sendToAnnouncements: true },
    });
    assert.equal(shareRes.status, 200);
    assert.equal((await shareEv).quiz_id, quizId);
    await annEv;

    // Fetch question id as student (without answer key)
    const quizDetail = await get(baseUrl, `/api/v1/classes/${CLASSES.a}/quizzes/${quizId}`, { token: studentSession.accessToken });
    const qId = quizDetail.body.data.quiz.questions[0].id;
    assert.equal(quizDetail.body.data.quiz.questions[0].correct_option, undefined);

    // Student submits -> Teacher & Parent receive quiz:submitted
    const teacherSubmitEv = waitForEvent(teacherSock, 'quiz:submitted');
    const parentSubmitEv = waitForEvent(parentSock, 'quiz:submitted');
    const submitRes = await post(baseUrl, `/api/v1/classes/${CLASSES.a}/quizzes/${quizId}/submit`, {
      token: studentSession.accessToken,
      body: { answers: { [qId]: '1' } },
    });
    assert.equal(submitRes.status, 200);
    assert.equal((await teacherSubmitEv).score, 2);
    assert.equal((await parentSubmitEv).score, 2);

    // Parent sees attempt inside GET /classes/:classId/quizzes
    const parentQuizList = await get(baseUrl, `/api/v1/classes/${CLASSES.a}/quizzes`, { token: parentOnlySession.accessToken });
    const found = parentQuizList.body.data.quizzes.find((q) => q.id === quizId);
    assert.ok(found?.attempt);
    assert.equal(found.attempt.score, 2);
  });

  it('attendance session, manual absent mark & parent history stay synced and scoped to child', async () => {
    const startEv = waitForEvent(studentSock, 'attendance:session_started');
    const sessRes = await post(baseUrl, `/api/v1/classes/${CLASSES.a}/attendance/sessions`, {
      token: teacherSession.accessToken,
      body: { duration_minutes: 15 },
    });
    assert.equal(sessRes.status, 201);
    const sessionId = sessRes.body.data.session.id;
    assert.equal((await startEv).session_id, sessionId);

    const parentAttEv = waitForEvent(parentSock, 'attendance:updated');
    const markRes = await post(baseUrl, `/api/v1/classes/${CLASSES.a}/attendance/sessions/${sessionId}/record`, {
      token: teacherSession.accessToken,
      body: { student_id: USERS.a.student, status: 'absent' },
    });
    assert.equal(markRes.status, 200);
    assert.equal((await parentAttEv).status, 'absent');

    // Parent history returns child-scoped `student_status`, NOT aggregate `stats`
    const histRes = await get(baseUrl, `/api/v1/classes/${CLASSES.a}/attendance/history`, { token: parentOnlySession.accessToken });
    assert.equal(histRes.status, 200);
    const entry = histRes.body.data.sessions.find((s) => s.id === sessionId);
    assert.equal(entry?.student_status, 'absent');
    assert.equal(entry?.stats, undefined);
  });

  it('discipline, schedule & study-planner sync to parents-table-only parent in real time', async () => {
    // Discipline
    const discEv = waitForEvent(parentSock, 'discipline:updated');
    const discRes = await post(baseUrl, '/api/v1/discipline', {
      token: teacherSession.accessToken,
      body: { student_id: USERS.a.student, type: 'reward', title: 'فعالیت برتر کلاسی', points: 1, is_parent_viewable: true },
    });
    assert.equal(discRes.status, 201);
    await discEv;

    const parentDisc = await get(baseUrl, '/api/v1/discipline', { token: parentOnlySession.accessToken });
    assert.equal(parentDisc.status, 200);
    assert.ok(parentDisc.body.data.records.some((r) => r.title === 'فعالیت برتر کلاسی'));

    // Schedule
    const schedEv = waitForEvent(parentSock, 'schedule:updated');
    const schedRes = await post(baseUrl, '/api/v1/schedules', {
      token: teacherSession.accessToken,
      body: { class_id: CLASSES.a, subject: 'ریاضی پیشرفته', day_of_week: 2, period_number: 3 },
    });
    assert.equal(schedRes.status, 201);
    await schedEv;

    const parentSched = await get(baseUrl, '/api/v1/schedules', { token: parentOnlySession.accessToken });
    assert.equal(parentSched.status, 200);
    assert.ok(parentSched.body.data.schedules.some((s) => s.subject === 'ریاضی پیشرفته'));

    // Study planner
    const logRes = await post(baseUrl, '/api/v1/study-planner/logs', {
      token: studentSession.accessToken,
      body: { subject: 'فیزیک', study_minutes_descriptive: 60, study_minutes_test: 30, tests_count: 10, tests_correct: 8, tests_wrong: 1 },
    });
    assert.equal(logRes.status, 201);

    const parentLogs = await get(baseUrl, '/api/v1/study-planner/logs', { token: parentOnlySession.accessToken });
    assert.equal(parentLogs.status, 200);
    assert.ok(parentLogs.body.data.logs.some((l) => l.subject === 'فیزیک'));

    const parentStats = await get(baseUrl, '/api/v1/study-planner/stats', { token: parentOnlySession.accessToken });
    assert.equal(parentStats.status, 200);
    assert.ok(parentStats.body.data.stats.totalHours >= 1.5);
  });

  it('direct messages emit new/edited/deleted and group messages emit directly', async () => {
    const dmEv = waitForEvent(teacherSock, 'message:new');
    const dmRes = await post(baseUrl, '/api/v1/messages', {
      token: studentSession.accessToken,
      body: { receiver_id: USERS.a.teacher, content: 'سلام استاد' },
    });
    assert.equal(dmRes.status, 201);
    const dmId = dmRes.body.data.message.id;
    assert.equal((await dmEv).id, dmId);

    const editEv = waitForEvent(teacherSock, 'message:edited');
    const editRes = await put(baseUrl, `/api/v1/messages/${dmId}`, {
      token: studentSession.accessToken,
      body: { content: 'سلام استاد عزیز' },
    });
    assert.equal(editRes.status, 200);
    assert.equal((await editEv).content, 'سلام استاد عزیز');

    const delEv = waitForEvent(teacherSock, 'message:deleted');
    const delRes = await del(baseUrl, `/api/v1/messages/${dmId}`, {
      token: studentSession.accessToken,
    });
    assert.equal(delRes.status, 200);
    assert.equal((await delEv).id, dmId);

    // Group real-time message delivery
    const grpRes = await post(baseUrl, '/api/v1/messages/groups', {
      token: teacherSession.accessToken,
      body: { name: 'گروه رفع اشکال', member_ids: [USERS.a.student] },
    });
    assert.equal(grpRes.status, 201);
    const grpId = grpRes.body.data.group.id;

    studentSock.emit('join_message_group', { groupId: grpId });
    await new Promise((r) => setTimeout(r, 100));

    const grpMsgEv = waitForEvent(studentSock, 'group:message:new');
    const sendGrpRes = await post(baseUrl, `/api/v1/messages/groups/${grpId}/messages`, {
      token: teacherSession.accessToken,
      body: { content: 'فردا کلاس ساعت ۸ است' },
    });
    assert.equal(sendGrpRes.status, 201);
    const grpPayload = await grpMsgEv;
    assert.equal(grpPayload.content, 'فردا کلاس ساعت 8 است');
    assert.equal(grpPayload.group_id, grpId);
  });

  it('webinar socket sends real display_name instead of fallback کاربر', async () => {
    const initEv = waitForEvent(teacherSock, 'school_webinar_init');
    teacherSock.emit('school_webinar_join', { sessionId: 'test-session' });
    const initPayload = await initEv;
    const self = initPayload.participants.find((p) => p.userId === USERS.a.teacher);
    assert.ok(self);
    assert.notEqual(self.fullName, 'کاربر');
    assert.equal(self.fullName, teacherSession.user.display_name);
    teacherSock.emit('school_webinar_leave');
  });
});
