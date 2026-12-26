/**
 * Phase 2 real-time Socket.IO sync regression tests:
 * - schoolMeetings: POST /items & DELETE /items/:id emit school_meeting_item_updated;
 *   PUT /notices/:id & DELETE /notices/:id emit school_notice_updated
 * - videos: POST/PUT/DELETE /folders emit video:updated to class feed;
 *   DELETE /:id emits video:deleted to class feed & school admins
 * - school: POST /students emits school:member_updated, class:member_added & class:roster_updated;
 *   DELETE /students/:id emits class:roster_updated
 * - studyPlanner: POST /logs emits study_planner:updated to parent & linked teacher
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { setupHarness, teardownHarness, db } = require('../support/harness');
const { post, put, del } = require('../support/http');
const { loginAs } = require('../support/auth');
const { CLASSES, USERS, SCHOOLS } = require('../fixtures/twoSchools');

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

function waitForEvent(socket, eventName, predicate = null, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for socket event "${eventName}"`));
    }, timeoutMs);
    const handler = (payload) => {
      if (predicate && !predicate(payload)) return;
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

describe('Phase 2 real-time Socket.IO sync', () => {
  let baseUrl;
  let adminA;
  let teacherA;
  let studentA;
  let parentA;
  let adminSock;
  let teacherSock;
  let studentSock;
  let parentSock;

  before(async () => {
    ({ baseUrl } = await setupHarness());
    adminA = (await loginAs(baseUrl, 'a', 'admin')).accessToken;
    teacherA = (await loginAs(baseUrl, 'a', 'teacher')).accessToken;
    studentA = (await loginAs(baseUrl, 'a', 'student')).accessToken;
    parentA = (await loginAs(baseUrl, 'a', 'parent')).accessToken;

    [adminSock, teacherSock, studentSock, parentSock] = await Promise.all([
      connectSocket(baseUrl, adminA),
      connectSocket(baseUrl, teacherA),
      connectSocket(baseUrl, studentA),
      connectSocket(baseUrl, parentA),
    ]);
  });

  after(async () => {
    closeSocket(adminSock);
    closeSocket(teacherSock);
    closeSocket(studentSock);
    closeSocket(parentSock);
    await teardownHarness();
  });

  it('schoolMeetings emits school_notice_updated on create/update/delete', async () => {
    const createdEvent = waitForEvent(teacherSock, 'school_notice_updated');
    const createRes = await post(baseUrl, '/api/v1/school-meetings/notices', {
      token: adminA,
      body: { title: 'اعلامیه آزمایشی', content: 'متن اولیه' },
    });
    assert.equal(createRes.status, 201);
    const noticeId = createRes.body.data.notice.id;
    await createdEvent;

    const updatedEvent = waitForEvent(teacherSock, 'school_notice_updated');
    const updRes = await put(baseUrl, `/api/v1/school-meetings/notices/${noticeId}`, {
      token: adminA,
      body: { title: 'اعلامیه ویرایش‌شده', content: 'متن جدید' },
    });
    assert.equal(updRes.status, 200);
    await updatedEvent;

    const deletedEvent = waitForEvent(teacherSock, 'school_notice_updated');
    const delRes = await del(baseUrl, `/api/v1/school-meetings/notices/${noticeId}`, { token: adminA });
    assert.equal(delRes.status, 200);
    await deletedEvent;
  });

  it('schoolMeetings emits school_meeting_item_updated on POST /items and DELETE /items/:id', async () => {
    const fd = new FormData();
    fd.append('title', 'سند آزمایشی جلسه');
    fd.append('media_type', 'file');
    fd.append('category_group', 'عمومی');
    fd.append('file', new Blob(['hello school meeting'], { type: 'text/plain' }), 'meeting.txt');

    const createdEvent = waitForEvent(
      teacherSock,
      'school_meeting_item_updated',
      (p) => p?.action === 'created'
    );
    const uploadRes = await fetch(`${baseUrl}/api/v1/school-meetings/items`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminA}` },
      body: fd,
    });
    const uploadBody = await uploadRes.json();
    assert.equal(uploadRes.status, 201);
    const itemId = uploadBody.data.item.id;
    const cPayload = await createdEvent;
    assert.equal(cPayload.id, itemId);

    const deletedEvent = waitForEvent(
      teacherSock,
      'school_meeting_item_updated',
      (p) => p?.action === 'deleted' && p?.id === itemId
    );
    const delRes = await del(baseUrl, `/api/v1/school-meetings/items/${itemId}`, { token: adminA });
    assert.equal(delRes.status, 200);
    await deletedEvent;
  });

  it('videos emits video:updated on folder create/update/delete and video:deleted on video delete', async () => {
    const folderCreated = waitForEvent(
      studentSock,
      'video:updated',
      (p) => p?.action === 'folder_created'
    );
    const createFolderRes = await post(baseUrl, '/api/v1/videos/folders', {
      token: teacherA,
      body: { name: 'پوشه همگام‌سازی', class_ids: [CLASSES.a] },
    });
    assert.equal(createFolderRes.status, 201);
    const folderId = createFolderRes.body.data.folder.id;
    const fcPayload = await folderCreated;
    assert.equal(fcPayload.folder_id, folderId);

    const folderUpdated = waitForEvent(
      studentSock,
      'video:updated',
      (p) => p?.action === 'folder_updated' && p?.folder_id === folderId
    );
    const updFolderRes = await put(baseUrl, `/api/v1/videos/folders/${folderId}`, {
      token: teacherA,
      body: { name: 'پوشه ویرایش‌شده', class_ids: [CLASSES.a] },
    });
    assert.equal(updFolderRes.status, 200);
    await folderUpdated;

    const folderDeleted = waitForEvent(
      studentSock,
      'video:updated',
      (p) => p?.action === 'folder_deleted' && p?.folder_id === folderId
    );
    const delFolderRes = await del(baseUrl, `/api/v1/videos/folders/${folderId}`, { token: teacherA });
    assert.equal(delFolderRes.status, 200);
    await folderDeleted;

    // Seed a video directly linked to CLASSES.a via video_classes and verify delete emits video:deleted
    const videoId = 'vid-phase2-sync-test';
    await db('videos').insert({
      id: videoId,
      title: 'ویدیو تست حذف',
      file_url: '/uploads/videos/nonexistent-phase2.mp4',
      teacher_id: USERS.a.teacher,
      class_id: null,
      target_class_ids: JSON.stringify([CLASSES.a]),
    });
    await db('video_classes').insert({
      id: 'vc-phase2-sync-test',
      video_id: videoId,
      class_id: CLASSES.a,
    });

    const videoDeleted = waitForEvent(
      studentSock,
      'video:deleted',
      (p) => p?.video_id === videoId
    );
    const delVidRes = await del(baseUrl, `/api/v1/videos/${videoId}`, { token: teacherA });
    assert.equal(delVidRes.status, 200);
    await videoDeleted;
  });

  it('POST /school/students emits school:member_updated, class:member_added and class:roster_updated; DELETE emits class:roster_updated', async () => {
    const adminMemberEvt = waitForEvent(
      adminSock,
      'school:member_updated',
      (p) => p?.action === 'student_added'
    );
    const teacherRosterEvt = waitForEvent(
      teacherSock,
      'class:roster_updated',
      (p) => p?.class_id === CLASSES.a
    );
    const teacherMemberAddedEvt = waitForEvent(
      teacherSock,
      'class:member_added',
      (p) => p?.class_id === CLASSES.a
    );

    const addRes = await post(baseUrl, '/api/v1/school/students', {
      token: adminA,
      body: {
        name: 'دانش‌آموز تست سینک',
        student_code: 'SYNC-9001',
        class_id: CLASSES.a,
      },
    });
    assert.ok(addRes.status === 200 || addRes.status === 201, `Expected 200/201, got ${addRes.status}`);
    const newStudentId = addRes.body.data.student.id;
    await Promise.all([adminMemberEvt, teacherRosterEvt, teacherMemberAddedEvt]);

    const teacherDelRosterEvt = waitForEvent(
      teacherSock,
      'class:roster_updated',
      (p) => p?.class_id === CLASSES.a && p?.user_id === newStudentId
    );
    const delRes = await del(baseUrl, `/api/v1/school/students/${newStudentId}`, { token: adminA });
    assert.equal(delRes.status, 200);
    await teacherDelRosterEvt;
  });

  it('POST /study-planner/logs emits study_planner:updated to parent and linked teacher', async () => {
    const parentEvt = waitForEvent(
      parentSock,
      'study_planner:updated',
      (p) => p?.student_id === USERS.a.student
    );
    const teacherEvt = waitForEvent(
      teacherSock,
      'study_planner:updated',
      (p) => p?.student_id === USERS.a.student
    );

    const res = await post(baseUrl, '/api/v1/study-planner/logs', {
      token: studentA,
      body: {
        log_date: new Date().toISOString().slice(0, 10),
        subject: 'ریاضی',
        topic: 'تست همگام‌سازی فاز ۲',
        study_minutes: 45,
        test_count: 10,
      },
    });
    assert.ok(res.status === 200 || res.status === 201, `Expected 200/201, got ${res.status}`);
    await Promise.all([parentEvt, teacherEvt]);
  });
});
