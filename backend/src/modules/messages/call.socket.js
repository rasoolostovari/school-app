/**
 * Real-time 1-on-1 WebRTC Call Signaling Handler (Socket.IO).
 * Supports configurable domestic STUN/TURN servers via env:
 *   - ICE_SERVERS_JSON (full JSON array of RTCIceServer objects)
 *   - TURN_URL / TURN_USERNAME / TURN_CREDENTIAL
 */
const db = require('../../config/database');
const { generateId, now } = require('../../utils/dbHelpers');
const { emitNotifications } = require('../../utils/realtime');

const RING_TIMEOUT_MS = 45_000;

// In-memory registry: callId -> call state
const activeCalls = new Map();
// userId -> callId
const userActiveCall = new Map();

function getIceServers() {
  if (process.env.ICE_SERVERS_JSON) {
    try {
      const parsed = JSON.parse(process.env.ICE_SERVERS_JSON);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } catch (_e) {}
  }

  const servers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  if (process.env.TURN_URL) {
    const turnEntry = { urls: process.env.TURN_URL };
    if (process.env.TURN_USERNAME) turnEntry.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) turnEntry.credential = process.env.TURN_CREDENTIAL;
    servers.unshift(turnEntry);
  }

  return servers;
}

function formatCallDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function persistCallLogMessage(io, call, endReason) {
  try {
    const icon = call.callType === 'video' ? '📹' : '📞';
    const typeLabel = call.callType === 'video' ? 'تماس تصویری' : 'تماس صوتی';
    let text = `${icon} ${typeLabel}`;

    if (call.durationSeconds > 0) {
      text = `${icon} ${typeLabel} (${formatCallDuration(call.durationSeconds)})`;
    } else if (endReason === 'rejected') {
      text = `${icon} ${typeLabel} رد شد`;
    } else if (endReason === 'missed' || endReason === 'unavailable') {
      text = `${icon} ${typeLabel} بی‌پاسخ`;
    } else if (endReason === 'cancelled') {
      text = `${icon} ${typeLabel} لغو شد`;
    } else {
      text = `${icon} ${typeLabel} پایان‌یافته`;
    }

    const msgId = generateId();
    const ts = now();
    await db('messages').insert({
      id: msgId,
      sender_id: call.callerId,
      receiver_id: call.receiverId,
      class_id: null,
      content: text,
      attachments: '[]',
      is_broadcast: false,
      is_read: call.durationSeconds > 0,
      is_edited: false,
      sent_at: ts,
    });

    const msgRow = await db('messages').where({ id: msgId }).first();
    const enriched = {
      ...msgRow,
      sender_name: call.callerName || 'کاربر',
      sender_role: call.callerRole || 'student',
      sender_username: call.callerUsername || '',
    };

    io.to(`user:${call.callerId}`).emit('message:new', enriched);
    io.to(`user:${call.receiverId}`).emit('message:new', enriched);

    if (endReason === 'missed' || endReason === 'unavailable') {
      const notifRow = {
        id: generateId(),
        user_id: call.receiverId,
        title: `${icon} ${typeLabel} بی‌پاسخ از ${call.callerName || 'کاربر'}`,
        body: `شما یک ${typeLabel} بی‌پاسخ دارید.`,
        type: 'call',
        data: JSON.stringify({ call_id: call.id, caller_id: call.callerId, call_type: call.callType }),
        is_read: false,
        created_at: ts,
      };
      await db('notifications').insert(notifRow).catch(() => {});
      emitNotifications(notifRow);
    }
  } catch (_e) {}
}

function cleanupCall(call) {
  if (!call) return;
  if (call.ringTimer) {
    clearTimeout(call.ringTimer);
    call.ringTimer = null;
  }
  activeCalls.delete(call.id);
  if (userActiveCall.get(String(call.callerId)) === call.id) {
    userActiveCall.delete(String(call.callerId));
  }
  if (userActiveCall.get(String(call.receiverId)) === call.id) {
    userActiveCall.delete(String(call.receiverId));
  }
}

async function finalizeCall(io, callId, endedByUserId, reason = 'ended') {
  const call = activeCalls.get(callId);
  if (!call || call.status === 'ended') return null;

  call.status = 'ended';
  call.endedAt = Date.now();
  call.durationSeconds = call.acceptedAt
    ? Math.max(0, Math.round((call.endedAt - call.acceptedAt) / 1000))
    : 0;

  cleanupCall(call);

  const payload = {
    callId: call.id,
    endedBy: endedByUserId || null,
    reason,
    durationSeconds: call.durationSeconds,
  };

  io.to(`user:${call.callerId}`).emit('call:ended', payload);
  io.to(`user:${call.receiverId}`).emit('call:ended', payload);

  await persistCallLogMessage(io, call, reason);
  return payload;
}

async function userHasActiveSocket(io, userId) {
  try {
    const sockets = await io.in(`user:${userId}`).fetchSockets();
    return sockets.length > 0;
  } catch (_e) {
    return false;
  }
}

