'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import toast from 'react-hot-toast';
import api from '../../lib/api';
import { getSocket } from '../../lib/socket';
import useCallStore from '../../stores/callStore';
import CallModal from './CallModal';
import styles from './CallModal.module.css';
import { HiOutlinePhone, HiOutlinePhoneXMark, HiOutlineVideoCamera } from 'react-icons/hi2';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

const ROLE_LABELS = {
  admin: 'مدیر کل',
  manager: 'مدیر مدرسه',
  teacher: 'دبیر / استاد',
  student: 'دانش‌آموز',
  parent: 'ولی دانش‌آموز',
  counselor: 'مشاور تحصیلی',
  financial_officer: 'مسئول مالی',
  accountant: 'حسابدار',
};

const END_REASON_MESSAGES = {
  rejected: 'تماس توسط مخاطب رد شد.',
  cancelled: 'تماس لغو شد.',
  missed: 'تماس بی‌پاسخ ماند.',
  unavailable: 'مخاطب در حال حاضر آفلاین است.',
  disconnected: 'ارتباط مخاطب قطع شد.',
  ended: 'تماس پایان یافت.',
};

export default function GlobalCallManager() {
  const {
    status,
    callId,
    callType,
    isCaller,
    peer,
    incomingCall,
    endMessage,
    pendingStartRequest,
    clearStartRequest,
    setIncomingCall,
    setActiveCall,
    resetCall,
  } = useCallStore();

  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [connectionState, setConnectionState] = useState('new');
  const [callDuration, setCallDuration] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [mediaWarning, setMediaWarning] = useState('');

  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const screenTrackRef = useRef(null);
  const callIdRef = useRef(null);
  const statusRef = useRef('idle');
  const callTypeRef = useRef('video');
  const isCallerRef = useRef(false);
  const acceptedByThisTabRef = useRef(false);
  const pendingSignalsRef = useRef([]);
  const pendingIceRef = useRef([]);
  const iceServersRef = useRef(DEFAULT_ICE_SERVERS);
  const endResetTimerRef = useRef(null);
  const durationTimerRef = useRef(null);
  const ringtoneTimerRef = useRef(null);
  const audioCtxRef = useRef(null);
  const meterTimerRef = useRef(null);
  const meterSourceRef = useRef(null);
  const meterCtxRef = useRef(null);

  useEffect(() => {
    callIdRef.current = callId;
    statusRef.current = status;
    callTypeRef.current = callType;
    isCallerRef.current = isCaller;
  }, [callId, status, callType, isCaller]);

  const stopRingtone = useCallback(() => {
    if (ringtoneTimerRef.current) {
      clearInterval(ringtoneTimerRef.current);
      ringtoneTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
  }, []);

  const startRingtone = useCallback(
    (mode = 'incoming') => {
      stopRingtone();
      if (typeof window === 'undefined') return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      const playTone = () => {
        try {
          if (!audioCtxRef.current) {
            audioCtxRef.current = new AudioCtx();
          }
          const ctx = audioCtxRef.current;
          if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = mode === 'incoming' ? 'sine' : 'triangle';
          osc.frequency.value = mode === 'incoming' ? 660 : 440;
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(mode === 'incoming' ? 0.06 : 0.025, ctx.currentTime + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (mode === 'incoming' ? 0.55 : 0.4));
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.6);
        } catch {}
      };

      playTone();
      ringtoneTimerRef.current = setInterval(playTone, mode === 'incoming' ? 1800 : 2800);
    },
    [stopRingtone]
  );

  const stopAudioMeter = useCallback(() => {
    if (meterTimerRef.current) {
      clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (meterSourceRef.current) {
      try {
        meterSourceRef.current.disconnect();
      } catch {}
      meterSourceRef.current = null;
    }
    if (meterCtxRef.current) {
      try {
        meterCtxRef.current.close();
      } catch {}
      meterCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const startAudioMeter = useCallback(
    (stream) => {
      stopAudioMeter();
      if (!stream || typeof window === 'undefined') return;
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) return;

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);

        meterCtxRef.current = ctx;
        meterSourceRef.current = source;

        const data = new Uint8Array(analyser.frequencyBinCount);
        meterTimerRef.current = setInterval(() => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) {
            sum += data[i];
          }
          const avg = sum / data.length / 255;
          setAudioLevel(Math.min(1, avg * 2.2));
        }, 90);
      } catch {}
    },
    [stopAudioMeter]
  );

  const stopDurationTimer = useCallback(() => {
    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
  }, []);

  const startDurationTimer = useCallback(() => {
    stopDurationTimer();
    setCallDuration(0);
    durationTimerRef.current = setInterval(() => {
      setCallDuration((prev) => prev + 1);
    }, 1000);
  }, [stopDurationTimer]);

  const fetchIceServers = useCallback(async () => {
    try {
      const res = await api.get('/messages/calls/ice-servers');
      const list = res?.data?.data?.iceServers;
      if (Array.isArray(list) && list.length > 0) {
        iceServersRef.current = list;
      }
    } catch {}
    return iceServersRef.current;
  }, []);

  const cleanupMediaAndPc = useCallback(() => {
    stopRingtone();
    stopDurationTimer();
    stopAudioMeter();

    if (screenTrackRef.current) {
      try {
        screenTrackRef.current.stop();
      } catch {}
      screenTrackRef.current = null;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      localStreamRef.current = null;
    }

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }

    remoteStreamRef.current = null;
    pendingSignalsRef.current = [];
    pendingIceRef.current = [];
    acceptedByThisTabRef.current = false;

    setLocalStream(null);
    setRemoteStream(null);
    setHasRemoteVideo(false);
    setIsMuted(false);
    setIsVideoOff(false);
    setIsScreenSharing(false);
    setConnectionState('new');
    setMediaWarning('');
  }, [stopAudioMeter, stopDurationTimer, stopRingtone]);

  const finishCallUi = useCallback(
    (message = 'تماس پایان یافت.', delayMs = 2000) => {
      if (endResetTimerRef.current) {
        clearTimeout(endResetTimerRef.current);
      }
      cleanupMediaAndPc();
      statusRef.current = 'ended';
      setActiveCall({
        status: 'ended',
        incomingCall: null,
        endMessage: message,
      });
      endResetTimerRef.current = setTimeout(() => {
        resetCall();
        setCallDuration(0);
      }, delayMs);
    },
    [cleanupMediaAndPc, resetCall, setActiveCall]
  );

  const acquireLocalMedia = useCallback(async (type = 'video') => {
    setMediaWarning('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMediaWarning('مرورگر شما از دسترسی میکروفون/دوربین پشتیبانی نمی‌کند؛ حالت شنونده فعال شد.');
      setIsMuted(true);
      setIsVideoOff(true);
      return null;
    }

    const wantVideo = type === 'video';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: wantVideo ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      setIsMuted(false);
      setIsVideoOff(!wantVideo);
      return stream;
    } catch {
      if (wantVideo) {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          });
          localStreamRef.current = audioOnly;
          setLocalStream(audioOnly);
          setIsMuted(false);
          setIsVideoOff(true);
          setMediaWarning('دوربین در دسترس نیست؛ تماس به‌صورت صوتی ادامه می‌یابد.');
          toast('دوربین در دسترس نیست؛ تماس به‌صورت صوتی ادامه می‌یابد.');
          return audioOnly;
        } catch {}
      }
      setMediaWarning('دسترسی میکروفون/دوربین مسدود یا ناموجود است؛ در حالت شنونده هستید.');
      toast('دسترسی میکروفون در دسترس نیست — در حالت شنونده هستید.');
      setIsMuted(true);
      setIsVideoOff(true);
      return null;
    }
  }, []);

  const flushPendingIce = useCallback(async (pc) => {
    if (!pc || !pc.remoteDescription) return;
    const queued = pendingIceRef.current.splice(0);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {}
    }
  }, []);

  const createPeerConnection = useCallback(
    async (activeCallId) => {
      if (pcRef.current) return pcRef.current;
      const iceServers = await fetchIceServers();
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;

      const stream = localStreamRef.current;
      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });
      }

      const incomingStream = new MediaStream();
      remoteStreamRef.current = incomingStream;

      pc.ontrack = (event) => {
        const track = event.track;
        if (event.streams && event.streams[0]) {
          remoteStreamRef.current = event.streams[0];
          setRemoteStream(event.streams[0]);
        } else {
          incomingStream.addTrack(track);
          setRemoteStream(new MediaStream(incomingStream.getTracks()));
        }

        if (track.kind === 'video') {
          setHasRemoteVideo(true);
          track.onended = () => setHasRemoteVideo(false);
        }
        if (track.kind === 'audio' && remoteStreamRef.current) {
          startAudioMeter(remoteStreamRef.current);
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && activeCallId) {
          getSocket().emit('call:signal', {
            callId: activeCallId,
            signal: { type: 'ice-candidate', candidate: event.candidate },
          });
        }
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        setConnectionState(state);
        if (state === 'connected') {
          stopRingtone();
          setActiveCall({ status: 'connected' });
          if (!durationTimerRef.current) {
            startDurationTimer();
          }
          if (remoteStreamRef.current?.getAudioTracks?.().length > 0) {
            startAudioMeter(remoteStreamRef.current);
          } else if (localStreamRef.current?.getAudioTracks?.().length > 0) {
            startAudioMeter(localStreamRef.current);
          }
        } else if (state === 'failed') {
          toast.error('اتصال مستقیم WebRTC برقرار نشد (احتمال نیاز به سرور TURN).');
        }
      };

      return pc;
    },
    [fetchIceServers, setActiveCall, startAudioMeter, startDurationTimer, stopRingtone]
  );

  const handleSignal = useCallback(
    async ({ callId: signalCallId, signal }) => {
      if (!signal || !signalCallId || String(signalCallId) !== String(callIdRef.current)) return;

      let pc = pcRef.current;
      if (!pc) {
        if (signal.type === 'offer') {
          pc = await createPeerConnection(signalCallId);
        } else {
          pendingSignalsRef.current.push({ callId: signalCallId, signal });
          return;
        }
      }

      try {
        if (signal.type === 'offer' && signal.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await flushPendingIce(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          getSocket().emit('call:signal', {
            callId: signalCallId,
            signal: { type: 'answer', sdp: pc.localDescription },
          });
        } else if (signal.type === 'answer' && signal.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await flushPendingIce(pc);
        } else if (signal.type === 'ice-candidate' && signal.candidate) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } else {
            pendingIceRef.current.push(signal.candidate);
          }
        }
      } catch {}
    },
    [createPeerConnection, flushPendingIce]
  );

  const startOutgoingCall = useCallback(
    async (targetPeer, type = 'video') => {
      if (!targetPeer?.id) return;
      if (statusRef.current !== 'idle' && statusRef.current !== 'ended') {
        toast('شما هم‌اکنون در یک تماس فعال هستید.');
        return;
      }
      if (endResetTimerRef.current) {
        clearTimeout(endResetTimerRef.current);
        endResetTimerRef.current = null;
      }

      const normType = type === 'audio' ? 'audio' : 'video';
      const socket = getSocket();
      if (!socket.connected) {
        toast.error('اتصال زنده به سرور برقرار نیست؛ لحظه‌ای بعد تلاش کنید.');
        return;
      }

      statusRef.current = 'ringing';
      callIdRef.current = null;
      callTypeRef.current = normType;
      isCallerRef.current = true;
      setActiveCall({
        status: 'ringing',
        callId: null,
        callType: normType,
        isCaller: true,
        peer: targetPeer,
        incomingCall: null,
        endMessage: '',
      });
      setCallDuration(0);
      setConnectionState('new');

      const stream = await acquireLocalMedia(normType);
      if (stream) {
        startAudioMeter(stream);
      }

      socket.emit('call:initiate', {
        receiverId: targetPeer.id,
        callType: normType,
      });
      startRingtone('outgoing');
    },
    [acquireLocalMedia, setActiveCall, startAudioMeter, startRingtone]
  );

  // Triggered by messages/page.js or any other dashboard screen via Zustand store
  useEffect(() => {
    if (!pendingStartRequest) return;
    const { peer: targetPeer, callType: requestedType } = pendingStartRequest;
    clearStartRequest();
    startOutgoingCall(targetPeer, requestedType);
  }, [pendingStartRequest, clearStartRequest, startOutgoingCall]);

  // Global Socket.IO signaling listeners (mounted across all dashboard pages)
  useEffect(() => {
    const socket = getSocket();

    const onRinging = ({ callId: cid, callType: cType, peer: remotePeer }) => {
      statusRef.current = 'ringing';
      callIdRef.current = cid;
      callTypeRef.current = cType || callTypeRef.current;
      isCallerRef.current = true;
      setActiveCall({
        status: 'ringing',
        callId: cid,
        callType: cType || callTypeRef.current,
        isCaller: true,
        peer: remotePeer || useCallStore.getState().peer,
      });
    };

    const onIncoming = (payload) => {
      if (!payload?.callId) return;
      if (statusRef.current !== 'idle' && statusRef.current !== 'ended') {
        socket.emit('call:reject', { callId: payload.callId });
        return;
      }
      if (endResetTimerRef.current) {
        clearTimeout(endResetTimerRef.current);
        endResetTimerRef.current = null;
      }
      acceptedByThisTabRef.current = false;
      statusRef.current = 'incoming';
      callIdRef.current = payload.callId;
      callTypeRef.current = payload.callType === 'audio' ? 'audio' : 'video';
      isCallerRef.current = false;
      setIncomingCall(payload);
      setActiveCall({
        status: 'incoming',
        callId: payload.callId,
        callType: payload.callType === 'audio' ? 'audio' : 'video',
        isCaller: false,
        peer: payload.caller,
        endMessage: '',
      });
      startRingtone('incoming');
    };

    const onAccepted = async ({ callId: cid, callType: cType }) => {
      if (!cid || String(cid) !== String(callIdRef.current)) return;

      // Another browser tab accepted this incoming call — close incoming popup here
      if (!isCallerRef.current && !acceptedByThisTabRef.current) {
        stopRingtone();
        resetCall();
        return;
      }

      stopRingtone();
      statusRef.current = 'connecting';
      setActiveCall({
        status: 'connecting',
        callType: cType || callTypeRef.current,
        incomingCall: null,
      });

      if (isCallerRef.current) {
        try {
          const pc = await createPeerConnection(cid);
          const offer = await pc.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: (cType || callTypeRef.current) === 'video',
          });
          await pc.setLocalDescription(offer);
          socket.emit('call:signal', {
            callId: cid,
            signal: { type: 'offer', sdp: pc.localDescription },
          });
        } catch {
          toast.error('خطا در ایجاد ارتباط WebRTC.');
        }
      }
    };

    const onEnded = ({ callId: cid, reason }) => {
      if (cid && callIdRef.current && String(cid) !== String(callIdRef.current)) return;
      const msg = END_REASON_MESSAGES[reason] || 'تماس پایان یافت.';
      if (reason === 'rejected' || reason === 'missed' || reason === 'unavailable') {
        toast(msg, { icon: '📞' });
      }
      finishCallUi(msg, reason === 'ended' ? 1400 : 2200);
    };

    const onBusy = ({ message }) => {
      toast.error(message || 'مخاطب هم‌اکنون در تماس دیگری است.');
      finishCallUi(message || 'مخاطب مشغول است.', 2000);
    };

    const onUnavailable = ({ message }) => {
      toast(message || 'مخاطب در حال حاضر آفلاین است.', { icon: '📵' });
      finishCallUi(message || 'مخاطب آفلاین است.', 2200);
    };

    const onError = ({ message }) => {
      if (message) toast.error(message);
      if (statusRef.current !== 'idle') {
        finishCallUi(message || 'خطا در برقراری تماس.', 2200);
      }
    };

    socket.on('call:ringing', onRinging);
    socket.on('call:incoming', onIncoming);
    socket.on('call:accepted', onAccepted);
    socket.on('call:ended', onEnded);
    socket.on('call:busy', onBusy);
    socket.on('call:unavailable', onUnavailable);
    socket.on('call:signal', handleSignal);
    socket.on('call:error', onError);

    return () => {
      socket.off('call:ringing', onRinging);
      socket.off('call:incoming', onIncoming);
      socket.off('call:accepted', onAccepted);
      socket.off('call:ended', onEnded);
      socket.off('call:busy', onBusy);
      socket.off('call:unavailable', onUnavailable);
      socket.off('call:signal', handleSignal);
      socket.off('call:error', onError);
    };
  }, [createPeerConnection, finishCallUi, handleSignal, resetCall, setActiveCall, setIncomingCall, startRingtone, stopRingtone]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (endResetTimerRef.current) clearTimeout(endResetTimerRef.current);
      cleanupMediaAndPc();
    };
  }, [cleanupMediaAndPc]);

  const handleAcceptIncoming = async () => {
    if (!incomingCall?.callId) return;
    stopRingtone();
    acceptedByThisTabRef.current = true;
    const activeCallId = incomingCall.callId;
    const type = incomingCall.callType === 'audio' ? 'audio' : 'video';

    statusRef.current = 'connecting';
    callIdRef.current = activeCallId;
    callTypeRef.current = type;
    isCallerRef.current = false;
    setActiveCall({
      status: 'connecting',
      callId: activeCallId,
      callType: type,
      isCaller: false,
      peer: incomingCall.caller,
      incomingCall: null,
    });
    setCallDuration(0);

    const stream = await acquireLocalMedia(type);
    if (stream) {
      startAudioMeter(stream);
    }
    const pc = await createPeerConnection(activeCallId);

    // Process any signals that arrived early
    const queuedSignals = pendingSignalsRef.current.splice(0);
    for (const item of queuedSignals) {
      await handleSignal(item);
    }

    getSocket().emit('call:accept', { callId: activeCallId });

    // Start duration timer once signaling starts; connectionState='connected' also ensures it runs
    if (pc.connectionState === 'connected' && !durationTimerRef.current) {
      startDurationTimer();
    }
  };

  const handleRejectIncoming = () => {
    if (incomingCall?.callId) {
      getSocket().emit('call:reject', { callId: incomingCall.callId });
    }
    cleanupMediaAndPc();
    resetCall();
  };

  const handleEndCall = () => {
    const cid = callIdRef.current;
    if (cid) {
      getSocket().emit('call:end', { callId: cid });
    }
    finishCallUi('تماس پایان یافت.', 900);
  };

  const handleToggleMute = () => {
    const stream = localStreamRef.current;
    if (!stream || stream.getAudioTracks().length === 0) {
      toast('میکروفونی فعال نیست.');
      return;
    }
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  };

  const handleToggleVideo = () => {
    const stream = localStreamRef.current;
    if (!stream || stream.getVideoTracks().length === 0) {
      toast('دوربینی برای این تماس فعال نیست.');
      return;
    }
    const nextOff = !isVideoOff;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = !nextOff;
    });
    setIsVideoOff(nextOff);
  };

  const restoreCameraAfterScreenShare = useCallback(async () => {
    const screenTrack = screenTrackRef.current;
    if (screenTrack) {
      try {
        screenTrack.stop();
      } catch {}
      screenTrackRef.current = null;
    }
    setIsScreenSharing(false);

    const pc = pcRef.current;
    const cameraTrack = localStreamRef.current?.getVideoTracks?.()[0] || null;
    if (pc) {
      const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(cameraTrack).catch(() => {});
      }
    }
    if (localStreamRef.current) {
      setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
    }
  }, []);

  const handleToggleScreenShare = async () => {
    const pc = pcRef.current;
    if (!pc || statusRef.current === 'ringing' || statusRef.current === 'idle') {
      toast('اشتراک‌گذاری صفحه پس از برقراری تماس فعال می‌شود.');
      return;
    }

    if (isScreenSharing) {
      await restoreCameraAfterScreenShare();
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      toast.error('مرورگر شما از اشتراک‌گذاری صفحه پشتیبانی نمی‌کند.');
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenTrackRef.current = screenTrack;
      screenTrack.onended = () => {
        restoreCameraAfterScreenShare();
      };

      const existingVideoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (existingVideoSender) {
        await existingVideoSender.replaceTrack(screenTrack);
      } else {
        pc.addTrack(screenTrack, displayStream);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        getSocket().emit('call:signal', {
          callId: callIdRef.current,
          signal: { type: 'offer', sdp: pc.localDescription },
        });
      }

      setIsScreenSharing(true);
      toast.success('صفحه نمایش شما با موفقیت به اشتراک گذاشته شد.');
    } catch {
      toast('اشتراک‌گذاری صفحه لغو شد.');
    }
  };

  if (status === 'idle') return null;

  if (status === 'incoming' && incomingCall) {
    const caller = incomingCall.caller || peer;
    const isVideo = incomingCall.callType === 'video';
    const callerName = caller?.display_name || caller?.username || 'کاربر';
    const roleLabel = ROLE_LABELS[caller?.role] || 'کاربر مدرسه';

    return (
      <div className={styles.incomingOverlay} role="dialog" aria-live="assertive" aria-label="تماس ورودی">
        <div className={styles.incomingCard}>
          <div className={styles.incomingHeader}>
            <span className={styles.incomingBadge}>
              {isVideo ? <HiOutlineVideoCamera /> : <HiOutlinePhone />}
              {isVideo ? 'تماس تصویری ورودی' : 'تماس صوتی ورودی'}
            </span>
          </div>
          <div className={styles.incomingBody}>
            <div className={styles.incomingAvatar}>{callerName.charAt(0)}</div>
            <div className={styles.incomingInfo}>
              <h4>{callerName}</h4>
              <p>{roleLabel}</p>
            </div>
          </div>
          <div className={styles.incomingActions}>
            <button type="button" className={`${styles.incomingBtn} ${styles.rejectBtn}`} onClick={handleRejectIncoming}>
              <HiOutlinePhoneXMark />
              <span>رد تماس</span>
            </button>
            <button type="button" className={`${styles.incomingBtn} ${styles.acceptBtn}`} onClick={handleAcceptIncoming}>
              {isVideo ? <HiOutlineVideoCamera /> : <HiOutlinePhone />}
              <span>پاسخ</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <CallModal
      isOpen={status !== 'idle'}
      status={status}
      callType={callType}
      peer={peer}
      localStream={localStream}
      remoteStream={remoteStream}
      hasRemoteVideo={hasRemoteVideo}
      isMuted={isMuted}
      isVideoOff={isVideoOff}
      isScreenSharing={isScreenSharing}
      connectionState={connectionState}
      callDuration={callDuration}
      audioLevel={audioLevel}
      endMessage={endMessage}
      mediaWarning={mediaWarning}
      onToggleMute={handleToggleMute}
      onToggleVideo={handleToggleVideo}
      onToggleScreenShare={handleToggleScreenShare}
      onEndCall={handleEndCall}
      onClose={() => {
        if (endResetTimerRef.current) clearTimeout(endResetTimerRef.current);
        cleanupMediaAndPc();
        resetCall();
        setCallDuration(0);
      }}
    />
  );
}
