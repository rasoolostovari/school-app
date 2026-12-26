/**
 * Real-time 1-on-1 WebRTC call signaling & ICE/TURN config smoke tests,
 * plus honest SMS gateway mode check.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { setupHarness, teardownHarness, db } = require('../support/harness');
const { get, post } = require('../support/http');
const { login, loginAs } = require('../support/auth');
const { USERS, emailFor } = require('../fixtures/twoSchools');
const smsGateway = require('../../src/services/smsGateway');
const smsService = require('../../src/services/sms.service');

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

describe('1-on-1 WebRTC call signaling, ICE config, and honest SMS adapter', () => {
  let baseUrl;
  let teacherA;
  let studentA;
  let studentA2;
  let teacherB;
  let teacherASock;
  let studentASock;
  let studentA2Sock;
  let teacherBSock;

  before(async () => {
    const ctx = await setupHarness();
    baseUrl = ctx.baseUrl;

    teacherA = await loginAs(baseUrl, 'a', 'teacher');
    studentA = await loginAs(baseUrl, 'a', 'student');
    studentA2 = await login(baseUrl, emailFor('a', 'student2'));
    teacherB = await loginAs(baseUrl, 'b', 'teacher');

    teacherASock = await connectSocket(baseUrl, teacherA.accessToken);
    studentASock = await connectSocket(baseUrl, studentA.accessToken);
    studentA2Sock = await connectSocket(baseUrl, studentA2.accessToken);
    teacherBSock = await connectSocket(baseUrl, teacherB.accessToken);
    // Allow passive room joins to finish
    await new Promise((r) => setTimeout(r, 150));
  });

  after(async () => {
    closeSocket(teacherASock);
    closeSocket(studentASock);
    closeSocket(studentA2Sock);
    closeSocket(teacherBSock);
    await teardownHarness();
  });

  it('returns configurable ICE servers from GET /api/v1/messages/calls/ice-servers', async () => {
    const prevTurnUrl = process.env.TURN_URL;
    const prevTurnUser = process.env.TURN_USERNAME;
    const prevTurnCred = process.env.TURN_CREDENTIAL;
    const prevJson = process.env.ICE_SERVERS_JSON;
    try {
      delete process.env.ICE_SERVERS_JSON;
      delete process.env.TURN_URL;
      delete process.env.TURN_USERNAME;
      delete process.env.TURN_CREDENTIAL;

      const resDefault = await get(baseUrl, '/api/v1/messages/calls/ice-servers', {
        token: teacherA.accessToken,
      });
      assert.equal(resDefault.status, 200);
      assert.ok(Array.isArray(resDefault.body?.data?.iceServers));
      assert.ok(resDefault.body.data.iceServers.some((s) => String(s.urls).startsWith('stun:')));

      process.env.TURN_URL = 'turn:turn.school.local:3478';
      process.env.TURN_USERNAME = 'edu';
      process.env.TURN_CREDENTIAL = 'secret';

      const resTurn = await get(baseUrl, '/api/v1/messages/calls/ice-servers', {
        token: teacherA.accessToken,
      });
      assert.equal(resTurn.status, 200);
      assert.equal(resTurn.body.data.iceServers[0].urls, 'turn:turn.school.local:3478');
      assert.equal(resTurn.body.data.iceServers[0].username, 'edu');
      assert.equal(resTurn.body.data.iceServers[0].credential, 'secret');
    } finally {
      if (prevTurnUrl === undefined) delete process.env.TURN_URL;
      else process.env.TURN_URL = prevTurnUrl;
      if (prevTurnUser === undefined) delete process.env.TURN_USERNAME;
      else process.env.TURN_USERNAME = prevTurnUser;
      if (prevTurnCred === undefined) delete process.env.TURN_CREDENTIAL;
      else process.env.TURN_CREDENTIAL = prevTurnCred;
      if (prevJson === undefined) delete process.env.ICE_SERVERS_JSON;
      else process.env.ICE_SERVERS_JSON = prevJson;
    }
  });

  it('REST POST /messages/calls/initiate checks real online status and enforces same-school', async () => {
    const okRes = await post(baseUrl, '/api/v1/messages/calls/initiate', {
      token: teacherA.accessToken,
      body: { receiver_id: USERS.a.student, call_type: 'video' },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body?.data?.call?.transport, 'webrtc_socket_io');
    assert.equal(okRes.body?.data?.call?.receiver_online, true);
    assert.equal(okRes.body?.data?.call?.status, 'ready');

    const crossRes = await post(baseUrl, '/api/v1/messages/calls/initiate', {
      token: teacherA.accessToken,
      body: { receiver_id: USERS.b.teacher, call_type: 'audio' },
    });
    assert.equal(crossRes.status, 403);
  });

  it('blocks cross-school Socket.IO call:initiate with call:error', async () => {
    const errPromise = waitForEvent(teacherASock, 'call:error');
    teacherASock.emit('call:initiate', { receiverId: USERS.b.teacher, callType: 'audio' });
    const err = await errPromise;
    assert.match(String(err.message), /مدرسه دیگر/);
  });

  it('relays full 1-on-1 signaling lifecycle privately and persists real call log message', async () => {
    let observerGotSignal = false;
    const onObserverSignal = () => {
      observerGotSignal = true;
    };
    studentA2Sock.on('call:signal', onObserverSignal);

    const ringingPromise = waitForEvent(teacherASock, 'call:ringing');
    const incomingPromise = waitForEvent(studentASock, 'call:incoming');
    teacherASock.emit('call:initiate', { receiverId: USERS.a.student, callType: 'video' });

    const [ringing, incoming] = await Promise.all([ringingPromise, incomingPromise]);
    assert.ok(ringing.callId);
    assert.equal(incoming.callId, ringing.callId);
    assert.equal(incoming.callType, 'video');
    assert.equal(incoming.caller.id, USERS.a.teacher);

    // Third user trying to call busy student receives call:busy
    const busyPromise = waitForEvent(studentA2Sock, 'call:busy');
    studentA2Sock.emit('call:initiate', { receiverId: USERS.a.student, callType: 'audio' });
    const busy = await busyPromise;
    assert.ok(busy.message);

    // Receiver accepts
    const callerAccepted = waitForEvent(teacherASock, 'call:accepted');
    const receiverAccepted = waitForEvent(studentASock, 'call:accepted');
    studentASock.emit('call:accept', { callId: ringing.callId });
    await Promise.all([callerAccepted, receiverAccepted]);

    // Caller sends SDP offer -> receiver receives it privately
    const offerWait = waitForEvent(studentASock, 'call:signal');
    teacherASock.emit('call:signal', {
      callId: ringing.callId,
      signal: { type: 'offer', sdp: { type: 'offer', sdp: 'v=0-fake-offer' } },
    });
    const offerEvt = await offerWait;
    assert.equal(offerEvt.fromUserId, USERS.a.teacher);
    assert.equal(offerEvt.signal.type, 'offer');

    // Receiver sends SDP answer -> caller receives it privately
    const answerWait = waitForEvent(teacherASock, 'call:signal');
    studentASock.emit('call:signal', {
      callId: ringing.callId,
      signal: { type: 'answer', sdp: { type: 'answer', sdp: 'v=0-fake-answer' } },
    });
    const answerEvt = await answerWait;
    assert.equal(answerEvt.fromUserId, USERS.a.student);
    assert.equal(answerEvt.signal.type, 'answer');

    // Wait briefly to measure duration > 0 and confirm observer never got signaled
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal(observerGotSignal, false);
    studentA2Sock.off('call:signal', onObserverSignal);

    // End call -> both receive call:ended & message:new with real persisted call log
    const callerEnded = waitForEvent(teacherASock, 'call:ended');
    const receiverEnded = waitForEvent(studentASock, 'call:ended');
    const callerMsg = waitForEvent(teacherASock, 'message:new');
    const receiverMsg = waitForEvent(studentASock, 'message:new');
    teacherASock.emit('call:end', { callId: ringing.callId });

    const [endedA, endedB, msgA, msgB] = await Promise.all([
      callerEnded,
      receiverEnded,
      callerMsg,
      receiverMsg,
    ]);
    assert.equal(endedA.callId, ringing.callId);
    assert.equal(endedB.reason, 'ended');
    assert.ok(endedA.durationSeconds >= 1);
    assert.match(String(msgA.content), /تماس تصویری/);
    assert.equal(msgA.id, msgB.id);

    const dbMsg = await db('messages').where({ id: msgA.id }).first();
    assert.ok(dbMsg);
    assert.equal(dbMsg.sender_id, USERS.a.teacher);
    assert.equal(dbMsg.receiver_id, USERS.a.student);
  });

  it('handles offline target with call:unavailable and creates missed-call notification', async () => {
    closeSocket(studentA2Sock);
    await new Promise((r) => setTimeout(r, 150));

    const unavailablePromise = waitForEvent(teacherASock, 'call:unavailable');
    teacherASock.emit('call:initiate', { receiverId: USERS.a.student2, callType: 'audio' });
    const evt = await unavailablePromise;
    assert.equal(evt.receiverId, USERS.a.student2);

    const notif = await db('notifications')
      .where({ user_id: USERS.a.student2, type: 'call' })
      .orderBy('created_at', 'desc')
      .first();
    assert.ok(notif);
    assert.match(String(notif.title), /بی‌پاسخ/);
  });

  it('reports honest local_mock / unsupported_provider status when SMS gateway keys are missing', async () => {
    const prevKey = smsGateway.apiKey;
    const prevProv = smsService.provider;
    const prevSvcKey = smsService.apiKey;
    try {
      smsGateway.apiKey = '';
      const entry = await smsGateway.sendPatternSms({
        schoolId: 'school-a',
        receptor: '09123456789',
        template: 'test-tpl',
        messagePreview: 'تست صداقت وضعیت',
      });
      assert.equal(entry.status, 'simulated_local_log');
      assert.equal(entry.mode, 'local_mock');

      smsService.provider = 'faraz';
      smsService.apiKey = 'dummy-key';
      const svcRes = await smsService.send('09123456789', 'تست');
      assert.equal(svcRes.success, false);
      assert.equal(svcRes.mode, 'unsupported_provider');
    } finally {
      smsGateway.apiKey = prevKey;
      smsService.provider = prevProv;
      smsService.apiKey = prevSvcKey;
    }
  });
});
