'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { getSocket } from '@/lib/socket';
import EmojiPicker from '@/components/common/EmojiPicker';
import toast from 'react-hot-toast';
import {
  HiOutlineMicrophone,
  HiOutlineVideoCamera,
  HiOutlineVideoCameraSlash,
  HiOutlineComputerDesktop,
  HiOutlineHandRaised,
  HiOutlineChatBubbleLeftRight,
  HiOutlineUsers,
  HiOutlinePhoneXMark,
  HiOutlinePaperAirplane,
  HiOutlineStopCircle,
  HiOutlineArrowDownTray,
  HiOutlineCloudArrowUp,
} from 'react-icons/hi2';
import api, { UPLOAD_TIMEOUT_MS } from '@/lib/api';
import {
  triggerReliableDownload,
  downloadVideoAsMp4,
  pickPreferredVideoMimeType,
  getVideoExtensionFromMime,
} from '@/utils/mobileDownload';
import styles from '@/app/dashboard/school-meetings/schoolMeetings.module.css';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function formatDuration(seconds) {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function RemoteVideoTile({ participant, stream, connectionState, onAudioBlocked }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const hasVideo = Boolean(stream && stream.getVideoTracks().some((t) => t.readyState === 'live'));
  const hasAudio = Boolean(stream && stream.getAudioTracks().some((t) => t.readyState === 'live'));

  useEffect(() => {
    const vEl = videoRef.current;
    if (vEl && stream && hasVideo) {
      if (vEl.srcObject !== stream) vEl.srcObject = stream;
      vEl.play?.().catch(() => {});
    }
  }, [stream, hasVideo]);

  useEffect(() => {
    const aEl = audioRef.current;
    if (aEl && stream && hasAudio) {
      if (aEl.srcObject !== stream) aEl.srcObject = stream;
      aEl.play?.().catch((err) => {
        if (err?.name === 'NotAllowedError' && typeof onAudioBlocked === 'function') {
          onAudioBlocked();
        }
      });
    }
  }, [stream, hasAudio, onAudioBlocked]);

  return (
    <div className={styles.videoTile}>
      {hasVideo ? (
        <video ref={videoRef} autoPlay playsInline muted className={styles.tileVideo} />
      ) : (
        <div className={styles.tileAvatar}>
          <span>{(participant?.fullName || 'ک').slice(0, 1)}</span>
        </div>
      )}
      {hasAudio && <audio ref={audioRef} autoPlay playsInline data-remote-audio="true" />}
      <div className={styles.tileBadgeRow}>
        <span className={styles.tileName}>
          {participant?.fullName || 'شرکت‌کننده'}
          {participant?.isHost ? ' (مدیر)' : ' (معلم)'}
          {connectionState === 'failed' ? ' • قطع رسانه' : ''}
        </span>
        {participant?.handRaised && <span className={styles.handBadge}>✋</span>}
        {participant?.micOn === false && <span className={styles.mutedBadge}>🔇</span>}
      </div>
    </div>
  );
}

export default function LiveWebinarRoom({
  session,
  user,
  isPrincipal,
  onLeave,
  onRecordingSaved,
}) {
  const socketRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const peersRef = useRef(new Map()); // socketId -> RTCPeerConnection
  const pendingIceRef = useRef(new Map()); // socketId -> RTCIceCandidateInit[]
  const remoteStreamMapRef = useRef(new Map()); // socketId -> MediaStream
  const makingOfferRef = useRef(new Map()); // socketId -> boolean
  const ignoreOfferRef = useRef(new Map()); // socketId -> boolean
  const selfSocketIdRef = useRef('');
  const iceServersRef = useRef(DEFAULT_ICE_SERVERS);

  // Recording refs
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordStreamRef = useRef(null);

  const [selfSocketId, setSelfSocketId] = useState('');
  const [participants, setParticipants] = useState([]);
  const [remoteStreams, setRemoteStreams] = useState({}); // socketId -> MediaStream
  const [peerStates, setPeerStates] = useState({}); // socketId -> connectionState
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [sideTab, setSideTab] = useState('chat'); // 'chat' | 'participants'

  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const micOnRef = useRef(true);
  const camOnRef = useRef(true);
  useEffect(() => {
    micOnRef.current = micOn;
    camOnRef.current = camOn;
  }, [micOn, camOn]);
  const [screenSharing, setScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [socketStatus, setSocketStatus] = useState('connecting'); // 'connecting' | 'connected' | 'disconnected'

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const [recordedPreviewUrl, setRecordedPreviewUrl] = useState('');
  const [showSaveRecordingModal, setShowSaveRecordingModal] = useState(false);
  const [recordingTitle, setRecordingTitle] = useState(
    `${session?.title || 'وبینار زنده مدرسه'} - ${new Date().toLocaleDateString('fa-IR')}`
  );
  const [savingRecording, setSavingRecording] = useState(false);
  const [pendingCloseAfterSave, setPendingCloseAfterSave] = useState(false);

  // Session elapsed timer
  useEffect(() => {
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  // Recording timer
  useEffect(() => {
    if (!isRecording) return undefined;
    const timer = setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

  const cleanupPeer = useCallback((socketId) => {
    const pc = peersRef.current.get(socketId);
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onnegotiationneeded = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {}
      peersRef.current.delete(socketId);
    }
    pendingIceRef.current.delete(socketId);
    remoteStreamMapRef.current.delete(socketId);
    makingOfferRef.current.delete(socketId);
    ignoreOfferRef.current.delete(socketId);
    setRemoteStreams((prev) => {
      if (!prev[socketId]) return prev;
      const next = { ...prev };
      delete next[socketId];
      return next;
    });
    setPeerStates((prev) => {
      if (!prev[socketId]) return prev;
      const next = { ...prev };
      delete next[socketId];
      return next;
    });
  }, []);

  const flushPendingIce = useCallback(async (socketId, pc) => {
    if (!pc || !pc.remoteDescription) return;
    const queued = pendingIceRef.current.get(socketId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.set(socketId, []);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {}
    }
  }, []);

  const syncLocalTrackToPeers = useCallback((track, stream) => {
    if (!track) return;
    peersRef.current.forEach((pc) => {
      try {
        const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
        const existingSender = pc.getSenders().find((s) => s.track && s.track.kind === track.kind);
        if (existingSender) {
          existingSender.replaceTrack(track).catch(() => {});
          return;
        }
        const reusableTransceiver = transceivers.find(
          (t) => (t.receiver?.track?.kind === track.kind || t.sender?.track?.kind === track.kind) && !t.sender?.track
        );
        if (reusableTransceiver && reusableTransceiver.sender) {
          reusableTransceiver.direction = 'sendrecv';
          reusableTransceiver.sender.replaceTrack(track).catch(() => {});
          return;
        }
        pc.addTrack(track, stream);
      } catch {}
    });
  }, []);

  const createPeerConnection = useCallback(
    (targetSocketId, isInitiator) => {
      if (peersRef.current.has(targetSocketId)) {
        return peersRef.current.get(targetSocketId);
      }
      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      peersRef.current.set(targetSocketId, pc);
      makingOfferRef.current.set(targetSocketId, false);
      ignoreOfferRef.current.set(targetSocketId, false);

      const audioTrack = localStreamRef.current?.getAudioTracks?.()[0] || null;
      const videoTrack =
        screenStreamRef.current?.getVideoTracks?.()[0] ||
        localStreamRef.current?.getVideoTracks?.()[0] ||
        null;

      if (audioTrack) {
        pc.addTrack(audioTrack, localStreamRef.current);
      } else if (isInitiator) {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {}
      }

      if (videoTrack) {
        pc.addTrack(videoTrack, screenStreamRef.current || localStreamRef.current);
      } else if (isInitiator) {
        try {
          pc.addTransceiver('video', { direction: 'recvonly' });
        } catch {}
      }

      pc.ontrack = (event) => {
        const track = event.track;
        if (!track) return;
        let combined = remoteStreamMapRef.current.get(targetSocketId);
        if (!combined) {
          combined = new MediaStream();
          remoteStreamMapRef.current.set(targetSocketId, combined);
        }
        // Replace stale track of same kind so renegotiated camera/screen tracks display cleanly
        combined.getTracks().forEach((existing) => {
          if (existing.kind === track.kind && existing.id !== track.id) {
            combined.removeTrack(existing);
          }
        });
        if (!combined.getTracks().some((t) => t.id === track.id)) {
          combined.addTrack(track);
        }
        const snapshot = new MediaStream(combined.getTracks());
        setRemoteStreams((prev) => ({ ...prev, [targetSocketId]: snapshot }));
        track.onunmute = () => {
          const cur = remoteStreamMapRef.current.get(targetSocketId);
          if (cur) setRemoteStreams((prev) => ({ ...prev, [targetSocketId]: new MediaStream(cur.getTracks()) }));
        };
        track.onended = () => {
          const cur = remoteStreamMapRef.current.get(targetSocketId);
          if (cur) {
            cur.removeTrack(track);
            setRemoteStreams((prev) => ({ ...prev, [targetSocketId]: new MediaStream(cur.getTracks()) }));
          }
        };
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && socketRef.current) {
          socketRef.current.emit('school_webinar_signal', {
            targetSocketId,
            signal: { type: 'ice-candidate', candidate: event.candidate },
          });
        }
      };

      pc.onnegotiationneeded = async () => {
        if (makingOfferRef.current.get(targetSocketId) || pc.signalingState !== 'stable') return;
        try {
          makingOfferRef.current.set(targetSocketId, true);
          await pc.setLocalDescription();
          if (pc.localDescription) {
            socketRef.current?.emit('school_webinar_signal', {
              targetSocketId,
              signal: { type: 'offer', sdp: pc.localDescription },
            });
          }
        } catch {}
        finally {
          makingOfferRef.current.set(targetSocketId, false);
        }
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        setPeerStates((prev) => ({ ...prev, [targetSocketId]: state }));
        if (state === 'failed') {
          toast.error('اتصال صدا و تصویر وبینار برقرار نشد (در اتصال بین اینترنت موبایل و Wi-Fi ممکن است سرور TURN لازم باشد).', {
            id: 'webinar-webrtc-failed',
            duration: 6000,
          });
        }
        if (state === 'closed') {
          cleanupPeer(targetSocketId);
        }
      };

      if (isInitiator) {
        (async () => {
          try {
            makingOfferRef.current.set(targetSocketId, true);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socketRef.current?.emit('school_webinar_signal', {
              targetSocketId,
              signal: { type: 'offer', sdp: pc.localDescription },
            });
          } catch {}
          finally {
            makingOfferRef.current.set(targetSocketId, false);
          }
        })();
      }

      return pc;
    },
    [cleanupPeer]
  );

  // Initialize local media & Socket.IO WebRTC room
  useEffect(() => {
    let mounted = true;

    async function startRoom() {
      try {
        const iceRes = await api.get('/messages/calls/ice-servers');
        const configured = iceRes?.data?.data?.iceServers;
        if (Array.isArray(configured) && configured.length > 0) {
          iceServersRef.current = configured;
        }
      } catch {
        // Fallback to public STUN list when offline or unconfigured
      }

      if (!mounted) return;

      let initialMicOn = true;
      let initialCamOn = true;

      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (!mounted) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = media;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = media;
        }
      } catch {
        // Fallback to audio-only or listen-only mode if camera/mic blocked
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (!mounted) {
            audioOnly.getTracks().forEach((t) => t.stop());
            return;
          }
          localStreamRef.current = audioOnly;
          initialCamOn = false;
          setCamOn(false);
        } catch {
          if (!mounted) return;
          initialCamOn = false;
          initialMicOn = false;
          setCamOn(false);
          setMicOn(false);
          toast('ورود در حالت شنونده (دسترسی میکروفون/دوربین غیرفعال است).');
        }
      }

      if (!mounted) return;

      const socket = getSocket();
      socketRef.current = socket;

      const onConnect = () => {
        setSocketStatus('connected');
        if (socket.id) {
          selfSocketIdRef.current = socket.id;
          setSelfSocketId(socket.id);
        }
        socket.emit('school_webinar_join', {
          sessionId: session?.id,
          micOn: micOnRef.current,
          camOn: camOnRef.current,
        });
      };
      const onDisconnect = () => setSocketStatus('disconnected');
      const onConnectError = () => setSocketStatus('disconnected');

      if (socket.connected) {
        onConnect();
      } else {
        setSocketStatus('connecting');
      }
      socket.on('connect', onConnect);
      socket.on('disconnect', onDisconnect);
      socket.on('connect_error', onConnectError);

      const onInit = ({ selfSocketId: serverSid, participants: list = [], chat = [] }) => {
        const myId = serverSid || socket.id || '';
        selfSocketIdRef.current = myId;
        setSelfSocketId(myId);
        setParticipants(list);
        setChatMessages(chat);
        list.forEach((p) => {
          if (p.socketId !== myId) {
            createPeerConnection(p.socketId, true);
          }
        });
      };
      const onJoined = ({ participant }) => {
        if (!participant) return;
        setParticipants((prev) => [
          ...prev.filter((p) => p.socketId !== participant.socketId),
          participant,
        ]);
        toast(`${participant.fullName} وارد وبینار شد.`);
      };
      const onUpdated = ({ participant }) => {
        if (!participant) return;
        setParticipants((prev) =>
          prev.map((p) => (p.socketId === participant.socketId ? participant : p))
        );
      };
      const onLeft = ({ socketId }) => {
        setParticipants((prev) => prev.filter((p) => p.socketId !== socketId));
        cleanupPeer(socketId);
      };
      const onSignal = async ({ fromSocketId, signal }) => {
        if (!fromSocketId || !signal) return;
        const pc = createPeerConnection(fromSocketId, false);
        const myId = selfSocketIdRef.current || socket.id || '';
        const isPolite = String(myId) < String(fromSocketId);
        try {
          if (signal.type === 'offer' && signal.sdp) {
            const offerCollision =
              makingOfferRef.current.get(fromSocketId) || pc.signalingState !== 'stable';
            const ignore = !isPolite && offerCollision;
            ignoreOfferRef.current.set(fromSocketId, ignore);
            if (ignore) return;

            if (offerCollision) {
              try {
                await pc.setLocalDescription({ type: 'rollback' });
              } catch {}
            }
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            await flushPendingIce(fromSocketId, pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socket.emit('school_webinar_signal', {
              targetSocketId: fromSocketId,
              signal: { type: 'answer', sdp: pc.localDescription },
            });
          } else if (signal.type === 'answer' && signal.sdp) {
            if (pc.signalingState === 'have-local-offer') {
              await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
              await flushPendingIce(fromSocketId, pc);
            }
          } else if (signal.type === 'ice-candidate' && signal.candidate) {
            if (pc.remoteDescription && pc.remoteDescription.type) {
              try {
                await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
              } catch (iceErr) {
                if (!ignoreOfferRef.current.get(fromSocketId)) {
                  console.warn('Webinar addIceCandidate warning:', iceErr?.message);
                }
              }
            } else {
              const queue = pendingIceRef.current.get(fromSocketId) || [];
              queue.push(signal.candidate);
              pendingIceRef.current.set(fromSocketId, queue);
            }
          }
        } catch (sigErr) {
          console.warn('Webinar signal warning:', sigErr?.message);
        }
      };
      const onChat = ({ message }) => {
        if (message) setChatMessages((prev) => [...prev, message]);
      };
      const onEnded = () => {
        toast('جلسه وبینار توسط مدیر مدرسه پایان یافت.');
        if (!isPrincipal) {
          onLeave();
        }
      };

      socket.on('school_webinar_init', onInit);
      socket.on('school_webinar_participant_joined', onJoined);
      socket.on('school_webinar_participant_updated', onUpdated);
      socket.on('school_webinar_participant_left', onLeft);
      socket.on('school_webinar_signal', onSignal);
      socket.on('school_webinar_chat_message', onChat);
      socket.on('school_webinar_ended', onEnded);

      // Store cleanup callback on ref so singleton socket stays alive for global sync
      socket._webinarCleanup = () => {
        socket.off('connect', onConnect);
        socket.off('disconnect', onDisconnect);
        socket.off('connect_error', onConnectError);
        socket.off('school_webinar_init', onInit);
        socket.off('school_webinar_participant_joined', onJoined);
        socket.off('school_webinar_participant_updated', onUpdated);
        socket.off('school_webinar_participant_left', onLeft);
        socket.off('school_webinar_signal', onSignal);
        socket.off('school_webinar_chat_message', onChat);
        socket.off('school_webinar_ended', onEnded);
      };
    }

    startRoom();

    return () => {
      mounted = false;
      if (socketRef.current) {
        try {
          socketRef.current.emit('school_webinar_leave');
          if (typeof socketRef.current._webinarCleanup === 'function') {
            socketRef.current._webinarCleanup();
            socketRef.current._webinarCleanup = null;
          }
        } catch {}
      }
      peersRef.current.forEach((pc) => pc.close());
      peersRef.current.clear();
      pendingIceRef.current.clear();
      remoteStreamMapRef.current.clear();
      makingOfferRef.current.clear();
      ignoreOfferRef.current.clear();
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [session?.id, isPrincipal, onLeave, createPeerConnection, cleanupPeer, flushPendingIce]);

  const toggleMic = async () => {
    let stream = localStreamRef.current;
    const hasAudioTrack = Boolean(stream && stream.getAudioTracks().length > 0);
    if (!hasAudioTrack) {
      if (!navigator?.mediaDevices?.getUserMedia) {
        toast.error('دسترسی میکروفون در این دستگاه پشتیبانی نمی‌شود.');
        return;
      }
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const audioTrack = audioStream.getAudioTracks()[0];
        if (!stream) {
          stream = new MediaStream();
          localStreamRef.current = stream;
        }
        stream.addTrack(audioTrack);
        syncLocalTrackToPeers(audioTrack, stream);
        setMicOn(true);
        socketRef.current?.emit('school_webinar_media_state', { micOn: true });
        toast.success('میکروفون فعال شد 🎙️');
      } catch {
        toast.error('اجازه دسترسی به میکروفون داده نشد.');
      }
      return;
    }
    const next = !micOn;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setMicOn(next);
    socketRef.current?.emit('school_webinar_media_state', { micOn: next });
  };

  const toggleCam = async () => {
    let stream = localStreamRef.current;
    const hasVideoTrack = Boolean(stream && stream.getVideoTracks().length > 0);
    if (!hasVideoTrack) {
      if (!navigator?.mediaDevices?.getUserMedia) {
        toast.error('دسترسی دوربین در این دستگاه پشتیبانی نمی‌شود.');
        return;
      }
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' },
        });
        const videoTrack = videoStream.getVideoTracks()[0];
        if (!stream) {
          stream = new MediaStream();
          localStreamRef.current = stream;
        }
        stream.addTrack(videoTrack);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          localVideoRef.current.play?.().catch(() => {});
        }
        syncLocalTrackToPeers(videoTrack, stream);
        setCamOn(true);
        socketRef.current?.emit('school_webinar_media_state', { camOn: true });
        toast.success('دوربین فعال شد 📷');
      } catch {
        toast.error('اجازه دسترسی به دوربین داده نشد.');
      }
      return;
    }
    const next = !camOn;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setCamOn(next);
    socketRef.current?.emit('school_webinar_media_state', { camOn: next });
  };

  const replaceVideoTrackForPeers = (newTrack, sourceStream = null) => {
    if (!newTrack) return;
    syncLocalTrackToPeers(newTrack, sourceStream || screenStreamRef.current || localStreamRef.current);
  };

  const unlockRemoteAudio = () => {
    setAudioBlocked(false);
    document.querySelectorAll('audio[data-remote-audio="true"]').forEach((el) => {
      el.play?.().catch(() => {});
    });
  };

  const toggleScreenShare = async () => {
    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      const camTrack = localStreamRef.current?.getVideoTracks()?.[0];
      if (camTrack) replaceVideoTrackForPeers(camTrack);
      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      setScreenSharing(false);
      socketRef.current?.emit('school_webinar_media_state', { screenSharing: false });
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      screenStreamRef.current = displayStream;
      const screenTrack = displayStream.getVideoTracks()[0];
      replaceVideoTrackForPeers(screenTrack);
      if (localVideoRef.current) localVideoRef.current.srcObject = displayStream;
      setScreenSharing(true);
      socketRef.current?.emit('school_webinar_media_state', { screenSharing: true });

      screenTrack.onended = () => {
        screenStreamRef.current = null;
        const camTrack = localStreamRef.current?.getVideoTracks()?.[0];
        if (camTrack) replaceVideoTrackForPeers(camTrack);
        if (localVideoRef.current && localStreamRef.current) {
          localVideoRef.current.srcObject = localStreamRef.current;
        }
        setScreenSharing(false);
        socketRef.current?.emit('school_webinar_media_state', { screenSharing: false });
      };
    } catch {
      toast.error('اشتراک صفحه لغو شد.');
    }
  };

  const toggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    socketRef.current?.emit('school_webinar_hand', { handRaised: next });
  };

  // Start / Stop Webinar Recording (captures tab/screen + microphone audio)
  const startRecording = async () => {
    try {
      let captureStream;
      try {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: 24 },
          audio: true,
        });
        const tracks = [...displayStream.getVideoTracks()];
        const audioTracks = [...displayStream.getAudioTracks()];
        if (localStreamRef.current) {
          localStreamRef.current.getAudioTracks().forEach((t) => audioTracks.push(t.clone()));
        }
        captureStream = new MediaStream([...tracks, ...audioTracks]);
      } catch {
        // Fallback to recording local camera + mic if user skips screen selection
        if (!localStreamRef.current) {
          toast.error('هیچ ورودی تصویر یا صدایی برای ضبط یافت نشد.');
          return;
        }
        captureStream = localStreamRef.current;
      }

      recordStreamRef.current = captureStream;
      recordedChunksRef.current = [];

      const mimeType = pickPreferredVideoMimeType();

      const recorder = mimeType
        ? new MediaRecorder(captureStream, { mimeType })
        : new MediaRecorder(captureStream);

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          recordedChunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = () => {
        const resolvedMime = recorder.mimeType || mimeType || 'video/webm';
        const blob = new Blob(recordedChunksRef.current, { type: resolvedMime });
        setRecordedBlob(blob);
        const url = URL.createObjectURL(blob);
        setRecordedPreviewUrl(url);
        setIsRecording(false);
        setShowSaveRecordingModal(true);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000);
      setRecordingSec(0);
      setIsRecording(true);
      toast.success('ضبط ویدیوی جلسه آغاز شد.');
    } catch {
      toast.error('مرورگر شما اجازه شروع ضبط ویدیو را نداد.');
    }
  };

  const stopRecording = (closeAfter = false) => {
    setPendingCloseAfterSave(closeAfter);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordStreamRef.current = null;
  };

  const handleEndOrLeave = async () => {
    if (isRecording) {
      stopRecording(true);
      if (isPrincipal && session?.id) {
        try {
          await api.post(`/school-meetings/webinar/${session.id}/end`);
        } catch {
          // ignore
        }
      }
      return;
    }

    if (recordedBlob && !showSaveRecordingModal) {
      setPendingCloseAfterSave(true);
      setShowSaveRecordingModal(true);
      return;
    }

    if (isPrincipal && session?.id) {
      try {
        await api.post(`/school-meetings/webinar/${session.id}/end`);
      } catch {
        // ignore
      }
    }
    onLeave();
  };

  const handleSaveRecordingToServer = async () => {
    if (!recordedBlob) return;
    setSavingRecording(true);
    const toastId = toast.loading('در حال ذخیره ویدیوی ضبط‌شده...');
    try {
      const ext = getVideoExtensionFromMime(recordedBlob?.type || 'video/webm');
      const fileName = `webinar_${Date.now()}.${ext}`;
      const file = new File([recordedBlob], fileName, { type: recordedBlob?.type || `video/${ext}` });
      const formData = new FormData();
      formData.append('file', file);
      formData.append('media_type', 'video');
      formData.append('title', recordingTitle.trim() || 'ضبط وبینار زنده مدرسه');
      formData.append('category_group', 'جلسات ضبط‌شده وبینار');
      formData.append('description', `ضبط‌شده از جلسه زنده «${session?.title || 'وبینار مدرسه'}»`);
      formData.append('is_recording', 'true');
      if (session?.id) formData.append('webinar_session_id', session.id);

      await api.post('/school-meetings/items', formData, {
        timeout: UPLOAD_TIMEOUT_MS,
        onUploadProgress: (progressEvent) => {
          if (progressEvent?.total) {
            const pct = Math.min(99, Math.round((progressEvent.loaded * 100) / progressEvent.total));
            toast.loading(`در حال آپلود ویدیوی جلسه... ${pct}%`, { id: toastId });
          }
        },
      });
      toast.success('ویدیوی ضبط‌شده با موفقیت در بخش جلسات آنلاین ذخیره شد و برای مدیر و معلمان قابل مشاهده است.', { id: toastId });
      setShowSaveRecordingModal(false);
      setRecordedBlob(null);
      if (onRecordingSaved) onRecordingSaved();
      if (pendingCloseAfterSave) onLeave();
    } catch (err) {
      let msg = err.response?.data?.message || 'خطا در ذخیره ویدیوی ضبط‌شده';
      if (err.response?.status === 413) {
        msg = 'حجم ویدیو از سقف مجاز سرور بیشتر است.';
      } else if (err.code === 'ECONNABORTED' || String(err.message || '').toLowerCase().includes('timeout')) {
        msg = 'زمان آپلود ویدیو به پایان رسید (مهلت ۱۵ دقیقه).';
      }
      toast.error(msg, { id: toastId, duration: 6000 });
    } finally {
      setSavingRecording(false);
    }
  };

  const handleDownloadRecordingLocally = async () => {
    if (!recordedBlob && !recordedPreviewUrl) return;
    const baseName = (recordingTitle || 'webinar_recording').replace(/[<>:"/\\|?*]+/g, '_');
    const toastId = toast.loading('در حال آماده‌سازی ویدیو با فرمت MP4...');
    const result = await downloadVideoAsMp4(recordedBlob || recordedPreviewUrl, baseName, recordedBlob?.type || '');
    if (result.ok) {
      if (result.format === 'mp4') {
        toast.success('ویدیوی ضبط‌شده با فرمت MP4 در پوشه Downloads ذخیره شد 📥', { id: toastId });
      } else {
        toast('ویدیو ذخیره شد (به علت نبود ffmpeg روی سرور، با فرمت اصلی webm ذخیره شد).', { id: toastId, duration: 6000 });
      }
    } else {
      toast.error('خطا در ذخیره ویدیو روی دستگاه؛ نسخه جدید APK (1.4.0) را نصب کنید.', { id: toastId });
    }
  };

  const sendChat = (e) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    socketRef.current?.emit('school_webinar_chat', { text: chatInput.trim() });
    setChatInput('');
  };

  const remoteParticipants = participants.filter(
    (p) => p.socketId !== (selfSocketId || socketRef.current?.id)
  );

  return (
    <div className={styles.webinarOverlay} dir="rtl">
      {/* Top Bar */}
      <header className={styles.webinarTopBar}>
        <div className={styles.webinarTitleGroup}>
          <span className={styles.liveDotBadge}>● زنده</span>
          <h2 className={styles.webinarRoomTitle}>{session?.title || 'اتاق وبینار زنده مدرسه'}</h2>
          <span className={styles.timerChip}>{formatDuration(elapsedSec)}</span>
        </div>

        <div className={styles.webinarTopRight}>
          <span
            className={styles.participantCountChip}
            style={{
              color:
                socketStatus === 'connected'
                  ? '#34d399'
                  : socketStatus === 'connecting'
                  ? '#fbbf24'
                  : '#f87171',
            }}
          >
            {socketStatus === 'connected'
              ? '● متصل'
              : socketStatus === 'connecting'
              ? '● در حال اتصال...'
              : '● قطع ارتباط'}
          </span>
          {isRecording && (
            <span className={styles.recordingIndicator}>
              ● در حال ضبط {formatDuration(recordingSec)}
            </span>
          )}
          <span className={styles.participantCountChip}>
            <HiOutlineUsers /> {participants.length} نفر آنلاین
          </span>
        </div>
      </header>

      {/* Main Content: Stage + Side Panel */}
      <div className={styles.webinarBody}>
        <div className={styles.webinarStage}>
          <div className={styles.videoGrid}>
            {/* Local Self Tile */}
            <div className={styles.videoTile}>
              <video ref={localVideoRef} autoPlay muted playsInline className={styles.tileVideo} />
              <div className={styles.tileBadgeRow}>
                <span className={styles.tileName}>
                  شما ({user?.full_name || user?.username || 'کاربر'})
                  {isPrincipal ? ' - مدیر' : ' - معلم'}
                </span>
                {handRaised && <span className={styles.handBadge}>✋</span>}
                {!micOn && <span className={styles.mutedBadge}>🔇</span>}
              </div>
            </div>

            {/* Remote Participants */}
            {remoteParticipants.map((p) => (
              <RemoteVideoTile
                key={p.socketId}
                participant={p}
                stream={remoteStreams[p.socketId]}
                connectionState={peerStates[p.socketId]}
                onAudioBlocked={() => setAudioBlocked(true)}
              />
            ))}
          </div>
          {audioBlocked && (
            <button
              type="button"
              onClick={unlockRemoteAudio}
              style={{
                position: 'fixed',
                bottom: '92px',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 1200,
                background: '#10b981',
                color: '#fff',
                border: 'none',
                borderRadius: '9999px',
                padding: '10px 20px',
                fontWeight: 800,
                cursor: 'pointer',
                boxShadow: '0 10px 25px rgba(16, 185, 129, 0.45)',
              }}
            >
              🔊 فعال‌سازی پخش صدای وبینار
            </button>
          )}
        </div>

        {/* Skyroom-style Side Panel: Chat & Participants */}
        <aside className={styles.webinarSidebar}>
          <div className={styles.sidebarTabs}>
            <button
              type="button"
              className={`${styles.sidebarTab} ${sideTab === 'chat' ? styles.sidebarTabActive : ''}`}
              onClick={() => setSideTab('chat')}
            >
              <HiOutlineChatBubbleLeftRight /> گفتگوی زنده
            </button>
            <button
              type="button"
              className={`${styles.sidebarTab} ${sideTab === 'participants' ? styles.sidebarTabActive : ''}`}
              onClick={() => setSideTab('participants')}
            >
              <HiOutlineUsers /> حاضران ({participants.length})
            </button>
          </div>

          {sideTab === 'chat' ? (
            <div className={styles.chatPanel}>
              <div className={styles.chatMessages}>
                {chatMessages.length === 0 ? (
                  <p className={styles.emptyChat}>پیامی در گفتگو ارسال نشده است.</p>
                ) : (
                  chatMessages.map((msg) => (
                    <div key={msg.id} className={styles.chatBubble}>
                      <div className={styles.chatSender}>
                        {msg.senderName} {msg.isHost ? '(مدیر)' : ''}
                      </div>
                      <div className={styles.chatText}>{msg.text}</div>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={sendChat} className={styles.chatForm}>
                <EmojiPicker
                  theme="dark"
                  align="right"
                  onSelect={(emoji) => setChatInput((prev) => `${prev}${emoji}`)}
                />
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="پیام خود را بنویسید..."
                  className={styles.chatInput}
                />
                <button type="submit" className={styles.chatSendBtn} aria-label="ارسال">
                  <HiOutlinePaperAirplane />
                </button>
              </form>
            </div>
          ) : (
            <div className={styles.participantsList}>
              {participants.map((p) => (
                <div key={p.socketId} className={styles.participantRow}>
                  <div>
                    <strong>{p.fullName}</strong>
                    <span className={styles.roleTag}>{p.isHost ? 'مدیر' : 'معلم'}</span>
                  </div>
                  <div className={styles.participantIcons}>
                    {p.handRaised && <span>✋</span>}
                    <span>{p.micOn ? '🎙️' : '🔇'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Skyroom Control Dock */}
      <footer className={styles.webinarDock}>
        <button
          type="button"
          className={`${styles.dockBtn} ${!micOn ? styles.dockBtnOff : ''}`}
          onClick={toggleMic}
        >
          <HiOutlineMicrophone />
          <span>{micOn ? 'میکروفون باز' : 'میکروفون بسته'}</span>
        </button>

        <button
          type="button"
          className={`${styles.dockBtn} ${!camOn ? styles.dockBtnOff : ''}`}
          onClick={toggleCam}
        >
          {camOn ? <HiOutlineVideoCamera /> : <HiOutlineVideoCameraSlash />}
          <span>{camOn ? 'دوربین باز' : 'دوربین بسته'}</span>
        </button>

        <button
          type="button"
          className={`${styles.dockBtn} ${screenSharing ? styles.dockBtnActive : ''}`}
          onClick={toggleScreenShare}
        >
          <HiOutlineComputerDesktop />
          <span>{screenSharing ? 'توقف اشتراک صفحه' : 'اشتراک صفحه'}</span>
        </button>

        <button
          type="button"
          className={`${styles.dockBtn} ${handRaised ? styles.dockBtnActive : ''}`}
          onClick={toggleHand}
        >
          <HiOutlineHandRaised />
          <span>{handRaised ? 'پایین آوردن دست' : 'بالا بردن دست'}</span>
        </button>

        {/* Record Video Button */}
        <button
          type="button"
          className={`${styles.dockBtn} ${isRecording ? styles.dockBtnRecording : ''}`}
          onClick={() => (isRecording ? stopRecording(false) : startRecording())}
        >
          <HiOutlineStopCircle />
          <span>{isRecording ? 'توقف ضبط ویدیو' : 'ضبط ویدیو'}</span>
        </button>

        <button type="button" className={styles.dockLeaveBtn} onClick={handleEndOrLeave}>
          <HiOutlinePhoneXMark />
          <span>{isPrincipal ? 'پایان جلسه وبینار' : 'خروج از وبینار'}</span>
        </button>
      </footer>

      {/* Post-Recording Save to Online Meetings Modal */}
      {showSaveRecordingModal && recordedBlob && (
        <div className={styles.saveRecOverlay}>
          <div className={styles.saveRecCard}>
            <h3>ذخیره ویدیوی ضبط‌شده در بخش جلسات آنلاین</h3>
            <p className={styles.helperMuted}>
              ویدیوی ضبط‌شده را می‌توانید مستقیماً در بخش «جلسات آنلاین مدرسه» ذخیره کنید تا به‌صورت آفلاین در پنل مدیر و معلمان نمایش داده شود.
            </p>

            {recordedPreviewUrl && (
              <video src={recordedPreviewUrl} controls className={styles.recPreviewVideo} />
            )}

            <div className={styles.formGroup}>
              <label className={styles.formLabel}>عنوان ویدیوی ضبط‌شده</label>
              <input
                type="text"
                value={recordingTitle}
                onChange={(e) => setRecordingTitle(e.target.value)}
                className={styles.textInput}
              />
            </div>

            <div className={styles.saveRecActions}>
              {isPrincipal && (
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={handleSaveRecordingToServer}
                  disabled={savingRecording}
                >
                  <HiOutlineCloudArrowUp />
                  <span>{savingRecording ? 'در حال ذخیره...' : 'ذخیره در بخش جلسات آنلاین'}</span>
                </button>
              )}

              <button
                type="button"
                className={styles.btnSecondary}
                onClick={handleDownloadRecordingLocally}
              >
                <HiOutlineArrowDownTray />
                <span>دانلود فایل روی دستگاه</span>
              </button>

              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => {
                  setShowSaveRecordingModal(false);
                  if (pendingCloseAfterSave) onLeave();
                }}
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
