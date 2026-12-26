/**
 * Phase 3 tenant & role isolation tests:
 * - schoolMeetings HTTP routes allow admin & teacher of a school, and return 403 for student & parent
 * - schoolMeetings HTTP routes return 403 for a user with no school_id (no default_school fallback)
 * - Cross-school isolation: School B admin/teacher cannot see School A notices or webinar
 * - Socket.IO webinar: student, parent, schoolless teacher, and School B teacher do NOT receive School A events
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { io: ioClient } = require('socket.io-client');
const { setupHarness, teardownHarness, db } = require('../support/harness');
const { get, post } = require('../support/http');
const { login, loginAs } = require('../support/auth');
const { FIXTURE_PASSWORD } = require('../fixtures/twoSchools');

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

function expectNoEvent(socket, eventName, waitMs = 600) {
  return new Promise((resolve, reject) => {
    const handler = (payload) => {
      clearTimeout(timer);
      socket.off(eventName, handler);
      reject(new Error(`Unexpected socket event "${eventName}" received: ${JSON.stringify(payload)}`));
    };
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      resolve();
    }, waitMs);
    socket.on(eventName, handler);
  });
}

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for "${eventName}"`));
    }, timeoutMs);
    const handler = (payload) => {
      clearTimeout(timer);
      socket.off(eventName, handler);
      resolve(payload);
    };
    socket.on(eventName, handler);
  });
}

function closeSocket(socket) {
  if (!socket) return;
  try {
    socket.removeAllListeners();
    socket.disconnect();
  } catch {}
}

describe('Phase 3 schoolMeetings role & tenant isolation', () => {
  let baseUrl;
  let adminA;
  let teacherA;
  let studentA;
  let parentA;
  let adminB;
  let teacherB;
  let schoollessTeacher;
  let teacherASock;
  let studentASock;
  let parentASock;
  let teacherBSock;
  let schoollessSock;

  before(async () => {
    ({ baseUrl } = await setupHarness());
    adminA = (await loginAs(baseUrl, 'a', 'admin')).accessToken;
    teacherA = (await loginAs(baseUrl, 'a', 'teacher')).accessToken;
    studentA = (await loginAs(baseUrl, 'a', 'student')).accessToken;
    parentA = (await loginAs(baseUrl, 'a', 'parent')).accessToken;
    adminB = (await loginAs(baseUrl, 'b', 'admin')).accessToken;
    teacherB = (await loginAs(baseUrl, 'b', 'teacher')).accessToken;

    const hash = await bcrypt.hash(FIXTURE_PASSWORD, 8);
    await db('users').insert({
      id: 'teacher-no-school',
      email: 'noschool@test.local',
      phone: '09990001122',
      password_hash: hash,
      display_name: 'معلم بدون مدرسه',
      role: 'teacher',
      school_id: null,
      is_active: true,
      is_verified: true,
    });
    schoollessTeacher = (await login(baseUrl, 'noschool@test.local', FIXTURE_PASSWORD)).accessToken;

    [teacherASock, studentASock, parentASock, teacherBSock, schoollessSock] = await Promise.all([
      connectSocket(baseUrl, teacherA),
      connectSocket(baseUrl, studentA),
      connectSocket(baseUrl, parentA),
      connectSocket(baseUrl, teacherB),
      connectSocket(baseUrl, schoollessTeacher),
    ]);
  });

  after(async () => {
    closeSocket(teacherASock);
    closeSocket(studentASock);
    closeSocket(parentASock);
    closeSocket(teacherBSock);
    closeSocket(schoollessSock);
    await teardownHarness();
  });

  it('HTTP routes block student, parent, and schoolless teacher with 403', async () => {
    for (const token of [studentA, parentA, schoollessTeacher]) {
      const r1 = await get(baseUrl, '/api/v1/school-meetings/items', { token });
      const r2 = await get(baseUrl, '/api/v1/school-meetings/notices', { token });
      const r3 = await get(baseUrl, '/api/v1/school-meetings/webinar/active', { token });
      assert.equal(r1.status, 403);
      assert.equal(r2.status, 403);
      assert.equal(r3.status, 403);
    }
  });

  it('cross-school notices and Socket.IO feed are strictly isolated to same-school principal & teachers', async () => {
    const teacherAReceived = waitForEvent(teacherASock, 'school_notice_updated');
    const noStudent = expectNoEvent(studentASock, 'school_notice_updated');
    const noParent = expectNoEvent(parentASock, 'school_notice_updated');
    const noTeacherB = expectNoEvent(teacherBSock, 'school_notice_updated');
    const noSchoolless = expectNoEvent(schoollessSock, 'school_notice_updated');

    const createRes = await post(baseUrl, '/api/v1/school-meetings/notices', {
      token: adminA,
      body: { title: 'محرمانه مدرسه الف', content: 'فقط برای معلمان الف' },
    });
    assert.equal(createRes.status, 201);
    const noticeId = createRes.body.data.notice.id;

    await Promise.all([teacherAReceived, noStudent, noParent, noTeacherB, noSchoolless]);

    const bNotices = await get(baseUrl, '/api/v1/school-meetings/notices', { token: adminB });
    assert.equal(bNotices.status, 200);
    assert.ok(!bNotices.body.data.notices.some((n) => n.id === noticeId));
  });

  it('unqualified users cannot join webinar socket room or receive webinar init', async () => {
    const noStudentInit = expectNoEvent(studentASock, 'school_webinar_init', 500);
    const noParentInit = expectNoEvent(parentASock, 'school_webinar_init', 500);
    const noSchoollessInit = expectNoEvent(schoollessSock, 'school_webinar_init', 500);

    studentASock.emit('school_webinar_join', { sessionId: 'test' });
    parentASock.emit('school_webinar_join', { sessionId: 'test' });
    schoollessSock.emit('school_webinar_join', { sessionId: 'test' });

    await Promise.all([noStudentInit, noParentInit, noSchoollessInit]);

    const teacherInit = waitForEvent(teacherASock, 'school_webinar_init');
    teacherASock.emit('school_webinar_join', { sessionId: 'test' });
    const initPayload = await teacherInit;
    assert.equal(initPayload.participants.length, 1);
    assert.equal(initPayload.participants[0].role, 'teacher');
  });
});
