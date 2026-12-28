import { Capacitor, registerPlugin } from '@capacitor/core';
import api, { getApiBaseUrl, UPLOAD_TIMEOUT_MS, DOWNLOAD_TIMEOUT_MS } from '../lib/api';

const hasNativeDownloadPlugin = () => {
  try {
    return (
      typeof window !== 'undefined' &&
      Capacitor.isNativePlatform() &&
      typeof Capacitor.isPluginAvailable === 'function' &&
      Capacitor.isPluginAvailable('EduConnectDownload')
    );
  } catch {
    return false;
  }
};

/**
 * Picks the best MediaRecorder MIME type supported by this browser/WebView,
 * strictly preferring MP4 (H.264/AAC) over WebM so recorded videos play natively everywhere.
 */
export function pickPreferredVideoMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return candidates.find((m) => {
    try {
      return MediaRecorder.isTypeSupported(m);
    } catch {
      return false;
    }
  }) || '';
}

export function getVideoExtensionFromMime(mimeType = '') {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('quicktime')) return 'mov';
  if (m.includes('matroska')) return 'mkv';
  return 'webm';
}

/**
 * Saves a recorded video Blob to device storage as a genuine .mp4 file.
 * - If the recording is already MP4, saves directly with zero upload.
 * - If the WebView only produced WebM, asks the server (/videos/convert-to-mp4) to transcode via ffmpeg
 *   to genuine H.264/AAC MP4. If ffmpeg isn't available or offline, honestly falls back to saving .webm.
 */
export async function downloadVideoAsMp4(data, baseName = 'recording', sourceMime = '') {
  try {
    const blob = await toDownloadBlob(data, sourceMime || 'video/webm');
    if (!blob) return { ok: false, format: null };
    const cleanBase = String(baseName || 'recording')
      .replace(/\.(webm|mp4|mov|mkv)$/i, '')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim() || 'recording';
    const effectiveMime = String(blob.type || sourceMime || '').toLowerCase();

    if (effectiveMime.includes('mp4')) {
      const ok = await triggerReliableDownload(blob, `${cleanBase}.mp4`, 'video/mp4');
      return { ok, format: 'mp4', converted: false };
    }

    // Attempt real server-side WebM -> MP4 transcoding via ffmpeg
    try {
      const formData = new FormData();
      formData.append('file', blob, `${cleanBase}.webm`);
      const res = await api.post('/videos/convert-to-mp4', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        responseType: 'blob',
        timeout: UPLOAD_TIMEOUT_MS,
      });
      if (res?.data && res.data.size > 0 && String(res.data.type || '').includes('mp4')) {
        const ok = await triggerReliableDownload(res.data, `${cleanBase}.mp4`, 'video/mp4');
        return { ok, format: 'mp4', converted: true };
      }
    } catch (_convErr) {
      // Fall through to honest original-format save
    }

    const fallbackExt = getVideoExtensionFromMime(effectiveMime);
    const ok = await triggerReliableDownload(blob, `${cleanBase}.${fallbackExt}`, effectiveMime || 'video/webm');
    return { ok, format: fallbackExt, converted: false, ffmpegUnavailable: true };
  } catch (err) {
    console.error('downloadVideoAsMp4 error:', err);
    return { ok: false, format: null };
  }
}

/**
 * Opens a PDF natively without canvas re-rendering (prevents garbled Persian PDF.js fonts!).
 * - On Android APK v1.4.0+: downloads into app cache and launches the system PDF viewer via Intent.ACTION_VIEW.
 * - On older Android APK: opens authenticated URL externally.
 * - On Desktop: opens in a new browser tab (native browser PDF engine).
 */
