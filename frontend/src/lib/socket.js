import { io } from 'socket.io-client';
import { getApiBaseUrl } from './api';

let socket = null;
let currentBackendUrl = null;

function resolveBackendSocketUrl() {
  if (typeof window !== 'undefined') {
    const apiBase = getApiBaseUrl();
    if (apiBase) {
      return apiBase.replace(/\/api\/v1\/?$/, '');
    }
  }
  return process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3000';
}

export function getSocket() {
  const backendUrl = resolveBackendSocketUrl();

  if (socket && currentBackendUrl !== backendUrl) {
    try {
      socket.disconnect();
    } catch {}
    socket = null;
  }

  if (!socket) {
    currentBackendUrl = backendUrl;
    socket = io(backendUrl, {
      transports: ['polling', 'websocket'],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1200,
      reconnectionDelayMax: 8000,
      timeout: 35000,
      autoConnect: true,
      withCredentials: true,
      auth: (cb) => {
        const token =
          typeof window !== 'undefined'
            ? localStorage.getItem('accessToken') || localStorage.getItem('access_token')
            : null;
        cb({ token });
      },
    });
  } else if (!socket.connected && typeof window !== 'undefined') {
    const token = localStorage.getItem('accessToken') || localStorage.getItem('access_token');
    if (token) {
      socket.connect();
    }
  }

  return socket;
}

export function disconnectSocket() {
  if (socket) {
    try {
      socket.disconnect();
    } catch {}
    socket = null;
    currentBackendUrl = null;
  }
}

export function reconnectSocket() {
  disconnectSocket();
  return getSocket();
}

export function dispatchSyncEvent(event, payload = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('educonnect:sync', { detail: { event, payload } }));
}
