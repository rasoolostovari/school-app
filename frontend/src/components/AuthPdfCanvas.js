'use client';

import { useEffect, useRef, useState } from 'react';
import {
  HiOutlineArrowTopRightOnSquare,
  HiOutlineDocumentArrowDown,
  HiOutlineDocumentText,
  HiOutlineEye,
  HiOutlineMagnifyingGlassMinus,
  HiOutlineMagnifyingGlassPlus,
} from 'react-icons/hi2';
import toast from 'react-hot-toast';
import api, { DOWNLOAD_TIMEOUT_MS } from '../lib/api';
import { isMobileOrNativeWebView, openNativePdfViewer } from '../utils/mobileDownload';

function loadPdfJsLib() {
  if (typeof window === 'undefined') return Promise.resolve(null);
  const existing = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
  if (existing) {
    if (!existing.GlobalWorkerOptions?.workerSrc) {
      existing.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';
    }
    return Promise.resolve(existing);
  }
  return new Promise((resolve, reject) => {
    let script = document.querySelector('script[data-pdfjs="true"]');
    if (!script) {
      script = document.createElement('script');
      script.setAttribute('data-pdfjs', 'true');
      script.src = '/pdf.js';
      document.head.appendChild(script);
    }
    const getLib = () => {
      const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
      if (lib) {
        lib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';
        return lib;
      }
      return null;
    };
    const ready = getLib();
    if (ready) {
      resolve(ready);
      return;
    }
    script.addEventListener('load', () => {
      const lib = getLib();
      if (lib) resolve(lib);
      else reject(new Error('خطا در بارگذاری موتور نمایش PDF'));
    });
    script.addEventListener('error', () => reject(new Error('خطا در بارگذاری اسکریپت PDF')));
  });
}

/**
 * Displays an authenticated PDF file WITHOUT garbled canvas re-rendering whenever possible:
 * - On Desktop browsers: renders the RAW PDF via the browser's native vector PDF engine (<object>/<embed>).
 * - On Android Capacitor WebView: offers one-tap native OS PDF Viewer (Intent.ACTION_VIEW with FileProvider)
 *   so Persian fonts, ligatures, and layout match the original file 100%, with an optional PDF.js canvas fallback
 *   backed by bundled CMaps (/pdfjs/cmaps/) and standard fonts (/pdfjs/standard_fonts/).
 */
