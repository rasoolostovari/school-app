'use client';

import { useEffect, useRef } from 'react';
import styles from './CallModal.module.css';
import {
  HiOutlineMicrophone,
  HiOutlineVideoCamera,
  HiOutlineVideoCameraSlash,
  HiOutlinePhoneXMark,
  HiOutlineComputerDesktop,
  HiOutlineLockClosed,
  HiOutlineSignal,
  HiOutlineSpeakerXMark,
} from 'react-icons/hi2';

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

const BAR_WEIGHTS = [0.4, 0.75, 1.0, 0.85, 0.55, 0.9, 0.45];

export default function CallModal({
  isOpen,
  status = 'ringing',
  callType = 'video',
  peer = null,
  localStream = null,
  remoteStream = null,
  hasRemoteVideo = false,
  isMuted = false,
  isVideoOff = false,
  isScreenSharing = false,
  connectionState = 'new',
  callDuration = 0,
  audioLevel = 0,
  endMessage = '',
  mediaWarning = '',
  onToggleMute,
  onToggleVideo,
  onToggleScreenShare,
  onEndCall,
  onClose,
}) {
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream || null;
    }
  }, [localStream, isVideoOff, isScreenSharing]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, hasRemoteVideo]);

  if (!isOpen || !peer) return null;

  const formatTime = (secs) => {
    const mins = Math.floor(secs / 60);
    const remSecs = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(remSecs).padStart(2, '0')}`;
  };

  const partnerName = peer.display_name || peer.name || peer.username || 'کاربر';
  const partnerRole = ROLE_LABELS[peer.role] || 'کاربر مدرسه';
  const partnerCode = peer.personnel_code || peer.student_code || peer.username || null;
  const isVideoCall = callType === 'video';
  const showRemoteVideo = Boolean(remoteStream && hasRemoteVideo);

  const getStatusLabel = () => {
    if (status === 'ended') return endMessage || 'تماس پایان یافت';
    if (status === 'ringing') return 'در حال زنگ خوردن...';
    if (status === 'connecting' || connectionState === 'connecting' || connectionState === 'checking') {
      return 'در حال برقراری ارتباط WebRTC...';
    }
    if (connectionState === 'failed') return 'خطای اتصال P2P';
    if (connectionState === 'disconnected') return 'ارتباط موقتاً قطع شد...';
    return `🔴 ${formatTime(callDuration)}`;
  };

  const hasLocalVideoTrack = Boolean(localStream && localStream.getVideoTracks().length > 0);
  const hasLocalAudioTrack = Boolean(localStream && localStream.getAudioTracks().length > 0);

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="تماس زنده">
      <div className={styles.callCard}>
        {/* Hidden audio playback for audio-only or fallback remote audio */}
        {!showRemoteVideo && <audio ref={remoteAudioRef} autoPlay playsInline style={{ display: 'none' }} />}

        {/* Top Header Status Bar */}
        <div className={styles.statusBar}>
          <div className={styles.securityTag}>
            <HiOutlineLockClosed />
            <span>تماس رمزنگاری‌شده WebRTC (DTLS-SRTP)</span>
          </div>
          <div className={styles.networkBadge}>
            <HiOutlineSignal />
            <span>{connectionState === 'connected' ? 'متصل P2P' : 'سیگنالینگ زنده'}</span>
          </div>
          <div className={styles.timerTag}>
            {status === 'connected' ? (
              <span className={styles.activeTimer}>{getStatusLabel()}</span>
            ) : (
              <span className={styles.connectingText}>{getStatusLabel()}</span>
            )}
          </div>
        </div>

        {mediaWarning && <div className={styles.connectionBanner}>{mediaWarning}</div>}

        {/* Media Stage */}
        <div className={styles.mediaStage}>
          <div className={styles.remoteTile}>
            {showRemoteVideo && (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className={styles.remoteVideo}
              />
            )}

            {!showRemoteVideo && (
              <div className={styles.simulatedVideo}>
                <div className={styles.cyberGrid} />
                <div className={isVideoCall ? '' : styles.pulsingHalo}>
                  <div className={isVideoCall ? styles.remoteAvatar : styles.audioAvatar}>
                    {partnerName.charAt(0)}
                  </div>
                </div>
                <div className={styles.remoteDetails}>
                  <h3>{partnerName}</h3>
                  <div className={styles.personnelBadgeRow}>
                    {partnerCode && <span className={styles.codeBadge}>شناسه: {partnerCode}</span>}
                    <span className={styles.roleTag}>{partnerRole}</span>
                  </div>
                  <p className={styles.audioSubText}>
                    {status === 'ended'
                      ? endMessage || 'تماس پایان یافت.'
                      : status === 'ringing'
                        ? 'در انتظار پاسخ مخاطب...'
                        : status === 'connecting'
                          ? 'در حال تبادل کلید و مسیر رسانه...'
                          : isVideoCall
                            ? 'دوربین مخاطب خاموش یا در حال اتصال است'
                            : 'تماس صوتی زنده برقرار است'}
                  </p>
                </div>

                {/* Live Web Audio AnalyserNode Equalizer */}
                <div className={styles.voiceVisualizer} aria-hidden="true">
                  {BAR_WEIGHTS.map((weight, i) => {
                    const level = status === 'connected' || status === 'ringing' ? Math.max(0.08, audioLevel * weight) : 0.08;
                    return (
                      <span
                        key={i}
                        className={styles.audioBar}
                        style={{ height: `${Math.round(8 + level * 42)}px` }}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Local Picture-in-Picture (PIP) Video */}
          {(isVideoCall || isScreenSharing) && (
            <div className={styles.pipTile}>
              {hasLocalVideoTrack && !isVideoOff ? (
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={isScreenSharing ? styles.localVideoScreen : styles.localVideo}
                />
              ) : (
                <div className={styles.pipAvatarOff}>
                  <span>{hasLocalVideoTrack ? 'دوربین خاموش' : 'بدون دوربین'}</span>
                </div>
              )}
              <span className={styles.pipLabel}>{isScreenSharing ? 'صفحه شما' : 'شما'}</span>
            </div>
          )}
        </div>

        {/* Bottom Control Dock */}
        <div className={styles.controlDock}>
          {status !== 'ended' ? (
            <>
              <button
                type="button"
                className={`${styles.ctrlBtn} ${isMuted || !hasLocalAudioTrack ? styles.ctrlBtnOff : ''}`}
                onClick={onToggleMute}
                title={isMuted ? 'وصل صدا' : 'قطع صدا'}
              >
                {isMuted || !hasLocalAudioTrack ? <HiOutlineSpeakerXMark /> : <HiOutlineMicrophone />}
                <span>{isMuted || !hasLocalAudioTrack ? 'میکروفون قطع' : 'میکروفون'}</span>
              </button>

              {isVideoCall && (
                <button
                  type="button"
                  className={`${styles.ctrlBtn} ${isVideoOff || !hasLocalVideoTrack ? styles.ctrlBtnOff : ''}`}
                  onClick={onToggleVideo}
                  title={isVideoOff ? 'روشن کردن دوربین' : 'خاموش کردن دوربین'}
                >
                  {isVideoOff || !hasLocalVideoTrack ? <HiOutlineVideoCameraSlash /> : <HiOutlineVideoCamera />}
                  <span>{isVideoOff || !hasLocalVideoTrack ? 'دوربین خاموش' : 'دوربین'}</span>
                </button>
              )}

              <button
                type="button"
                className={`${styles.ctrlBtn} ${isScreenSharing ? styles.ctrlBtnActive : ''}`}
                onClick={onToggleScreenShare}
                title="اشتراک‌گذاری صفحه"
              >
                <HiOutlineComputerDesktop />
                <span>{isScreenSharing ? 'توقف اشتراک' : 'اشتراک صفحه'}</span>
              </button>

              <button
                type="button"
                className={`${styles.ctrlBtn} ${styles.endCallBtn}`}
                onClick={onEndCall}
                title="پایان تماس"
              >
                <HiOutlinePhoneXMark />
                <span>پایان</span>
              </button>
            </>
          ) : (
            <button type="button" className={`${styles.ctrlBtn} ${styles.ctrlBtnActive}`} onClick={onClose}>
              <span>بستن</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
