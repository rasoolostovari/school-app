const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const db = require('./config/database');
const { isSchoolAdmin, assertOwnsClass } = require('./middleware/auth');
const { getUserFeedClassIds } = require('./utils/parentLinkHelper');
const { setIO } = require('./utils/realtime');
const { loadClassroomSnapshot, scheduleSave, clearSession } = require('./services/classroomPersistence');
const { registerSchoolWebinarSocket } = require('./modules/schoolMeetings/webinar.socket');
const { registerCallSocket } = require('./modules/messages/call.socket');
const { isAllowedOrigin } = require('./utils/corsOrigins');
const { isPilotMode, getPilotLimits } = require('./middleware/pilotGuard');

// In-memory active live classrooms manager
const activeClassrooms = new Map();
// Track active socket count per user for real-time online/offline presence
const onlineUserSockets = new Map();

function isUserOnline(userId) {
  if (!userId) return false;
  return (onlineUserSockets.get(String(userId)) || 0) > 0;
}

function parseCookieHeader(cookieHeader, name) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...v] = part.trim().split('=');
    if (k === name && v.length > 0) {
      try {
        return decodeURIComponent(v.join('='));
      } catch {
        return v.join('=');
      }
    }
  }
  return null;
}

function extractSocketToken(socket) {
  const authToken = socket.handshake?.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.trim().replace(/^Bearer\s+/i, '');
  }

  const header = socket.handshake?.headers?.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }

  const cookieToken =
    parseCookieHeader(socket.handshake?.headers?.cookie, 'accessToken') ||
    parseCookieHeader(socket.handshake?.headers?.cookie, 'access_token');
  if (cookieToken) {
    return cookieToken;
  }

  return null;
}

function getOrCreateClassroom(classId) {
  if (!activeClassrooms.has(classId)) {
    const room = {
      classId,
      isLive: false,
      startedAt: null,
      teacherSocketId: null,
      teacherId: null,
      teacherName: null,
      title: '',
      participants: new Map(),
      whiteboardStrokes: [],
      boardType: 'white',
      docState: null,
      boardPages: null,
      currentPage: 1,
      chatMessages: [],
    };
    activeClassrooms.set(classId, room);

    loadClassroomSnapshot(classId).then((snapshot) => {
      if (snapshot && activeClassrooms.has(classId)) {
        const currentRoom = activeClassrooms.get(classId);
        if (currentRoom.whiteboardStrokes.length === 0 && snapshot.strokes?.length > 0) {
          currentRoom.whiteboardStrokes = snapshot.strokes;
        }
        if (currentRoom.chatMessages.length === 0 && snapshot.chatMessages?.length > 0) {
          currentRoom.whiteboardStrokes = currentRoom.whiteboardStrokes || [];
          currentRoom.chatMessages = snapshot.chatMessages;
        }
        if (!currentRoom.docState && snapshot.docState) {
          currentRoom.docState = snapshot.docState;
        }
        if (!currentRoom.boardPages && snapshot.boardPages) {
          currentRoom.boardPages = snapshot.boardPages;
        }
        if (snapshot.boardType) currentRoom.boardType = snapshot.boardType;
        if (snapshot.currentPage) currentRoom.currentPage = snapshot.currentPage;
      }
    }).catch(() => {});
  }
  return activeClassrooms.get(classId);
}