export default function AuthPdfCanvas({ resolvedUrl, filename = 'document.pdf', onDownload, maxHeight = '65vh' }) {
  const canvasWrapRef = useRef(null);
  const renderTaskRef = useRef(null);
  const isMobile = typeof window !== 'undefined' ? isMobileOrNativeWebView() : false;

  const [mode, setMode] = useState(isMobile ? 'native_prompt' : 'native_embed'); // 'native_embed' | 'native_prompt' | 'canvas'
  const [blobUrl, setBlobUrl] = useState('');
  const [pdfBytes, setPdfBytes] = useState(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loadingPdf, setLoadingPdf] = useState(!isMobile);
  const [renderingPage, setRenderingPage] = useState(false);
  const [openingNative, setOpeningNative] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    let createdUrl = '';

    if (!resolvedUrl) {
      setErrorMsg('آدرس فایل PDF معتبر نیست');
      setLoadingPdf(false);
      return undefined;
    }

    setErrorMsg('');
    setPageNum(1);
    setZoom(1);
    setPdfDoc(null);
    setBlobUrl('');
    setPdfBytes(null);

    if (mode === 'native_prompt') {
      setLoadingPdf(false);
      return undefined;
    }

    setLoadingPdf(true);
    (async () => {
      try {
        const res = await api.get(resolvedUrl, {
          responseType: 'arraybuffer',
          baseURL: '',
          timeout: DOWNLOAD_TIMEOUT_MS,
        });
        if (cancelled) return;
        const bytes = new Uint8Array(res.data);
        setPdfBytes(bytes);

        if (mode === 'native_embed') {
          createdUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
          setBlobUrl(createdUrl);
          setLoadingPdf(false);
          return;
        }

        const pdfjs = await loadPdfJsLib();
        if (!pdfjs || cancelled) return;
        const loadingTask = pdfjs.getDocument({
          data: bytes,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          useSystemFonts: true,
          disableFontFace: false,
          isEvalSupported: false,
          useWorkerFetch: false,
        });
        const doc = await loadingTask.promise;
        if (cancelled) return;
        setPdfDoc(doc);
        setTotalPages(doc.numPages || 1);
        setLoadingPdf(false);
      } catch (err) {
        if (cancelled) return;
        console.error('PDF load error:', err);
        setErrorMsg('امکان بارگذاری فایل PDF وجود ندارد؛ از دکمه باز کردن یا دانلود استفاده کنید.');
        setLoadingPdf(false);
      }
    })();

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [resolvedUrl, mode]);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined' || mode !== 'canvas') return undefined;
    const ro = new ResizeObserver((entries) => {
      const nextW = Math.floor(entries[0]?.contentRect?.width || 0);
      if (nextW > 100) {
        setContainerWidth((prev) => (Math.abs(prev - nextW) > 12 ? nextW : prev));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [pdfDoc, mode]);

  useEffect(() => {
    if (mode !== 'canvas' || !pdfDoc || !canvasWrapRef.current) return undefined;
    let cancelled = false;

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {}
      renderTaskRef.current = null;
    }

    (async () => {
      setRenderingPage(true);
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const rawW = containerWidth || canvasWrapRef.current?.clientWidth || 560;
        const cssWidth = Math.max(240, rawW - 20) * zoom;
        const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
        const renderScale = (cssWidth / baseViewport.width) * dpr;
        const viewport = page.getViewport({ scale: renderScale });
        const displayViewport = page.getViewport({ scale: cssWidth / baseViewport.width });

        const canvas = canvasWrapRef.current?.querySelector('canvas');
        if (!canvas) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        canvas.style.width = `${Math.floor(displayViewport.width)}px`;
        canvas.style.height = `${Math.floor(displayViewport.height)}px`;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) {
          renderTaskRef.current = null;
        }
      } catch (err) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          console.error('PDF render page error:', err);
        }
      } finally {
        if (!cancelled) setRenderingPage(false);
      }
    })();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, pageNum, zoom, containerWidth, mode]);

  const handleOpenNative = async () => {
    setOpeningNative(true);
    const toastId = toast.loading('در حال باز کردن فایل اصلی PDF...');
    const ok = await openNativePdfViewer(resolvedUrl, filename);
    setOpeningNative(false);
    if (ok) {
      toast.dismiss(toastId);
    } else {
      toast.error('خطا در باز کردن PDF؛ می‌توانید فایل را دانلود کنید.', { id: toastId });
    }
  };

  if (mode === 'native_prompt') {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '14px',
          padding: '28px 18px',
          textAlign: 'center',
          background: 'var(--bg-subtle)',
          borderRadius: '14px',
          border: '1px solid var(--border-color)',
          width: '100%',
        }}
      >
        <HiOutlineDocumentText style={{ fontSize: '3rem', color: '#ef4444' }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxWidth: '100%' }}>
          <strong style={{ fontSize: '0.95rem', color: 'var(--text-primary)', wordBreak: 'break-word' }}>
            {filename || 'فایل PDF'}
          </strong>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', lineHeight: 1.6 }}>
            برای نمایش دقیق و بدون بهم‌ریختگی فونت‌های فارسی، فایل اصلی PDF را مستقیماً در نمایشگر سیستم باز کنید.
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center', width: '100%' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ minHeight: '40px', padding: '8px 16px' }}
            disabled={openingNative}
            onClick={handleOpenNative}
          >
            <HiOutlineArrowTopRightOnSquare />
            <span>{openingNative ? 'در حال باز کردن...' : 'باز کردن PDF اصلی (کیفیت کامل)'}</span>
          </button>

          {onDownload && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ minHeight: '40px', padding: '8px 14px' }}
              onClick={onDownload}
            >
              <HiOutlineDocumentArrowDown />
              <span>دانلود PDF</span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ minHeight: '40px', padding: '8px 14px' }}
            onClick={() => setMode('canvas')}
          >
            <HiOutlineEye />
            <span>پیش‌نمایش سریع داخل اپ</span>
          </button>
        </div>
      </div>
    );
  }

  if (loadingPdf) {
    return (
      <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
        در حال دریافت فایل اصلی PDF...
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: '0.85rem' }}>
        <p style={{ color: '#ef4444', marginBottom: '10px' }}>{errorMsg}</p>
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleOpenNative}>
            <HiOutlineArrowTopRightOnSquare />
            <span>باز کردن PDF اصلی</span>
          </button>
          {onDownload && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onDownload}>
              <HiOutlineDocumentArrowDown />
              <span>دانلود فایل PDF</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'native_embed' && blobUrl) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            flexWrap: 'wrap',
            padding: '6px 10px',
            background: 'var(--bg-subtle)',
            borderBottom: '1px solid var(--border-color)',
            borderRadius: '10px 10px 0 0',
          }}
        >
          <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
            نمایش اصلی PDF (بدون تغییر فونت و چیدمان)
          </span>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleOpenNative}>
              <HiOutlineArrowTopRightOnSquare />
              <span>تب جدید</span>
            </button>
            {onDownload && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onDownload}>
                <HiOutlineDocumentArrowDown />
                <span>دانلود</span>
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('canvas')}>
              <span>حالت صفحه‌به‌صفحه</span>
            </button>
          </div>
        </div>
        <object
          data={blobUrl}
          type="application/pdf"
          style={{ width: '100%', height: maxHeight, minHeight: '420px', border: 'none', borderRadius: '0 0 10px 10px', background: '#525659' }}
        >
          <iframe
            src={blobUrl}
            title={filename || 'PDF'}
            style={{ width: '100%', height: maxHeight, minHeight: '420px', border: 'none', borderRadius: '0 0 10px 10px' }}
          />
        </object>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap',
          padding: '6px 10px',
          background: 'var(--bg-subtle)',
          borderBottom: '1px solid var(--border-color)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ padding: '4px 8px', minWidth: '30px' }}
            onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
            title="کوچک‌نمایی"
          >
            <HiOutlineMagnifyingGlassMinus />
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ padding: '4px 8px', fontSize: '0.75rem' }}
            onClick={() => setZoom(1)}
            title="اندازه مناسب صفحه"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ padding: '4px 8px', minWidth: '30px' }}
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
            title="بزرگ‌نمایی"
          >
            <HiOutlineMagnifyingGlassPlus />
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ padding: '4px 10px', fontSize: '0.75rem' }}
            onClick={handleOpenNative}
          >
            <HiOutlineArrowTopRightOnSquare />
            <span>باز کردن PDF اصلی</span>
          </button>
        </div>

        {totalPages > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ padding: '4px 10px', fontSize: '0.76rem' }}
              disabled={pageNum <= 1 || renderingPage}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            >
              قبلی
            </button>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
              {pageNum} / {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ padding: '4px 10px', fontSize: '0.76rem' }}
              disabled={pageNum >= totalPages || renderingPage}
              onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
            >
              بعدی
            </button>
          </div>
        )}
      </div>

      <div
        ref={canvasWrapRef}
        dir="ltr"
        style={{
          width: '100%',
          maxHeight,
          overflow: 'auto',
          WebkitOverflowScrolling: 'touch',
          background: '#e2e8f0',
          borderRadius: '0 0 10px 10px',
          padding: '10px',
        }}
      >
        <canvas
          style={{
            display: 'block',
            margin: '0 auto',
            borderRadius: '6px',
            boxShadow: '0 3px 12px rgba(15, 23, 42, 0.16)',
            background: '#ffffff',
          }}
        />
      </div>
    </div>
  );
}
