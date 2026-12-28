'use client';

import { useEffect, useRef, useState } from 'react';
import {
  HiOutlineDocumentArrowDown,
  HiOutlineMagnifyingGlassMinus,
  HiOutlineMagnifyingGlassPlus,
} from 'react-icons/hi2';
import api, { DOWNLOAD_TIMEOUT_MS } from '../lib/api';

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
 * Renders an authenticated PDF URL onto crisp, responsive <canvas> pages using PDF.js.
 * Features render-task cancellation (prevents overlapping/garbled redraws), container resize
 * tracking, and zoom controls for comfortable reading on Android Capacitor WebView & Desktop.
 */
export default function AuthPdfCanvas({ resolvedUrl, onDownload, maxHeight = '65vh' }) {
  const canvasWrapRef = useRef(null);
  const renderTaskRef = useRef(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [renderingPage, setRenderingPage] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    if (!resolvedUrl) {
      setErrorMsg('آدرس فایل PDF معتبر نیست');
      setLoadingPdf(false);
      return;
    }
    setLoadingPdf(true);
    setErrorMsg('');
    setPageNum(1);
    setZoom(1);
    setPdfDoc(null);

    (async () => {
      try {
        const res = await api.get(resolvedUrl, {
          responseType: 'arraybuffer',
          baseURL: '',
          timeout: DOWNLOAD_TIMEOUT_MS,
        });
        if (cancelled) return;
        const pdfjs = await loadPdfJsLib();
        if (!pdfjs || cancelled) return;
        const loadingTask = pdfjs.getDocument({
          data: new Uint8Array(res.data),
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
        console.error('PDF preview load error:', err);
        setErrorMsg('امکان بارگذاری پیش‌نمایش PDF وجود ندارد؛ از دکمه دانلود فایل استفاده کنید.');
        setLoadingPdf(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resolvedUrl]);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const nextW = Math.floor(entries[0]?.contentRect?.width || 0);
      if (nextW > 100) {
        setContainerWidth((prev) => (Math.abs(prev - nextW) > 12 ? nextW : prev));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [pdfDoc]);

  useEffect(() => {
    let cancelled = false;
    if (!pdfDoc || !canvasWrapRef.current) return;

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
  }, [pdfDoc, pageNum, zoom, containerWidth]);

  if (loadingPdf) {
    return (
      <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
        در حال بارگذاری و رندر صفحات PDF...
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: '0.85rem' }}>
        <p style={{ color: '#ef4444', marginBottom: '10px' }}>{errorMsg}</p>
        {onDownload && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onDownload}>
            <HiOutlineDocumentArrowDown />
            <span>دانلود فایل PDF</span>
          </button>
        )}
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
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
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