function initSocket(server, config) {
  const io = new Server(server, {
    cors: {
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin, config)) {
          return callback(null, true);
        }
        return callback(new Error('CORS origin not allowed'), false);
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['polling', 'websocket'],
    perMessageDeflate: false,
    maxHttpBufferSize: 2 * 1024 * 1024,
    pingTimeout: 45000,
    pingInterval: 15000,
  });

  // Authenticate every Socket.IO handshake using JWT (#3/F8)
  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) {
        return next(new Error('احراز هویت برای اتصال وب‌سوکت الزامی است'));
      }

      const decoded = jwt.verify(token, config.jwt.secret);
      if (decoded.typ === 'refresh') {
        return next(new Error('توکن نامعتبر است'));
      }

      const user = await db('users')
        .where({ id: decoded.userId })
        .select('id', 'email', 'username', 'display_name', 'role', 'school_id', 'avatar_url', 'student_code', 'is_active', 'token_version')
        .first();

      if (!user || user.is_active === false || user.is_active === 0) {
        return next(new Error('کاربر یافت نشد یا غیرفعال است'));
      }

      if (decoded.tv !== undefined && Number(decoded.tv) !== Number(user.token_version || 0)) {
        return next(new Error('نشست کاربری ابطال شده است'));
      }

      if (decoded.jti) {
        const revoked = await db('revoked_tokens')
          .where({ jti: decoded.jti })
          .first()
          .catch(() => null);
        if (revoked) {
          return next(new Error('توکن احراز هویت ابطال شده است'));
        }
      }

      socket.data.user = user;
      socket.data.tokenJti = decoded.jti || null;
      socket.data.tokenVersion = decoded.tv !== undefined ? Number(decoded.tv) : Number(user.token_version || 0);
      socket.data.tokenExp = decoded.exp ? decoded.exp * 1000 : null;
      socket.data.lastSessionCheck = Date.now();
      return next();
    } catch (_err) {
      return next(new Error('توکن احراز هویت نامعتبر یا منقضی شده است'));
    }
  });

  const isSessionStillValid = async (socket) => {
    try {
      if (socket.data.tokenExp && Date.now() > socket.data.tokenExp) {
        socket.emit('error_message', { message: 'نشست کاربری منقضی شده است' });
        socket.disconnect(true);
        return false;
      }
      if (Date.now() - (socket.data.lastSessionCheck || 0) < 15000) {
        return true;
      }
      const freshUser = await db('users')
        .where({ id: socket.data.user.id })
        .select('id', 'is_active', 'token_version', 'role', 'school_id')
        .first();
      if (!freshUser || freshUser.is_active === false || freshUser.is_active === 0) {
        socket.disconnect(true);
        return false;
      }
      if (Number(freshUser.token_version || 0) !== Number(socket.data.tokenVersion || 0)) {
        socket.disconnect(true);
        return false;
      }
      if (socket.data.tokenJti) {
        const revoked = await db('revoked_tokens')
          .where({ jti: socket.data.tokenJti })
          .first()
          .catch(() => null);
        if (revoked) {
          socket.disconnect(true);
          return false;
        }
      }
      socket.data.lastSessionCheck = Date.now();
      return true;
    } catch (_e) {
      return true;
    }
  };

  const syncPassiveRooms = async (targetSocket, userObj) => {
    if (!targetSocket || !userObj || !userObj.id) return;
    try {
      // Clear previous class_feed:* rooms before re-joining the fresh authoritative set
      for (const roomName of Array.from(targetSocket.rooms || [])) {
        if (typeof roomName === 'string' && roomName.startsWith('class_feed:')) {
          targetSocket.leave(roomName);
        }
      }
      targetSocket.join(`user:${userObj.id}`);
      if (userObj.school_id) {
        targetSocket.join(`school:${userObj.school_id}`);
        const normRole = String(userObj.role || 'student').trim().toLowerCase();
        targetSocket.join(`role:${userObj.school_id}:${normRole}`);
        const feedClassIds = await getUserFeedClassIds(userObj);
        for (const cid of feedClassIds) {
          targetSocket.join(`class_feed:${cid}`);
        }
      }
    } catch (_e) {}
  };

  setIO(io, syncPassiveRooms);

  io.on('connection', (socket) => {
    const authUser = socket.data.user;
    if (!authUser) {
      socket.disconnect(true);
      return;
    }
    socket.data.authUser = authUser;

    // Register school webinar socket signaling and chat
    registerSchoolWebinarSocket(io, socket, authUser);

    // Register 1-on-1 WebRTC audio/video call signaling
    registerCallSocket(io, socket, authUser);

    let currentClassId = null;
    let eventWindowStart = Date.now();
    let eventCount = 0;
    const allowSocketEvent = (limitPerSecond = 60) => {
      const now = Date.now();
      if (now - eventWindowStart > 1000) {
        eventWindowStart = now;
        eventCount = 0;
      }
      eventCount += 1;
      return eventCount <= limitPerSecond;
    };

    const currentUser = {
      id: authUser.id,
      name: authUser.display_name || authUser.username || 'کاربر',
      role: authUser.role || 'student',
      school_id: authUser.school_id,
      avatar: authUser.avatar_url || null,
    };

    // Automatically join personal, school, role, and passive class_feed:* rooms
    // (strictly separate from live classroom `class:${classId}` so participant counts stay exact)
    socket.join(`user:${authUser.id}`);
    const userIdStr = String(authUser.id);
    const prevSocketCount = onlineUserSockets.get(userIdStr) || 0;
    onlineUserSockets.set(userIdStr, prevSocketCount + 1);
    if (prevSocketCount === 0 && authUser.school_id) {
      io.to(`school:${authUser.school_id}`).emit('presence:update', {
        user_id: authUser.id,
        online: true,
        last_seen_at: null,
      });
    }
    if (authUser.school_id) {
      socket.join(`school:${authUser.school_id}`);
      socket.join(`role:${authUser.school_id}:${String(authUser.role || 'student').trim().toLowerCase()}`);
    }
    syncPassiveRooms(socket, authUser);

    socket.on('refresh_subscriptions', async () => {
      if (!(await isSessionStillValid(socket))) return;
      await syncPassiveRooms(socket, authUser);
    });

    // Verified subscription to school messaging group rooms
    socket.on('join_message_group', async ({ groupId } = {}) => {
      if (!groupId) return;
      if (!(await isSessionStillValid(socket))) return;
      try {
        const group = await db('message_groups').where({ id: groupId }).first();
        if (!group) return;
        if (group.school_id && authUser.school_id && group.school_id !== authUser.school_id) return;
        const isMember =
          isSchoolAdmin(authUser) ||
          group.created_by === authUser.id ||
          Boolean(await db('message_group_members').where({ group_id: groupId, user_id: authUser.id }).first());
        if (!isMember) return;
        socket.join(`group:${groupId}`);
      } catch (_e) {}
    });

    socket.on('leave_message_group', ({ groupId } = {}) => {
      if (!groupId) return;
      socket.leave(`group:${groupId}`);
    });

    // Real-time typing indicator for 1-on-1 and group chats
    socket.on('chat:typing', async ({ to_user_id, group_id, is_typing } = {}) => {
      if (!allowSocketEvent(25)) return;
      const typingFlag = Boolean(is_typing);
      const fromName = authUser.display_name || authUser.username || 'کاربر';
      if (group_id) {
        if (!socket.rooms.has(`group:${group_id}`)) return;
        socket.to(`group:${group_id}`).emit('chat:typing', {
          group_id,
          from_user_id: authUser.id,
          from_name: fromName,
          is_typing: typingFlag,
        });
        return;
      }
      if (to_user_id && String(to_user_id) !== userIdStr) {
        try {
          if (authUser.school_id) {
            const target = await db('users')
              .where({ id: to_user_id, school_id: authUser.school_id })
              .select('id')
              .first();
            if (!target) return;
          }
          io.to(`user:${to_user_id}`).emit('chat:typing', {
            from_user_id: authUser.id,
            from_name: fromName,
            is_typing: typingFlag,
          });
        } catch (_e) {}
      }
    });

    // ── Join a Class Room ──
    socket.on('join_class', async ({ classId } = {}) => {
      if (!classId) return;
      if (!(await isSessionStillValid(socket))) return;

      let cls = null;
      try {
        cls = await assertOwnsClass(authUser, classId, { allowEnrolled: true });
      } catch (_err) {
        socket.emit('error_message', { message: 'شما مجاز به ورود به این کلاس نیستید' });
        return;
      }

      // Clean up previous room membership if switching rooms (SEC-SOCKET-012)
      if (currentClassId && String(currentClassId) !== String(classId)) {
        socket.leave(`class:${currentClassId}`);
        if (activeClassrooms.has(currentClassId)) {
          const prevRoom = activeClassrooms.get(currentClassId);
          const prevParticipant = prevRoom.participants.get(socket.id);
          prevRoom.participants.delete(socket.id);
          if (prevRoom.teacherSocketId === socket.id) {
            prevRoom.teacherSocketId = null;
          }
          io.to(`class:${currentClassId}`).emit('participant_left', {
            socketId: socket.id,
            userId: prevParticipant?.userId,
            name: prevParticipant?.name,
            participantsCount: prevRoom.participants.size,
          });
        }
      }

      currentClassId = classId;
      socket.join(`class:${classId}`);

      const room = getOrCreateClassroom(classId);

      // Derive teacher privileges strictly from verified server-side user + class ownership (#3/F8)
      const isTeacher = (authUser.role === 'teacher' && cls.teacher_id === authUser.id)
        || isSchoolAdmin(authUser);

      // Enforce participant cap in PILOT_MODE=true for non-teachers
      if (isPilotMode() && !isTeacher && !room.participants.has(socket.id)) {
        const { max_live_participants: maxCap } = getPilotLimits();
        if (room.participants.size >= maxCap) {
          socket.emit('error_message', {
            message: `در نسخه پایلوت حداکثر ظرفیت کلاس آنلاین ${maxCap.toLocaleString('fa-IR')} نفر است.`,
          });
          return;
        }
      }
      const canDraw = isTeacher;
      const canMic = isTeacher;
      const canCamera = isTeacher;
      const canScreenShare = isTeacher;

      room.participants.set(socket.id, {
        socketId: socket.id,
        userId: currentUser.id,
        name: currentUser.name,
        role: isTeacher ? authUser.role : 'student',
        avatar: currentUser.avatar,
        handRaised: false,
        micOn: false,
        cameraOn: false,
        canDraw,
        canMic,
        canCamera,
        canScreenShare,
        joinedAt: new Date().toISOString(),
      });

      if (isTeacher) {
        room.teacherSocketId = socket.id;
        room.teacherId = currentUser.id;
        room.teacherName = currentUser.name;
      }

      const participantsList = Array.from(room.participants.values());

      socket.emit('init_class_state', {
        isLive: room.isLive,
        startedAt: room.startedAt,
        teacherId: room.teacherId,
        teacherName: room.teacherName,
        teacherSocketId: room.teacherSocketId,
        boardType: room.boardType,
        strokes: room.whiteboardStrokes,
        boardTexts: room.boardTexts || [],
        docState: room.docState || null,
        boardPages: room.boardPages || null,
        currentPage: room.currentPage || 1,
        chatMessages: room.chatMessages.slice(-50),
        participants: participantsList,
        canDraw,
        canMic,
        canCamera,
        canScreenShare,
        screenSharingUser: room.screenSharingUser || null,
      });

      socket.to(`class:${classId}`).emit('participant_joined', {
        participant: room.participants.get(socket.id),
        participantsCount: room.participants.size,
      });
    });

    const isRoomTeacher = (room) => {
      if (!room) return false;
      if (room.teacherSocketId === socket.id) return true;
      const participant = room.participants.get(socket.id);
      return Boolean(participant && (participant.role === 'teacher' || participant.role === 'admin' || participant.role === 'manager'));
    };

    // ── Teacher Starts Live Class ──
    socket.on('start_live', ({ classId, title, boardType } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;

      room.isLive = true;
      room.startedAt = new Date().toISOString();
      room.title = title || 'کلاس آنلاین زنده';
      room.boardType = boardType || room.boardType || 'white';
      room.teacherSocketId = socket.id;
      room.teacherId = currentUser.id;
      room.teacherName = currentUser.name;

      io.to(`class:${classId}`).emit('class_live_started', {
        classId,
        title: room.title,
        startedAt: room.startedAt,
        teacherId: room.teacherId,
        teacherName: room.teacherName,
        teacherSocketId: socket.id,
      });
      scheduleSave(classId, room);
    });

    // ── Teacher Ends Live Class ──
    socket.on('end_live', ({ classId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;

      room.isLive = false;
      const durationSeconds = room.startedAt
        ? Math.round((Date.now() - new Date(room.startedAt).getTime()) / 1000)
        : 0;

      io.to(`class:${classId}`).emit('class_live_ended', {
        classId,
        durationSeconds,
      });

      room.startedAt = null;
      clearSession(classId);
      room.whiteboardStrokes = [];
    });

    const canUserDraw = (room) => {
      if (!room) return false;
      if (isRoomTeacher(room)) return true;
      const participant = room.participants.get(socket.id);
      return Boolean(participant && participant.canDraw);
    };

    socket.on('wb_draw', ({ classId, stroke } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (room) {
        room.whiteboardStrokes.push(stroke);
        if (room.whiteboardStrokes.length > 2000) {
          room.whiteboardStrokes.shift();
        }
        scheduleSave(classId, room);
      }
      socket.to(`class:${classId}`).emit('wb_draw', stroke);
    });

    socket.on('wb_clear', ({ classId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (room) {
        room.whiteboardStrokes = [];
        room.boardTexts = [];
        scheduleSave(classId, room);
      }
      socket.to(`class:${classId}`).emit('wb_clear');
    });

    socket.on('wb_text_upsert', ({ classId, textItem } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (!textItem || !textItem.id || typeof textItem.text !== 'string') return;
      const cleanText = textItem.text.trim().slice(0, 500);
      if (!cleanText) return;
      const sanitized = {
        id: String(textItem.id).slice(0, 64),
        text: cleanText,
        xPct: Math.min(95, Math.max(5, Number(textItem.xPct) || 50)),
        yPct: Math.min(92, Math.max(8, Number(textItem.yPct) || 40)),
        color: typeof textItem.color === 'string' ? textItem.color.slice(0, 20) : '#2563eb',
        size: Math.min(48, Math.max(14, Number(textItem.size) || 20)),
      };
      if (!Array.isArray(room.boardTexts)) room.boardTexts = [];
      const idx = room.boardTexts.findIndex((t) => t.id === sanitized.id);
      if (idx >= 0) room.boardTexts[idx] = sanitized;
      else if (room.boardTexts.length < 60) room.boardTexts.push(sanitized);
      socket.to(`class:${classId}`).emit('wb_text_upsert', sanitized);
    });

    socket.on('wb_text_delete', ({ classId, textId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (!textId) return;
      if (Array.isArray(room.boardTexts)) {
        room.boardTexts = room.boardTexts.filter((t) => String(t.id) !== String(textId));
      }
      socket.to(`class:${classId}`).emit('wb_text_delete', { textId: String(textId) });
    });

    socket.on('wb_undo', ({ classId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (room && room.whiteboardStrokes.length > 0) {
        room.whiteboardStrokes.pop();
        scheduleSave(classId, room);
        io.to(`class:${classId}`).emit('wb_sync_all', {
          strokes: room.whiteboardStrokes,
        });
      }
    });

    socket.on('wb_change_bg', ({ classId, boardType } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (room) {
        room.boardType = boardType;
        scheduleSave(classId, room);
      }
      socket.to(`class:${classId}`).emit('wb_change_bg', { boardType });
    });

    socket.on('wb_sync_all', ({ classId, strokes, boardType, docState, boardPages, currentPage } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (room) {
        if (strokes !== undefined) room.whiteboardStrokes = strokes;
        if (boardType) room.boardType = boardType;
        if (docState !== undefined) room.docState = docState;
        if (boardPages !== undefined) room.boardPages = boardPages;
        if (currentPage !== undefined) room.currentPage = currentPage;
        scheduleSave(classId, room);
      }
      socket.to(`class:${classId}`).emit('wb_sync_all', {
        strokes: room?.whiteboardStrokes,
        boardType: room?.boardType,
        docState: room?.docState,
        boardPages: room?.boardPages,
        currentPage: room?.currentPage,
      });
    });

    socket.on('wb_doc_change', ({ classId, docState } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (room) {
        room.docState = docState;
        scheduleSave(classId, room);
      }
      socket.to(`class:${classId}`).emit('wb_doc_change', docState);
    });

    socket.on('wb_page_change', ({ classId, pageNum, boardPages } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!canUserDraw(room)) return;
      if (room) {
        room.currentPage = pageNum;
        if (boardPages) room.boardPages = boardPages;
        scheduleSave(classId, room);
      }
      socket.to(`class:${classId}`).emit('wb_page_change', { pageNum, boardPages });
    });

    socket.on('grant_whiteboard_access', ({ classId, targetSocketId, targetUserId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;
      const requester = room.participants.get(socket.id);

      let target = null;
      if (targetSocketId && room.participants.has(targetSocketId)) {
        target = room.participants.get(targetSocketId);
      } else if (targetUserId) {
        for (const p of room.participants.values()) {
          if (p.userId === targetUserId) {
            target = p;
            break;
          }
        }
      }

      if (target) {
        target.canDraw = true;
        io.to(`class:${classId}`).emit('whiteboard_access_changed', {
          socketId: target.socketId,
          userId: target.userId,
          name: target.name,
          canDraw: true,
          grantedBy: requester?.name || 'دبیر',
        });
      }
    });

    socket.on('revoke_whiteboard_access', ({ classId, targetSocketId, targetUserId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;
      const requester = room.participants.get(socket.id);

      let target = null;
      if (targetSocketId && room.participants.has(targetSocketId)) {
        target = room.participants.get(targetSocketId);
      } else if (targetUserId) {
        for (const p of room.participants.values()) {
          if (p.userId === targetUserId) {
            target = p;
            break;
          }
        }
      }

      if (target) {
        target.canDraw = false;
        io.to(`class:${classId}`).emit('whiteboard_access_changed', {
          socketId: target.socketId,
          userId: target.userId,
          name: target.name,
          canDraw: false,
          revokedBy: requester?.name || 'دبیر',
        });
      }
    });

    socket.on('set_all_whiteboard_access', ({ classId, canDraw } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;
      const requester = room.participants.get(socket.id);

      for (const p of room.participants.values()) {
        if (p.role !== 'teacher' && p.role !== 'admin' && p.role !== 'manager') {
          p.canDraw = !!canDraw;
        }
      }

      io.to(`class:${classId}`).emit('all_whiteboard_access_changed', {
        canDraw: !!canDraw,
        setBy: requester?.name || 'دبیر',
      });
    });

    socket.on('request_whiteboard_access', ({ classId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room.participants.get(socket.id);
      if (participant) {
        io.to(`class:${classId}`).emit('whiteboard_access_requested', {
          socketId: socket.id,
          userId: participant.userId,
          name: participant.name,
          requestedAt: new Date().toISOString(),
        });
      }
    });

    socket.on('set_student_permission', ({ classId, targetSocketId, targetUserId, permissionType, allowed } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;
      const requester = room.participants.get(socket.id);

      let target = null;
      if (targetSocketId && room.participants.has(targetSocketId)) {
        target = room.participants.get(targetSocketId);
      } else if (targetUserId) {
        for (const p of room.participants.values()) {
          if (p.userId === targetUserId) {
            target = p;
            break;
          }
        }
      }

      if (target) {
        if (permissionType === 'whiteboard') target.canDraw = !!allowed;
        if (permissionType === 'mic') target.canMic = !!allowed;
        if (permissionType === 'camera') target.canCamera = !!allowed;
        if (permissionType === 'screen') target.canScreenShare = !!allowed;

        if (allowed && target.handRaised) {
          target.handRaised = false;
          io.to(`class:${classId}`).emit('hand_status_changed', {
            socketId: target.socketId,
            userId: target.userId,
            name: target.name,
            handRaised: false,
          });
        }

        io.to(`class:${classId}`).emit('student_permission_changed', {
          socketId: target.socketId,
          userId: target.userId,
          name: target.name,
          permissionType,
          allowed: !!allowed,
          grantedBy: requester?.name || 'دبیر',
        });
      }
    });

    socket.on('toggle_camera', ({ classId, cameraOn } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room?.participants.get(socket.id);
      if (participant) {
        if (!isRoomTeacher(room) && !participant.canCamera && cameraOn) return;
        participant.cameraOn = !!cameraOn;
        io.to(`class:${classId}`).emit('participant_camera_changed', {
          socketId: socket.id,
          userId: participant.userId,
          name: participant.name,
          cameraOn: !!cameraOn,
        });
      }
    });

    socket.on('toggle_mic', ({ classId, micOn } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room?.participants.get(socket.id);
      if (participant) {
        if (!isRoomTeacher(room) && !participant.canMic) return;

        participant.micOn = !!micOn;
        io.to(`class:${classId}`).emit('participant_mic_changed', {
          socketId: socket.id,
          userId: participant.userId,
          name: participant.name,
          micOn: !!micOn,
        });
      }
    });

    socket.on('start_screen_share', ({ classId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room?.participants.get(socket.id);
      if (participant) {
        if (!isRoomTeacher(room) && !participant.canScreenShare) return;

        room.screenSharingUser = {
          socketId: socket.id,
          userId: participant.userId,
          name: participant.name,
        };

        io.to(`class:${classId}`).emit('screen_share_started', {
          user: room.screenSharingUser,
        });
      }
    });

    socket.on('stop_screen_share', ({ classId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (room && room.screenSharingUser?.socketId === socket.id) {
        room.screenSharingUser = null;
        io.to(`class:${classId}`).emit('screen_share_stopped', {
          socketId: socket.id,
        });
      }
    });

    socket.on('screen_frame', ({ classId, frame } = {}) => {
      if (!allowSocketEvent(30)) return;
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room?.participants.get(socket.id);
      if (!isRoomTeacher(room) && !participant?.canScreenShare) {
        socket.emit('error_message', { message: 'شما مجاز به اشتراک‌گذاری صفحه نیستید' });
        return;
      }
      if (typeof frame !== 'string' || frame.length > 1_000_000) return;
      socket.to(`class:${classId}`).emit('screen_frame', frame);
    });

    socket.on('audio_chunk', ({ classId, chunk, format, sampleRate } = {}) => {
      if (!allowSocketEvent(45)) return;
      if (!classId || String(classId) !== String(currentClassId)) return;
      if (typeof chunk !== 'string' || chunk.length === 0 || chunk.length > 200_000) return;
      const room = getOrCreateClassroom(classId);
      const participant = room?.participants.get(socket.id);
      if (!isRoomTeacher(room) && !participant?.canMic) return;

      socket.to(`class:${classId}`).emit('audio_chunk', {
        senderSocketId: socket.id,
        senderName: participant?.name || 'کاربر',
        chunk,
        format: format === 'pcm16' ? 'pcm16' : 'webm',
        sampleRate: Math.min(48000, Math.max(8000, Number(sampleRate) || 16000)),
      });
    });

    socket.on('send_chat_message', async ({ classId, text } = {}) => {
      if (!allowSocketEvent(10)) return;
      if (!classId || String(classId) !== String(currentClassId)) return;
      if (!text || typeof text !== 'string' || !text.trim()) return;
      if (!(await isSessionStillValid(socket))) return;

      const sanitizedText = text
        .replace(/<[^>]*>?/gm, '')
        .trim()
        .slice(0, 1000);
      if (!sanitizedText) return;

      const room = getOrCreateClassroom(classId);
      const msg = {
        id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        senderId: currentUser.id,
        senderName: currentUser.name,
        senderRole: currentUser.role,
        text: sanitizedText,
        createdAt: new Date().toISOString(),
      };

      room.chatMessages.push(msg);
      if (room.chatMessages.length > 100) {
        room.chatMessages.shift();
      }
      scheduleSave(classId, room);

      io.to(`class:${classId}`).emit('new_chat_message', msg);
    });

    socket.on('request_permission', ({ classId, permissionType = 'hand' } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room.participants.get(socket.id);
      if (participant) {
        participant.handRaised = true;
        const payload = {
          socketId: socket.id,
          userId: participant.userId,
          name: participant.name,
          permissionType,
          requestedAt: new Date().toISOString(),
        };
        io.to(`class:${classId}`).emit('student_permission_requested', payload);
        io.to(`class:${classId}`).emit('hand_status_changed', {
          socketId: socket.id,
          userId: participant.userId,
          name: participant.name,
          handRaised: true,
          permissionType,
        });
      }
    });

    socket.on('toggle_hand_raise', ({ classId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room.participants.get(socket.id);
      if (participant) {
        participant.handRaised = !participant.handRaised;
        io.to(`class:${classId}`).emit('hand_status_changed', {
          socketId: socket.id,
          userId: participant.userId,
          name: participant.name,
          handRaised: participant.handRaised,
          permissionType: 'hand',
        });
        if (participant.handRaised) {
          io.to(`class:${classId}`).emit('student_permission_requested', {
            socketId: socket.id,
            userId: participant.userId,
            name: participant.name,
            permissionType: 'hand',
            requestedAt: new Date().toISOString(),
          });
        }
      }
    });

    socket.on('lower_student_hand', ({ classId, targetSocketId, targetUserId } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;

      let participant = targetSocketId ? room.participants.get(targetSocketId) : null;
      if (!participant && targetUserId) {
        for (const p of room.participants.values()) {
          if (p.userId === targetUserId) {
            participant = p;
            break;
          }
        }
      }
      if (participant) {
        participant.handRaised = false;
        io.to(`class:${classId}`).emit('hand_status_changed', {
          socketId: participant.socketId,
          userId: participant.userId,
          name: participant.name,
          handRaised: false,
        });
      }
    });

    socket.on('set_all_student_permission', ({ classId, permissionType, allowed } = {}) => {
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      if (!isRoomTeacher(room)) return;
      const requester = room.participants.get(socket.id);

      for (const p of room.participants.values()) {
        if (p.role !== 'teacher' && p.role !== 'admin' && p.role !== 'manager') {
          if (permissionType === 'whiteboard') p.canDraw = !!allowed;
          if (permissionType === 'mic') p.canMic = !!allowed;
          if (permissionType === 'camera') p.canCamera = !!allowed;
          if (permissionType === 'screen') p.canScreenShare = !!allowed;
        }
      }

      io.to(`class:${classId}`).emit('all_student_permission_changed', {
        permissionType,
        allowed: !!allowed,
        setBy: requester?.name || 'دبیر',
      });
    });

    socket.on('webrtc_signal', ({ targetSocketId, signal } = {}) => {
      if (!allowSocketEvent(150)) return;
      if (!currentClassId || !activeClassrooms.has(currentClassId)) return;
      const room = activeClassrooms.get(currentClassId);
      const senderParticipant = room.participants.get(socket.id);
      if (!senderParticipant) return;

      const verifiedSenderData = {
        userId: senderParticipant.userId,
        name: senderParticipant.name,
        role: senderParticipant.role,
      };

      if (targetSocketId) {
        // Only relay WebRTC signals to sockets in the exact same classroom (SEC-SOCKET-002)
        if (!room.participants.has(targetSocketId)) {
          socket.emit('error_message', { message: 'مقصد سیگنال در این کلاس حضور ندارد' });
          return;
        }
        io.to(targetSocketId).emit('webrtc_signal', {
          senderSocketId: socket.id,
          signal,
          senderData: verifiedSenderData,
        });
      } else {
        socket.to(`class:${currentClassId}`).emit('webrtc_signal', {
          senderSocketId: socket.id,
          signal,
          senderData: verifiedSenderData,
        });
      }
    });

    socket.on('live_video_frame', ({ classId, frame } = {}) => {
      if (!allowSocketEvent(30)) return;
      if (!classId || String(classId) !== String(currentClassId)) return;
      const room = getOrCreateClassroom(classId);
      const participant = room.participants.get(socket.id);
      if (!isRoomTeacher(room) && !participant?.canCamera) {
        socket.emit('error_message', { message: 'شما مجاز به ارسال تصویر دوربین نیستید' });
        return;
      }
      if (typeof frame !== 'string' || frame.length > 1_000_000) return;
      socket.to(`class:${classId}`).emit('live_video_frame', {
        frame,
        senderSocketId: socket.id,
        senderUserId: participant?.userId || currentUser.id,
        senderName: participant?.name || currentUser.name,
        senderRole: participant?.role || currentUser.role,
      });
    });

    socket.on('disconnect', () => {
      const currCount = onlineUserSockets.get(userIdStr) || 0;
      if (currCount <= 1) {
        onlineUserSockets.delete(userIdStr);
        const lastSeenAt = new Date().toISOString();
        db('users')
          .where({ id: authUser.id })
          .update({ last_seen_at: lastSeenAt })
          .catch(() => {});
        if (authUser.school_id) {
          io.to(`school:${authUser.school_id}`).emit('presence:update', {
            user_id: authUser.id,
            online: false,
            last_seen_at: lastSeenAt,
          });
        }
      } else {
        onlineUserSockets.set(userIdStr, currCount - 1);
      }

      if (currentClassId && activeClassrooms.has(currentClassId)) {
        const room = activeClassrooms.get(currentClassId);
        const leavingParticipant = room.participants.get(socket.id);
        room.participants.delete(socket.id);

        if (room.screenSharingUser?.socketId === socket.id) {
          room.screenSharingUser = null;
          io.to(`class:${currentClassId}`).emit('screen_share_stopped', { socketId: socket.id });
        }

        if (socket.id === room.teacherSocketId) {
          room.teacherSocketId = null;
          const remainingTeacher = Array.from(room.participants.values()).find(
            (p) => p.role === 'teacher' || p.role === 'admin' || p.role === 'manager'
          );
          if (remainingTeacher) {
            room.teacherSocketId = remainingTeacher.socketId;
          } else if (room.isLive && room.participants.size === 0) {
            room.isLive = false;
            room.startedAt = null;
          }
        }

        io.to(`class:${currentClassId}`).emit('participant_left', {
          socketId: socket.id,
          userId: leavingParticipant?.userId,
          name: leavingParticipant?.name,
          participantsCount: room.participants.size,
        });

        if (room.participants.size === 0 && !room.isLive) {
          activeClassrooms.delete(currentClassId);
        }
      }
    });
  });

  return { io, activeClassrooms };
}

module.exports = { initSocket, activeClassrooms, isUserOnline };