export async function openNativePdfViewer(rawUrl, filename = 'document.pdf') {
  try {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const rawApiBase = typeof getApiBaseUrl === 'function' ? getApiBaseUrl() : '';
    const backendOrigin = rawApiBase
      ? rawApiBase.replace(/\/api\/v1\/?$/, '')
      : typeof window !== 'undefined'
      ? window.location.origin
      : '';
    const trimmed = rawUrl.trim();
    const fullUrl = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `${backendOrigin}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('accessToken') || localStorage.getItem('access_token') || ''
        : '';
    const safeFilename = ensureExtension(filename, 'application/pdf', fullUrl);

    if (EduConnectDownload && hasNativeDownloadPlugin()) {
      const targetUrl =
        token && !fullUrl.includes('token=')
          ? `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
          : fullUrl;
      if (typeof EduConnectDownload.openPdfUrl === 'function') {
        try {
          const result = await EduConnectDownload.openPdfUrl({
            url: targetUrl,
            filename: safeFilename,
            authToken: token,
          });
          if (result?.ok) return true;
        } catch (_pluginErr) {
          // Older APK (v1.3.0) doesn't have openPdfUrl yet — fall through gracefully
        }
      }
      window.open(targetUrl, '_system');
      return true;
    }

    if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
      const targetUrl =
        token && !fullUrl.includes('token=')
          ? `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
          : fullUrl;
      window.open(targetUrl, '_system');
      return true;
    }

    // Desktop browser: fetch authenticated blob & open native PDF viewer tab
    const res = await api.get(fullUrl, { responseType: 'blob', baseURL: '', timeout: DOWNLOAD_TIMEOUT_MS });
    const pdfBlob = new Blob([res.data], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(pdfBlob);
    const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5 * 60 * 1000);
    return Boolean(opened);
  } catch (err) {
    console.error('openNativePdfViewer error:', err);
    return false;
  }
}

export async function openNativePdfBlob(data, filename = 'document.pdf') {
  try {
    const blob = await toDownloadBlob(data, 'application/pdf');
    const safeFilename = ensureExtension(filename, 'application/pdf');
    if (EduConnectDownload && hasNativeDownloadPlugin() && typeof EduConnectDownload.openPdfBase64 === 'function') {
      try {
        const base64 = await blobToBase64(blob);
        const result = await EduConnectDownload.openPdfBase64({ base64, filename: safeFilename });
        if (result?.ok) return true;
      } catch (_pluginErr) {}
    }
    if (typeof window !== 'undefined' && !window.Capacitor?.isNativePlatform?.()) {
      const blobUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5 * 60 * 1000);
      if (opened) return true;
    }
    return await triggerReliableDownload(blob, safeFilename, 'application/pdf');
  } catch (err) {
    console.error('openNativePdfBlob error:', err);
    return false;
  }
}

const EduConnectDownload =
  typeof window !== 'undefined' && Capacitor.isNativePlatform()
    ? registerPlugin('EduConnectDownload')
    : null;

/**
 * Detects whether the app is running inside a native Capacitor wrapper or mobile WebView
 * where <a download> with blob:/data: URIs is ignored or blocked by Android DownloadManager.
 */
export function isMobileOrNativeWebView() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.Capacitor?.isNativePlatform?.() ||
      /Android|wv|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')
  );
}

/**
 * Normalizes Blob / File / data: URI / blob: URI / text / bytes into a Blob.
 */
export async function toDownloadBlob(data, mimeType = 'application/octet-stream') {
  if (data instanceof Blob) return data;
  if (typeof data === 'string' && (data.startsWith('data:') || data.startsWith('blob:'))) {
    const resp = await fetch(data);
    return resp.blob();
  }
  return new Blob([data ?? ''], { type: mimeType });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('خطا در خواندن فایل'));
    reader.readAsDataURL(blob);
  });
}

function ensureExtension(filename, mimeType = '', fallbackUrl = '') {
  const base = String(filename || 'file').trim() || 'file';
  if (base.includes('.')) return base;
  const extFromUrl = String(fallbackUrl || '').match(/\.([a-zA-Z0-9]{2,5})(?:\?|#|$)/);
  if (extFromUrl) return `${base}.${extFromUrl[1].toLowerCase()}`;
  const mime = String(mimeType || '').toLowerCase();
  const extFallback = mime.includes('pdf')
    ? 'pdf'
    : mime.includes('png')
    ? 'png'
    : mime.includes('jpeg') || mime.includes('jpg')
    ? 'jpg'
    : mime.includes('webp')
    ? 'webp'
    : mime.includes('mp4')
    ? 'mp4'
    : mime.includes('quicktime')
    ? 'mov'
    : mime.includes('matroska')
    ? 'mkv'
    : mime.includes('csv')
    ? 'csv'
    : mime.includes('webm')
    ? 'webm'
    : mime.includes('mpeg') || mime.includes('mp3')
    ? 'mp3'
    : '';
  return extFallback ? `${base}.${extFallback}` : base;
}

/**
 * Downloads a server-hosted file directly to the user's device:
 * - On Android APK (v1.3.0+ with EduConnectDownload): streams directly via Android DownloadManager
 *   into the real Downloads/ folder with a system notification (no RAM buffering, no re-upload!).
 * - On Desktop browsers: fetches authenticated blob and saves via <a download>.
 * - On older Android APK (v1.2.0) / mobile browsers without native plugin: opens the authenticated
 *   download URL externally instead of silently failing on blob: anchors.
 */
export async function downloadServerFile(rawUrl, filename = 'attachment', mimeType = '') {
  try {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const rawApiBase = typeof getApiBaseUrl === 'function' ? getApiBaseUrl() : '';
    const backendOrigin = rawApiBase
      ? rawApiBase.replace(/\/api\/v1\/?$/, '')
      : typeof window !== 'undefined'
      ? window.location.origin
      : '';
    const trimmed = rawUrl.trim();
    const fullUrl = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `${backendOrigin}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
    const safeFilename = ensureExtension(filename, mimeType, fullUrl);
    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('accessToken') || localStorage.getItem('access_token') || ''
        : '';

    // 1. Native Android DownloadManager (APK v1.3.0+)
    if (EduConnectDownload && hasNativeDownloadPlugin()) {
      const targetUrl =
        token && !fullUrl.includes('token=') && /^\/(uploads\/|api\/v1\/videos\/|api\/v1\/school-meetings\/)/i.test(trimmed)
          ? `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
          : fullUrl;
      const result = await EduConnectDownload.downloadUrl({
        url: targetUrl,
        filename: safeFilename,
        mimeType: mimeType || '',
        authToken: token,
      });
      return Boolean(result?.ok);
    }

    // 2. Native Capacitor APK without EduConnectDownload (older APK <= 1.2.0)
    if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
      const mediaDownloadUrl =
        token && !fullUrl.includes('token=')
          ? `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
          : fullUrl;
      const opened = window.open(mediaDownloadUrl, '_system');
      if (opened) return true;
      return false;
    }

    // 3. Standard Desktop / Mobile Browser
    const res = await api.get(fullUrl, { responseType: 'blob', timeout: DOWNLOAD_TIMEOUT_MS });
    const blob = res.data;
    const detectedMime = mimeType || blob?.type || 'application/octet-stream';
    return await triggerReliableDownload(blob, ensureExtension(safeFilename, detectedMime, fullUrl), detectedMime);
  } catch (err) {
    console.error('downloadServerFile error:', err);
    return false;
  }
}

