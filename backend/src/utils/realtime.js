/**
 * Global Socket.IO realtime publisher registry.
 * Allows any backend service or route handler to push live sync events safely
 * without circular imports and with graceful no-ops when `io` is not initialized (e.g., unit tests).
 */

let _io = null;
let _refreshSocketRoomsFn = null;

const ADMIN_ROLE_LIST = ['admin', 'manager', 'school_admin', 'principal', 'headmaster', 'super_admin', 'superadmin', 'owner'];

function setIO(io, refreshSocketRoomsFn = null) {
  _io = io || null;
  _refreshSocketRoomsFn = typeof refreshSocketRoomsFn === 'function' ? refreshSocketRoomsFn : null;
}

function getIO() {
  return _io;
}

function emitToUser(userId, event, payload = {}) {
  if (!_io || !userId || !event) return;
  try {
    _io.to(`user:${userId}`).emit(event, payload);
  } catch (_e) {}
}

function emitToUsers(userIds, event, payload = {}) {
  if (!_io || !event || !userIds) return;
  const uniqueIds = Array.from(
    new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String))
  );
  if (uniqueIds.length === 0) return;
  try {
    let target = _io;
    for (const uid of uniqueIds) {
      target = target.to(`user:${uid}`);
    }
    target.emit(event, payload);
  } catch (_e) {}
}

function emitToClassFeed(classId, event, payload = {}) {
  if (!_io || !classId || !event) return;
  try {
    _io.to(`class_feed:${classId}`).emit(event, payload);
  } catch (_e) {}
}

function emitToSchool(schoolId, event, payload = {}) {
  if (!_io || !schoolId || !event) return;
  try {
    _io.to(`school:${schoolId}`).emit(event, payload);
  } catch (_e) {}
}

function emitToSchoolRole(schoolId, roles, event, payload = {}) {
  if (!_io || !schoolId || !event) return;
  const list = Array.from(
    new Set((Array.isArray(roles) ? roles : [roles]).filter(Boolean).map((r) => String(r).toLowerCase()))
  );
  if (list.length === 0) return;
  try {
    let target = _io;
    for (const role of list) {
      target = target.to(`role:${schoolId}:${role}`);
    }
    target.emit(event, payload);
  } catch (_e) {}
}

function emitToSchoolAdmins(schoolId, event, payload = {}) {
  emitToSchoolRole(schoolId, ADMIN_ROLE_LIST, event, payload);
}

/**
 * Emits `notification:new` for one or more persisted notification rows.
 */
function emitNotifications(rows) {
  if (!_io || !rows) return;
  const list = Array.isArray(rows) ? rows : [rows];
  for (const row of list) {
    if (!row || !row.user_id) continue;
    let parsedData = row.data;
    if (typeof parsedData === 'string') {
      try { parsedData = JSON.parse(parsedData); } catch (_e) {}
    }
    emitToUser(row.user_id, 'notification:new', {
      ...row,
      data: parsedData,
      timestamp: row.created_at || new Date().toISOString(),
    });
  }
}

/**
 * Re-syncs passive `class_feed:*` rooms for any currently connected sockets of the given users
 * (called after class create/delete, join, or roster add/remove).
 */
async function refreshUserRooms(userIds) {
  if (!_io || !_refreshSocketRoomsFn || !userIds) return;
  const uniqueIds = Array.from(
    new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String))
  );
  if (uniqueIds.length === 0) return;
  try {
    const sockets = await _io.fetchSockets();
    const targetSet = new Set(uniqueIds);
    for (const s of sockets) {
      const uid = s?.data?.authUser?.id;
      if (uid && targetSet.has(String(uid))) {
        await _refreshSocketRoomsFn(s, s.data.authUser);
      }
    }
  } catch (_e) {}
}

module.exports = {
  ADMIN_ROLE_LIST,
  setIO,
  getIO,
  emitToUser,
  emitToUsers,
  emitToClassFeed,
  emitToSchool,
  emitToSchoolRole,
  emitToSchoolAdmins,
  emitNotifications,
  refreshUserRooms,
};
