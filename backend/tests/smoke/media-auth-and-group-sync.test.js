/**
 * Smoke test for:
 *  1. Query-string ?token= auth strictly scoped to read-only media/stream GET routes
 *     (rejected on normal API routes like /api/v1/classes).
 *  2. Real-time Socket.IO broadcasts for group:message:edited and group:message:deleted.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { setupHarness, teardownHarness } = require('../support/harness');
const { get, post, put, del } = require('../support/http');
const { loginAs } = require('../support/auth');
const { USERS, VIDEOS, VIDEO_FIXTURE_FILE } = require('../fixtures/twoSchools');
const fs = require('node:fs');
const path = require('node:path');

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
      reject(new Error('Socket connect timeout'));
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
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${eventName}`)), timeoutMs);
    socket.once(eventName, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Media query-token auth & group edit/delete realtime sync', () => {
  let baseUrl;
  let teacherA;
  let teacherB;
  let studentA;
  let teacherASock;
  let studentASock;
  const fixtureVideoPath = path.resolve(__dirname, '../../uploads', VIDEO_FIXTURE_FILE);
  let wroteFixture = false;

  before(async () => {
    const ctx = await setupHarness();
    baseUrl = ctx.baseUrl;
    if (!fs.existsSync(path.dirname(fixtureVideoPath))) {
      fs.mkdirSync(path.dirname(fixtureVideoPath), { recursive: true });
    }
    if (!fs.existsSync(fixtureVideoPath)) {
      fs.writeFileSync(fixtureVideoPath, Buffer.alloc(15, 0x41));
      wroteFixture = true;
    }

    teacherA = await loginAs(baseUrl, 'a', 'teacher');
    teacherB = await loginAs(baseUrl, 'b', 'teacher');
    studentA = await loginAs(baseUrl, 'a', 'student');

    teacherASock = await connectSocket(baseUrl, teacherA.accessToken);
    studentASock = await connectSocket(baseUrl, studentA.accessToken);
    await new Promise((r) => setTimeout(r, 150));
  });

  after(async () => {
    try { teacherASock?.disconnect(); } catch {}
    try { studentASock?.disconnect(); } catch {}
    if (wroteFixture && fs.existsSync(fixtureVideoPath)) {
      try { fs.unlinkSync(fixtureVideoPath); } catch {}
    }
    await teardownHarness();
  });

  it('accepts ?token= on GET video stream route, but rejects ?token= on regular API routes', async () => {
    const streamRes = await get(
      baseUrl,
      `/api/v1/videos/${VIDEOS.b}/stream?token=${encodeURIComponent(teacherB.accessToken)}`,
      { raw: true }
    );
    assert.equal(streamRes.status, 200);

    const apiRes = await get(
      baseUrl,
      `/api/v1/classes?token=${encodeURIComponent(teacherB.accessToken)}`
    );
    assert.equal(apiRes.status, 401);
  });

  it('emits group:message:edited and group:message:deleted to group members', async () => {
    const createRes = await post(baseUrl, '/api/v1/messages/groups', {
      token: teacherA.accessToken,
      body: { name: 'گروه تست همگام‌سازی', member_ids: [USERS.a.student] },
    });
    assert.equal(createRes.status, 201);
    const groupId = createRes.body.data.group.id;

    teacherASock.emit('join_message_group', { groupId });
    studentASock.emit('join_message_group', { groupId });
    await new Promise((r) => setTimeout(r, 150));

    const sendRes = await post(baseUrl, `/api/v1/messages/groups/${groupId}/messages`, {
      token: teacherA.accessToken,
      body: { content: 'پیام اولیه گروه' },
    });
    assert.equal(sendRes.status, 201);
    const msgId = sendRes.body.data.message.id;

    const editPromise = waitForEvent(studentASock, 'group:message:edited');
    const editRes = await put(baseUrl, `/api/v1/messages/groups/${groupId}/messages/${msgId}`, {
      token: teacherA.accessToken,
      body: { content: 'پیام ویرایش‌شده گروه' },
    });
    assert.equal(editRes.status, 200);
    const editedEvt = await editPromise;
    assert.equal(editedEvt.id, msgId);
    assert.equal(editedEvt.content, 'پیام ویرایش‌شده گروه');

    const delPromise = waitForEvent(studentASock, 'group:message:deleted');
    const delRes = await del(baseUrl, `/api/v1/messages/groups/${groupId}/messages/${msgId}`, {
      token: teacherA.accessToken,
    });
    assert.equal(delRes.status, 200);
    const deletedEvt = await delPromise;
    assert.equal(deletedEvt.id, msgId);
  });
});