function registerCallSocket(io, socket, authUser) {
  if (!authUser || !authUser.id) return;
  const selfId = String(authUser.id);

  socket.on('call:initiate', async ({ receiverId, callType = 'video' } = {}) => {
    try {
      const targetId = receiverId ? String(receiverId) : '';
      if (!targetId || targetId === selfId) {
        socket.emit('call:error', { message: 'مخاطب تماس نامعتبر است' });
        return;
      }

      if (userActiveCall.has(selfId)) {
        socket.emit('call:busy', { message: 'شما هم‌اکنون در یک تماس فعال هستید' });
        return;
      }

      const targetUser = await db('users')
        .where({ id: targetId })
        .select('id', 'display_name', 'username', 'role', 'school_id', 'avatar_url', 'is_active')
        .first();

      if (!targetUser || targetUser.is_active === false || targetUser.is_active === 0) {
        socket.emit('call:unavailable', { receiverId: targetId, message: 'مخاطب مورد نظر یافت نشد یا غیرفعال است' });
        return;
      }

      if (!authUser.school_id || !targetUser.school_id || String(authUser.school_id) !== String(targetUser.school_id)) {
        socket.emit('call:error', { message: 'برقراری تماس با کاربران مدرسه دیگر مجاز نیست' });
        return;
      }

      const normType = callType === 'audio' ? 'audio' : 'video';

      if (userActiveCall.has(targetId)) {
        socket.emit('call:busy', { receiverId: targetId, message: 'مخاطب در حال مکالمه با شخص دیگری است' });
        return;
      }

      const isOnline = await userHasActiveSocket(io, targetId);
      const callId = generateId();
      const callObj = {
        id: callId,
        schoolId: String(authUser.school_id),
        callerId: selfId,
        callerName: authUser.display_name || authUser.username || 'کاربر',
        callerRole: authUser.role || 'student',
        callerUsername: authUser.username || '',
        callerAvatar: authUser.avatar_url || null,
        receiverId: targetId,
        receiverName: targetUser.display_name || targetUser.username || 'کاربر',
        receiverRole: targetUser.role || 'student',
        receiverUsername: targetUser.username || '',
        receiverAvatar: targetUser.avatar_url || null,
        callType: normType,
        status: 'ringing',
        startedAt: Date.now(),
        acceptedAt: null,
        endedAt: null,
        durationSeconds: 0,
        ringTimer: null,
      };

      if (!isOnline) {
        socket.emit('call:unavailable', {
          callId,
          receiverId: targetId,
          message: 'مخاطب در حال حاضر آفلاین است',
        });
        await persistCallLogMessage(io, callObj, 'unavailable');
        return;
      }

      callObj.ringTimer = setTimeout(() => {
        const current = activeCalls.get(callId);
        if (current && current.status === 'ringing') {
          finalizeCall(io, callId, null, 'missed');
        }
      }, RING_TIMEOUT_MS);

      activeCalls.set(callId, callObj);
      userActiveCall.set(selfId, callId);
      userActiveCall.set(targetId, callId);

      socket.emit('call:ringing', {
        callId,
        callType: normType,
        peer: {
          id: targetUser.id,
          display_name: targetUser.display_name,
          username: targetUser.username,
          role: targetUser.role,
          avatar_url: targetUser.avatar_url,
        },
        startedAt: new Date(callObj.startedAt).toISOString(),
      });

      io.to(`user:${targetId}`).emit('call:incoming', {
        callId,
        callType: normType,
        caller: {
          id: authUser.id,
          display_name: authUser.display_name || authUser.username || 'کاربر',
          username: authUser.username || '',
          role: authUser.role || 'student',
          avatar_url: authUser.avatar_url || null,
        },
        startedAt: new Date(callObj.startedAt).toISOString(),
      });
    } catch (_e) {
      socket.emit('call:error', { message: 'خطا در برقراری تماس' });
    }
  });

  socket.on('call:accept', ({ callId } = {}) => {
    const call = activeCalls.get(callId);
    if (!call) {
      socket.emit('call:error', { message: 'تماس یافت نشد یا به پایان رسیده است' });
      return;
    }
    if (String(call.receiverId) !== selfId || call.status !== 'ringing') return;

    if (call.ringTimer) {
      clearTimeout(call.ringTimer);
      call.ringTimer = null;
    }
    call.status = 'accepted';
    call.acceptedAt = Date.now();

    const payload = {
      callId: call.id,
      acceptedAt: new Date(call.acceptedAt).toISOString(),
      callType: call.callType,
    };
    io.to(`user:${call.callerId}`).emit('call:accepted', payload);
    io.to(`user:${call.receiverId}`).emit('call:accepted', payload);
  });

  socket.on('call:reject', async ({ callId } = {}) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    if (String(call.receiverId) !== selfId && String(call.callerId) !== selfId) return;
    const reason = String(call.callerId) === selfId ? 'cancelled' : 'rejected';
    await finalizeCall(io, callId, selfId, reason);
  });

  socket.on('call:end', async ({ callId } = {}) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    if (String(call.receiverId) !== selfId && String(call.callerId) !== selfId) return;
    const reason = call.status === 'ringing' && String(call.callerId) === selfId ? 'cancelled' : 'ended';
    await finalizeCall(io, callId, selfId, reason);
  });

  socket.on('call:signal', ({ callId, signal } = {}) => {
    if (!callId || !signal) return;
    const call = activeCalls.get(callId);
    if (!call) return;
    const isCaller = String(call.callerId) === selfId;
    const isReceiver = String(call.receiverId) === selfId;
    if (!isCaller && !isReceiver) return;

    const targetId = isCaller ? call.receiverId : call.callerId;
    io.to(`user:${targetId}`).emit('call:signal', {
      callId: call.id,
      fromUserId: selfId,
      signal,
    });
  });

  socket.on('disconnect', async () => {
    const cid = userActiveCall.get(selfId);
    if (!cid) return;
    // Wait briefly so rapid page reloads or secondary tabs keep the call alive
    setTimeout(async () => {
      const stillOnline = await userHasActiveSocket(io, selfId);
      if (!stillOnline) {
        const call = activeCalls.get(cid);
        if (call && (String(call.callerId) === selfId || String(call.receiverId) === selfId)) {
          await finalizeCall(io, cid, selfId, 'disconnected');
        }
      }
    }, 1500);
  });
}

module.exports = {
  registerCallSocket,
  getIceServers,
  activeCalls,
  userActiveCall,
  finalizeCall,
  userHasActiveSocket,
};