/**
 * Reliable file downloader for Desktop Browsers, Mobile Browsers, and Android Capacitor WebView.
 * - On Android APK (v1.3.0+ with EduConnectDownload): writes generated Blobs directly into
 *   the real Downloads/ folder via MediaStore.Downloads (zero re-upload!).
 * - On Desktop browsers: saves via blob: anchor.
 * - Never falsely returns true inside Capacitor WebView when a blob anchor would be ignored.
 */
export async function triggerReliableDownload(data, filename, mimeType = 'application/octet-stream') {
  try {
    const blob = await toDownloadBlob(data, mimeType);
    if (!blob) return false;

    const effectiveMime = mimeType || blob.type || 'application/octet-stream';
    const safeFilename = ensureExtension(filename, effectiveMime);

    // 1. Native Android MediaStore.Downloads saver (APK v1.3.0+)
    if (EduConnectDownload && hasNativeDownloadPlugin()) {
      const base64 = await blobToBase64(blob);
      const result = await EduConnectDownload.saveBase64({
        base64,
        filename: safeFilename,
        mimeType: effectiveMime,
      });
      return Boolean(result?.ok);
    }

    // 2. Older mobile/Capacitor WebView relay fallback (never fakes success on ignored blob: clicks)
    if (isMobileOrNativeWebView()) {
      const isNative = Boolean(typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.());
      try {
        const formData = new FormData();
        formData.append('file', blob, safeFilename);
        formData.append('filename', safeFilename);

        const res = await api.post('/upload/temp-download', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: UPLOAD_TIMEOUT_MS,
        });

        const downloadPath = res.data?.data?.downloadPath;
        if (downloadPath) {
          const rawApiBase = typeof getApiBaseUrl === 'function' ? getApiBaseUrl() : '';
          const backendOrigin = rawApiBase
            ? rawApiBase.replace(/\/api\/v1\/?$/, '')
            : window.location.origin;
          const fullDownloadUrl = `${backendOrigin}${downloadPath}`;

          const opened = window.open(fullDownloadUrl, isNative ? '_system' : '_blank', 'noopener,noreferrer');
          if (opened) return true;
          if (!isNative) {
            const link = document.createElement('a');
            link.href = fullDownloadUrl;
            link.download = safeFilename;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            setTimeout(() => {
              try {
                if (link.parentNode) document.body.removeChild(link);
              } catch (_) {}
            }, 2500);
            return true;
          }
          return false;
        }
      } catch (relayErr) {
        console.warn('HTTPS temp-download relay failed:', relayErr);
        if (isNative) return false;
      }
      if (isNative) return false;
    }

    // 3. Desktop browser blob download
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = safeFilename;
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        if (a.parentNode) document.body.removeChild(a);
        URL.revokeObjectURL(blobUrl);
      } catch (_) {}
    }, 60000);
    return true;
  } catch (err) {
    console.error('triggerReliableDownload error:', err);
    return false;
  }
}

/**
 * Shares a generated Blob file via Web Share API when supported (Android/iOS share sheet),
 * or falls back cleanly to downloading the file via triggerReliableDownload.
 */
export async function shareOrDownloadBlob(blob, filename, mimeType, title = '', text = '') {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      const file = new File([blob], filename, { type: mimeType || blob.type || 'application/octet-stream' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: title || filename,
          text: text || title || filename,
        });
        return { shared: true, downloaded: false };
      }
    }
  } catch (shareErr) {
    if (shareErr?.name === 'AbortError') {
      return { shared: false, cancelled: true, downloaded: false };
    }
    console.warn('Web Share API unavailable or failed, falling back to file download:', shareErr);
  }

  const downloaded = await triggerReliableDownload(blob, filename, mimeType);
  return { shared: false, downloaded };
}
