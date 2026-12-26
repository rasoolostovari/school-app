import { create } from 'zustand';

export const useCallStore = create((set) => ({
  // Idle | Outgoing ('ringing') | Incoming ('incoming') | Connecting ('connecting') | Connected ('connected') | Ended ('ended')
  status: 'idle',
  callId: null,
  callType: 'video', // 'audio' | 'video'
  isCaller: false,
  peer: null, // { id, display_name, username, role, avatar_url }
  incomingCall: null, // { callId, callType, caller }
  endMessage: '',
  pendingStartRequest: null, // { peer, callType, ts }

  requestStartCall: (peer, callType = 'video') => {
    if (!peer?.id) return;
    set({
      pendingStartRequest: { peer, callType, ts: Date.now() },
      endMessage: '',
    });
  },

  clearStartRequest: () => set({ pendingStartRequest: null }),

  setIncomingCall: (payload) => set({ incomingCall: payload }),

  setActiveCall: (updates) => set((state) => ({ ...state, ...updates })),

  resetCall: () =>
    set({
      status: 'idle',
      callId: null,
      isCaller: false,
      peer: null,
      incomingCall: null,
      endMessage: '',
    }),
}));

export default useCallStore;
