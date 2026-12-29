'use client';

import { useEffect, useRef, useState } from 'react';
import {
  HiOutlinePaperAirplane,
  HiOutlineCheck,
  HiOutlinePaperClip,
  HiOutlineMicrophone,
  HiOutlineTrash,
  HiOutlinePencilSquare,
  HiOutlineXMark,
  HiOutlinePhoto,
  HiOutlineFilm,
  HiOutlineDocumentText,
  HiOutlineArrowUturnLeft,
} from 'react-icons/hi2';
import { classifyAttachment, isSafeMediaUrl } from './MessageAttachments';
import EmojiPicker from '../common/EmojiPicker';

export default function MessageComposer({
  styles,
  editingMessage,
  cancelEditing,
  replyingTo = null,
  cancelReply,
  onTypingChange,
  attachedFiles,
  removeAttachment,
  isRecording,
  recordingDuration,
  formatDuration,
  cancelRecording,
  stopAndSendRecording,
  isUploadingVoice,
  uploadingFile,
  uploadProgress = 0,
  startRecording,
  onUploadFiles,
  newMessageText,
  setNewMessageText,
  onSubmit,
  sending,
  placeholder,
  recordingHint,
}) {
  const imageInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const attachMenuRef = useRef(null);
  const [showAttachMenu, setShowAttachMenu] = useState(false);

  const handlePickerChange = (e) => {
    onUploadFiles(e);
    if (e.target) {
      e.target.value = '';
    }
  };

  useEffect(() => {
    if (uploadingFile || isRecording) {
      setShowAttachMenu(false);
    }
  }, [uploadingFile, isRecording]);

  useEffect(() => {
    if (!showAttachMenu) return undefined;
    const handlePointerDown = (e) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target)) {
        setShowAttachMenu(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setShowAttachMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showAttachMenu]);

  const handleMenuAction = (action) => {
    setShowAttachMenu(false);
    if (action === 'image') imageInputRef.current?.click();
    else if (action === 'video') videoInputRef.current?.click();
    else if (action === 'file') fileInputRef.current?.click();
    else if (action === 'voice') startRecording();
  };

  const canSend = !sending && !uploadingFile && (Boolean(newMessageText.trim()) || attachedFiles.length > 0);
  const attachDisabled = uploadingFile || isRecording || isUploadingVoice;

  return (
    <div className={styles.inputBarContainer}>
      {editingMessage && (
        <div className={styles.editingBanner}>
          <div className={styles.editingInfo}>
            <HiOutlinePencilSquare className={styles.editingIcon} />
            <span className={styles.editingLabel}>ویرایش پیام:</span>
            <span className={styles.editingPreview}>{editingMessage.content || '...'}</span>
          </div>
          <button
            type="button"
            className={styles.cancelEditBtn}
            onClick={cancelEditing}
            title="انصراف از ویرایش"
          >
            <HiOutlineXMark />
            <span>انصراف</span>
          </button>
        </div>
      )}

      {replyingTo && !editingMessage && (
        <div className={styles.replyBanner}>
          <div className={styles.replyBannerInfo}>
            <HiOutlineArrowUturnLeft className={styles.replyBannerIcon} />
            <div className={styles.replyBannerTextCol}>
              <span className={styles.replyBannerSender}>پاسخ به {replyingTo.sender || 'پیام'}</span>
              <span className={styles.replyBannerPreview}>{replyingTo.preview || 'پیام'}</span>
            </div>
          </div>
          <button
            type="button"
            className={styles.cancelEditBtn}
            onClick={cancelReply}
            title="لغو پاسخ"
            aria-label="لغو پاسخ"
          >
            <HiOutlineXMark />
          </button>
        </div>
      )}

      {attachedFiles.length > 0 && (
        <div className={styles.attachedFilesPreview}>
          {attachedFiles.map((f, i) => {
            const mediaType = classifyAttachment(f);
            const label = f.originalname || f.name || 'فایل';
            return (
              <div key={`${f.url || label}-${i}`} className={styles.previewThumbCard}>
                {mediaType === 'image' && isSafeMediaUrl(f.url) ? (
                  <img src={f.url} alt={label} className={styles.previewThumbImg} />
                ) : (
                  <span className={styles.previewTypeIcon}>
                    {mediaType === 'video' ? '🎬' : mediaType === 'audio' ? '🎙️' : '📎'}
                  </span>
                )}
                <span className={styles.previewChipName}>{label}</span>
                <button
                  type="button"
                  className={styles.previewRemoveBtn}
                  onClick={() => removeAttachment(i)}
                  aria-label={`حذف پیوست ${label}`}
                >
                  <HiOutlineXMark />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {isRecording ? (
        <div className={styles.recordingBar}>
          <div className={styles.recordingStatus}>
            <span className={styles.recordingDot} />
            <span className={styles.recordingTimer}>{formatDuration(recordingDuration)}</span>
            <span className={styles.recordingHint}>{recordingHint || 'در حال ضبط پیام صوتی (ویس)...'}</span>
          </div>
          <div className={styles.recordingControls}>
            <button
              type="button"
              className={styles.cancelRecordBtn}
              onClick={cancelRecording}
              title="لغو ضبط ویس"
            >
              <HiOutlineTrash />
              <span>لغو</span>
            </button>
            <button
              type="button"
              className={styles.sendRecordBtn}
              onClick={stopAndSendRecording}
              disabled={isUploadingVoice}
              title="توقف و ارسال ویس"
            >
              <HiOutlinePaperAirplane style={{ transform: 'rotate(180deg)' }} />
              <span>{isUploadingVoice ? 'در حال ارسال...' : 'ارسال ویس'}</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} className={styles.inputBar}>
          <input
            type="file"
            ref={imageInputRef}
            accept="image/*"
            style={{ display: 'none' }}
            multiple
            onChange={handlePickerChange}
            data-testid="upload-image-input"
          />
          <input
            type="file"
            ref={videoInputRef}
            accept="video/*,.mp4,.mov,.mkv,.webm,.avi,.3gp,.3gpp,.m4v"
            style={{ display: 'none' }}
            onChange={handlePickerChange}
            data-testid="upload-video-input"
          />
          <input
            type="file"
            ref={fileInputRef}
            accept="audio/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.zip,.txt"
            style={{ display: 'none' }}
            multiple
            onChange={handlePickerChange}
            data-testid="upload-file-input"
          />

          <div className={styles.composerInputPill}>
            <div className={styles.attachMenuWrap} ref={attachMenuRef}>
              <button
                type="button"
                className={`${styles.attachBtn} ${showAttachMenu ? styles.attachBtnActive : ''}`}
                onClick={() => setShowAttachMenu((prev) => !prev)}
                disabled={attachDisabled}
                title="پیوست فایل، عکس، ویدیو یا ویس"
                aria-label="پیوست فایل، عکس، ویدیو یا ویس"
                aria-haspopup="menu"
                aria-expanded={showAttachMenu}
                data-testid="chat-attach-menu-btn"
              >
                <HiOutlinePaperClip />
              </button>

              {showAttachMenu && (
                <div className={styles.attachMenu} role="menu" aria-label="گزینه‌های پیوست">
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.attachMenuItem}
                    onClick={() => handleMenuAction('image')}
                  >
                    <span className={`${styles.attachMenuIcon} ${styles.attachMenuIconImage}`}>
                      <HiOutlinePhoto />
                    </span>
                    <span>عکس</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.attachMenuItem}
                    onClick={() => handleMenuAction('video')}
                  >
                    <span className={`${styles.attachMenuIcon} ${styles.attachMenuIconVideo}`}>
                      <HiOutlineFilm />
                    </span>
                    <span>ویدیو</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.attachMenuItem}
                    onClick={() => handleMenuAction('file')}
                  >
                    <span className={`${styles.attachMenuIcon} ${styles.attachMenuIconFile}`}>
                      <HiOutlineDocumentText />
                    </span>
                    <span>فایل / سند</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.attachMenuItem}
                    onClick={() => handleMenuAction('voice')}
                  >
                    <span className={`${styles.attachMenuIcon} ${styles.attachMenuIconVoice}`}>
                      <HiOutlineMicrophone />
                    </span>
                    <span>ضبط ویس</span>
                  </button>
                </div>
              )}
            </div>

            <input
              type="text"
              className={styles.messageInput}
              placeholder={
                uploadingFile
                  ? uploadProgress > 0
                    ? `بارگذاری رسانه... ${uploadProgress}%`
                    : 'در حال بارگذاری...'
                  : editingMessage
                  ? 'ویرایش متن پیام...'
                  : placeholder
              }
              value={newMessageText}
              onChange={(e) => {
                const nextVal = e.target.value;
                setNewMessageText(nextVal);
                onTypingChange?.(Boolean(nextVal.trim()));
              }}
              data-testid="chat-message-input"
            />

            <EmojiPicker
              disabled={uploadingFile || isRecording}
              align="left"
              onSelect={(emoji) => setNewMessageText((prev) => `${prev}${emoji}`)}
            />
          </div>

          <button
            type="submit"
            className={styles.sendBtn}
            disabled={!canSend}
            title={editingMessage ? 'ذخیره تغییرات' : 'ارسال پیام'}
            aria-label={editingMessage ? 'ذخیره تغییرات پیام' : 'ارسال پیام'}
            data-testid="chat-send-btn"
            style={
              editingMessage
                ? { background: 'linear-gradient(135deg, #10b981, #059669)' }
                : !canSend
                ? { opacity: 0.55, cursor: 'not-allowed' }
                : {}
            }
          >
            {editingMessage ? (
              <HiOutlineCheck style={{ fontSize: '1.25rem' }} />
            ) : (
              <HiOutlinePaperAirplane style={{ transform: 'rotate(180deg)' }} />
            )}
          </button>
        </form>
      )}
    </div>
  );
}
