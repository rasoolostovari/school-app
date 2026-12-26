'use client';

import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { HiOutlineDocumentArrowDown } from 'react-icons/hi2';
import api, { getApiBaseUrl } from '../../lib/api';
import { triggerReliableDownload } from '../../utils/mobileDownload';

const SAFE_UPLOAD_URL_RE = /^(\/uploads\/[a-zA-Z0-9._-]+|blob:[^\s]+)$/;

export function isSafeMediaUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return SAFE_UPLOAD_URL_RE.test(url.trim());
}

export function resolveChatMediaUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:') || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const backendBase = getApiBaseUrl().replace(/\/api\/v1\/?$/, '');
  return `${backendBase}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

export async function downloadAuthenticatedMedia(rawUrl, preferredName = 'attachment', mimeHint = '') {
  const fullUrl = resolveChatMediaUrl(rawUrl);
  if (!fullUrl) {
    toast.error('آدرس فایل معتبر نیست');
    return;
  }
  const toastId = toast.loading('در حال آماده‌سازی فایل برای دانلود...');
  try {
    const res = await api.get(fullUrl, { responseType: 'blob', timeout: 10 * 60 * 1000 });
    const blob = res.data;
    const detectedMime = mimeHint || blob?.type || 'application/octet-stream';
    const extMatch = String(rawUrl || '').match(/\.([a-zA-Z0-9]+)(?:\?|#|$)/);
    const mimeExt = detectedMime.includes('pdf')
      ? '.pdf'
      : detectedMime.includes('png')
      ? '.png'
      : detectedMime.includes('jpeg') || detectedMime.includes('jpg')
      ? '.jpg'
      : detectedMime.includes('webm')
      ? '.webm'
      : detectedMime.includes('mp4')
      ? '.mp4'
      : '';
    const ext = extMatch ? `.${extMatch[1]}` : mimeExt;
    const safeName = preferredName.includes('.') || !ext ? preferredName : `${preferredName}${ext}`;
    const ok = await triggerReliableDownload(blob, safeName, detectedMime);
    if (ok) {
      toast.success('فایل با موفقیت دانلود شد 📥', { id: toastId });
    } else {
      toast.error('خطا در ذخیره فایل روی دستگاه', { id: toastId });
    }
  } catch {
    toast.error('خطا در دانلود فایل', { id: toastId });
  }
}

export function classifyAttachment(file) {
  if (!file || typeof file !== 'object') return 'file';
  if (file.media_type && ['image', 'video', 'audio', 'file'].includes(file.media_type)) {
    return file.media_type;
  }

  const mime = String(file.mimetype || file.mime || '').toLowerCase();
  const url = String(file.url || '').toLowerCase();
  const name = String(file.originalname || file.name || '').toLowerCase();
  const combined = `${url} ${name}`;

  if (mime.startsWith('image/')) return 'image';
  if (file.is_voice || mime.startsWith('audio/')) return 'audio';
  if (file.is_video || mime.startsWith('video/')) return 'video';

  if (/\.(png|jpe?g|gif|webp|bmp|avif)(\?|$|\s)/i.test(combined)) return 'image';
  if (/voice[_-]?/i.test(combined) && /\.webm(\?|$|\s)/i.test(combined)) return 'audio';
  if (/\.(mp3|ogg|wav|m4a|aac|opus)(\?|$|\s)/i.test(combined)) return 'audio';
  if (/\.(mp4|mkv|mov|m4v|avi|webm)(\?|$|\s)/i.test(combined)) return 'video';

  return 'file';
}

function useAuthedBlobUrl(rawUrl, enabled = true) {
  const [objectUrl, setObjectUrl] = useState('');
  const [loading, setLoading] = useState(Boolean(enabled && rawUrl));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled || !rawUrl) {
      setLoading(false);
      return;
    }
    let active = true;
    let created = '';
    const resolved = resolveChatMediaUrl(rawUrl);

    if (resolved.startsWith('blob:') || resolved.startsWith('data:')) {
      setObjectUrl(resolved);
      setLoading(false);
      setFailed(false);
      return;
    }

    setLoading(true);
    setFailed(false);
    api
      .get(resolved, { responseType: 'blob', timeout: 5 * 60 * 1000 })
      .then((res) => {
        if (!active) return;
        created = URL.createObjectURL(res.data);
        setObjectUrl(created);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setLoading(false);
      });

    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [rawUrl, enabled]);

  return { objectUrl, loading, failed };
}

function AuthChatImage({ url, label, styles, onPreviewImage }) {
  const { objectUrl, loading, failed } = useAuthedBlobUrl(url, true);

  if (loading) {
    return (
      <div className={styles.mediaImage} style={{ padding: '18px', textAlign: 'center', fontSize: '0.75rem', opacity: 0.7 }}>
        در حال بارگذاری تصویر...
      </div>
    );
  }
  if (failed || !objectUrl) {
    return (
      <div className={styles.mediaImage} style={{ padding: '14px', textAlign: 'center', fontSize: '0.75rem', opacity: 0.75 }}>
        پیش‌نمایش تصویر در دسترس نیست
      </div>
    );
  }
  return (
    <button
      type="button"
      className={styles.mediaImageBtn}
      onClick={() => onPreviewImage && onPreviewImage({ url, previewUrl: objectUrl, title: label })}
      aria-label={`بزرگنمایی تصویر ${label}`}
    >
      <img
        src={objectUrl}
        alt={label}
        className={styles.mediaImage}
        loading="lazy"
        data-testid="chat-image-attachment"
      />
    </button>
  );
}

function AuthChatAudio({ url, styles }) {
  const { objectUrl, failed } = useAuthedBlobUrl(url, true);
  if (failed) {
    return <span style={{ fontSize: '0.75rem', opacity: 0.8 }}>پخش مستقیم صوت ممکن نشد؛ از دکمه دانلود استفاده کنید.</span>;
  }
  return (
    <audio
      controls
      src={objectUrl || undefined}
      className={styles.voiceAudioElement}
      preload="metadata"
      data-testid="chat-audio-attachment"
    />
  );
}

function AuthChatVideo({ url, styles }) {
  const [fallbackToBlob, setFallbackToBlob] = useState(false);
  const directUrl = resolveChatMediaUrl(url);
  const { objectUrl } = useAuthedBlobUrl(url, fallbackToBlob);
  const videoSrc = fallbackToBlob ? objectUrl || undefined : directUrl;

  return (
    <video
      controls
      src={videoSrc}
      className={styles.mediaVideo}
      preload="metadata"
      onError={() => {
        if (!fallbackToBlob && !String(url || '').startsWith('blob:')) {
          setFallbackToBlob(true);
        }
      }}
      data-testid="chat-video-attachment"
    />
  );
}

export default function MessageAttachments({ attachments = [], styles, onPreviewImage }) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;

  const validFiles = attachments.filter((f) => f && isSafeMediaUrl(f.url));
  if (validFiles.length === 0) return null;

  return (
    <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {validFiles.map((file, idx) => {
        const mediaType = classifyAttachment(file);
        const label = file.originalname || file.name || 'فایل پیوست';

        if (mediaType === 'image') {
          return (
            <div key={`${file.url}-${idx}`} className={styles.mediaImageWrap}>
              <AuthChatImage url={file.url} label={label} styles={styles} onPreviewImage={onPreviewImage} />
              <div className={styles.mediaCaptionRow}>
                <span>🖼️ {label}</span>
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedMedia(file.url, label, file.mimetype)}
                  className={styles.mediaDownloadLink}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }}
                  title="دانلود تصویر"
                >
                  دانلود
                </button>
              </div>
            </div>
          );
        }

        if (mediaType === 'video') {
          return (
            <div key={`${file.url}-${idx}`} className={styles.mediaVideoWrap}>
              <AuthChatVideo url={file.url} styles={styles} />
              <div className={styles.mediaCaptionRow}>
                <span>🎬 {label}</span>
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedMedia(file.url, label, file.mimetype)}
                  className={styles.mediaDownloadLink}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }}
                  title="دانلود ویدیو"
                >
                  دانلود
                </button>
              </div>
            </div>
          );
        }

        if (mediaType === 'audio') {
          return (
            <div key={`${file.url}-${idx}`} className={styles.voicePlayerCard}>
              <div className={styles.voicePlayerHeader}>
                <span className={styles.voicePlayerIcon}>🎙️</span>
                <span className={styles.voicePlayerTitle}>
                  {file.is_voice ? 'پیام صوتی (ویس)' : label}
                </span>
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedMedia(file.url, label, file.mimetype || 'audio/webm')}
                  className={styles.mediaDownloadLink}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', marginRight: 'auto', fontSize: '0.72rem' }}
                  title="دانلود فایل صوتی"
                >
                  دانلود
                </button>
              </div>
              <AuthChatAudio url={file.url} styles={styles} />
            </div>
          );
        }

        return (
          <button
            key={`${file.url}-${idx}`}
            type="button"
            onClick={() => downloadAuthenticatedMedia(file.url, label, file.mimetype)}
            className={styles.attachmentCard}
            style={{ width: '100%', textAlign: 'right', cursor: 'pointer' }}
          >
            <HiOutlineDocumentArrowDown style={{ fontSize: '1.25rem', color: '#38bdf8', flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
