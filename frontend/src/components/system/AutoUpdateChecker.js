'use client';

import { useState, useEffect, useCallback } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import api, { autoDetectServer, getApiBaseUrl } from '../../lib/api';
import toast from 'react-hot-toast';
import { HiOutlineArrowPath, HiOutlineArrowDownTray, HiOutlineSparkles } from 'react-icons/hi2';

const EduConnectOta = Capacitor.isNativePlatform() ? registerPlugin('EduConnectOta') : null;

export default function AutoUpdateChecker() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [remoteInfo, setRemoteInfo] = useState(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [isCustomBundle, setIsCustomBundle] = useState(false);

  const isNative = typeof window !== 'undefined' && Capacitor.isNativePlatform() && Boolean(EduConnectOta);

  const checkUpdate = useCallback(async (manual = false) => {
    try {
      let currentBuild = typeof window !== 'undefined' ? localStorage.getItem('educonnect_active_build') : '';
      if (isNative) {
        try {
          const st = await EduConnectOta.getStatus();
          if (st?.currentBuild) {
            currentBuild = st.currentBuild;
          } else {
            // Read the baked build hash of this APK (if present) so fresh installs don't prompt on identical server build
            try {
              const localRes = await fetch('/ota-manifest.json', { cache: 'no-store' });
              if (localRes.ok) {
                const localManifest = await localRes.json();
                if (localManifest?.build) currentBuild = String(localManifest.build);
              }
            } catch {}
          }
          setIsCustomBundle(Boolean(st?.isCustomBundle));
          if (st?.rolledBack) {
            toast('نسخه OTA قبلی بارگذاری نشد و اپ به صورت خودکار به نسخه پایدار بازگشت.', { icon: '🛡️' });
          }
        } catch {}
      }

      let res = null;
      try {
        res = await api.get('/system/app-version', { timeout: 10000 });
      } catch {
        const detected = await autoDetectServer();
        if (detected.success && detected.data) {
          res = { data: detected.data };
        }
      }

      if (res?.data?.success && res.data.build) {
        const remoteBuild = String(res.data.build);
        const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
        const isAuthRoute = /^\/(login|register|register-school)(\/|$)/.test(pathname);

        // On first run inside web browser, initialize baseline to current server build.
        if (!isNative && !currentBuild) {
          localStorage.setItem('educonnect_active_build', remoteBuild);
          if (manual) {
            toast.success(`سامانه کاملاً به‌روز است (${remoteBuild.substring(0, 7)}) ✅`);
          }
          return;
        }

        // On native APK, if no OTA bundle has been applied yet, compare against saved build
        // so users can pull the newest server bundle immediately when the server differs.
        if (remoteBuild !== currentBuild) {
          setRemoteInfo(res.data);
          if (manual || !isAuthRoute) {
            setUpdateAvailable(true);
            setDismissed(false);
          }
          if (manual) {
            toast.success(`نسخه جدید (${remoteBuild.substring(0, 7)}) آماده دریافت OTA است! 🚀`);
          }
        } else if (manual) {
          toast.success(`سامانه کاملاً به‌روز است (${remoteBuild.substring(0, 7)}) ✅`);
        }
      } else if (manual) {
        toast.error('پاسخی از سرور دریافت نشد. لطفاً اتصال اینترنت یا سرور را بررسی کنید.');
      }
    } catch {
      if (manual) {
        toast.error('خطا در بررسی نسخه جدید سرور');
      }
    }
  }, [isNative]);

  useEffect(() => {
    // Confirm the current native bundle booted cleanly (cancels auto-rollback watchdog)
    let readyTimer = null;
    if (isNative) {
      readyTimer = setTimeout(() => {
        EduConnectOta.markReady().catch(() => {});
      }, 2500);
    }

    const checkTimer = setTimeout(() => {
      checkUpdate(false);
    }, 3000);

    const handleManualCheck = () => checkUpdate(true);
    window.addEventListener('educonnect_check_update', handleManualCheck);

    return () => {
      if (readyTimer) clearTimeout(readyTimer);
      clearTimeout(checkTimer);
      window.removeEventListener('educonnect_check_update', handleManualCheck);
    };
  }, [checkUpdate, isNative]);

  const handleApplyUpdate = async () => {
    if (!remoteInfo?.build) return;
    setIsUpdating(true);
    const toastId = toast.loading(
      isNative
        ? 'در حال دانلود، بررسی امضا (SHA-256) و نصب بسته OTA...'
        : 'در حال پاکسازی کش و بارگذاری نسخه جدید...',
      { id: 'ota-update' }
    );

    try {
      if (isNative && remoteInfo.ota_ready) {
        const currentBase = getApiBaseUrl() || '';
        const cleanOrigin = currentBase.replace(/\/api\/v1\/?$/, '');
        const absUrl = (u) => (u && u.startsWith('http') ? u : `${cleanOrigin}${u || ''}`);

        // Prefer lightweight Delta OTA (only downloads changed files); fall back cleanly to full zip on older APKs
        let appliedDelta = false;
        if (remoteInfo.delta_ready && remoteInfo.ota_manifest_url && remoteInfo.ota_delta_url) {
          try {
            const result = await EduConnectOta.deltaUpdate({
              manifestUrl: absUrl(remoteInfo.ota_manifest_url),
              deltaUrl: absUrl(remoteInfo.ota_delta_url),
              build: remoteInfo.build,
            });
            appliedDelta = true;
            localStorage.setItem('educonnect_active_build', remoteInfo.build);
            const kb = Math.max(1, Math.round((result?.downloadedBytes || 0) / 1024));
            const sizeText = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
            toast.success(
              result?.downloadedFiles > 0
                ? `آپدیت هوشمند اعمال شد! (${sizeText} دانلود، ${result.reusedFiles || 0} فایل از حافظه)`
                : 'تمام فایل‌ها با نسخه سرور یکی بودند و به‌روز شدند ✅',
              { id: 'ota-update', duration: 5000 }
            );
            setUpdateAvailable(false);
            setIsUpdating(false);
            return;
          } catch (deltaErr) {
            const msg = String(deltaErr?.message || '');
            // Older APK without deltaUpdate plugin method, or transient delta error → try full zip fallback
            if (!remoteInfo.ota_bundle_url) throw deltaErr;
            console.warn('Delta OTA fallback to full bundle:', msg);
          }
        }

        if (!appliedDelta && remoteInfo.ota_bundle_url) {
          await EduConnectOta.downloadAndApply({
            url: absUrl(remoteInfo.ota_bundle_url),
            build: remoteInfo.build,
            sha256: remoteInfo.sha256 || '',
          });

          localStorage.setItem('educonnect_active_build', remoteInfo.build);
          toast.success('بسته OTA با موفقیت نصب شد! در حال بازنشانی...', { id: 'ota-update' });
          setUpdateAvailable(false);
          setIsUpdating(false);
          return;
        }
      }

      if (isNative && !remoteInfo.ota_ready) {
        toast.error('بسته OTA روی سرور آماده نیست؛ لطفاً نسخه APK جدید را دانلود کنید.', { id: 'ota-update' });
        setIsUpdating(false);
        return;
      }

      // Regular web browser: clear SW / CacheStorage and hard reload from live server
      localStorage.setItem('educonnect_active_build', remoteInfo.build);
      if (typeof window !== 'undefined' && 'caches' in window) {
        try {
          const cacheKeys = await caches.keys();
          await Promise.all(cacheKeys.map((key) => caches.delete(key)));
        } catch {}
      }
      toast.success('در حال بارگذاری نسخه جدید از سرور...', { id: 'ota-update' });
      setTimeout(() => {
        window.location.reload();
      }, 600);
    } catch (err) {
      toast.error(err?.message || 'خطا در دانلود یا اعمال به‌روزرسانی OTA', { id: 'ota-update' });
      setIsUpdating(false);
    }
  };

  const handleDownloadApk = () => {
    const currentBase = getApiBaseUrl() || '';
    const clean = currentBase.replace(/\/api\/v1\/?$/, '');
    const downloadUrl = remoteInfo?.apk_download_url
      ? (remoteInfo.apk_download_url.startsWith('http') ? remoteInfo.apk_download_url : `${clean}${remoteInfo.apk_download_url}`)
      : `${clean}/api/v1/system/download-apk`;

    if (downloadUrl.startsWith('http')) {
      toast.success('در حال شروع دانلود فایل نصبی جدید...');
      window.open(downloadUrl, '_system');
    } else {
      toast.error('آدرس دانلود از سرور دریافت نشد');
    }
  };

  const handleRollback = async () => {
    if (!isNative) return;
    try {
      await EduConnectOta.rollback();
      localStorage.removeItem('educonnect_active_build');
      toast.success('اپ به نسخه پایه داخل APK بازگشت.');
    } catch {
      toast.error('خطا در بازگشت به نسخه قبلی');
    }
  };

  if (!updateAvailable || dismissed) return null;

  return (
    <div
      style={{
        position: 'fixed',
        bottom: '84px',
        left: '16px',
        zIndex: 9999,
        width: 'min(370px, calc(100vw - 32px))',
        background: 'linear-gradient(145deg, rgba(15, 23, 42, 0.97) 0%, rgba(30, 27, 75, 0.97) 100%)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        border: '1px solid rgba(129, 140, 248, 0.5)',
        boxShadow: '0 20px 44px rgba(0, 0, 0, 0.5), 0 0 24px rgba(79, 70, 229, 0.3)',
        borderRadius: '22px',
        padding: '16px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <div
          style={{
            width: '38px',
            height: '38px',
            borderRadius: '12px',
            background: 'linear-gradient(135deg, #4f46e5, #0ea5e9)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#fff',
            fontSize: '1.2rem',
            flexShrink: 0,
          }}
        >
          <HiOutlineSparkles />
        </div>
        <div style={{ minWidth: 0 }}>
          <h4 style={{ margin: 0, fontSize: '0.94rem', fontWeight: 800, color: '#fff' }}>
            به‌روزرسانی جدید سرور آماده است
          </h4>
          <span style={{ fontSize: '0.75rem', color: '#cbd5e1' }}>
            نسخه {remoteInfo?.build?.substring(0, 7) || 'جدید'}
            {remoteInfo?.delta_ready
              ? ' • آپدیت هوشمند (فقط تغییرات)'
              : remoteInfo?.size
                ? ` • ${(remoteInfo.size / (1024 * 1024)).toFixed(1)} MB`
                : ''}
          </span>
        </div>
      </div>

      {remoteInfo?.commit_message && (
        <div
          style={{
            fontSize: '0.8rem',
            color: '#e2e8f0',
            background: 'rgba(255,255,255,0.06)',
            padding: '8px 12px',
            borderRadius: '10px',
            borderRight: '3px solid #38bdf8',
          }}
        >
          {remoteInfo.commit_message}
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={handleApplyUpdate}
          disabled={isUpdating}
          style={{
            flex: 1,
            minWidth: '130px',
            background: 'linear-gradient(135deg, #4f46e5, #0ea5e9)',
            color: '#fff',
            border: 'none',
            borderRadius: '12px',
            padding: '10px 14px',
            fontWeight: 700,
            fontSize: '0.82rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
          }}
        >
          <HiOutlineArrowPath className={isUpdating ? 'spin' : ''} style={{ fontSize: '1.1rem' }} />
          {isUpdating ? 'در حال نصب...' : 'دریافت و نصب OTA'}
        </button>

        <button
          type="button"
          onClick={handleDownloadApk}
          style={{
            background: 'linear-gradient(135deg, #10b981, #059669)',
            color: '#fff',
            border: 'none',
            borderRadius: '12px',
            padding: '10px 12px',
            fontWeight: 700,
            fontSize: '0.78rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
          }}
        >
          <HiOutlineArrowDownTray style={{ fontSize: '1.05rem' }} />
          APK
        </button>

        {isNative && isCustomBundle && (
          <button
            type="button"
            onClick={handleRollback}
            style={{
              background: 'rgba(244, 63, 94, 0.16)',
              color: '#fda4af',
              border: '1px solid rgba(244, 63, 94, 0.35)',
              borderRadius: '12px',
              padding: '10px 10px',
              fontSize: '0.75rem',
              cursor: 'pointer',
            }}
          >
            بازگشت
          </button>
        )}

        <button
          type="button"
          onClick={() => setDismissed(true)}
          style={{
            background: 'rgba(255,255,255,0.08)',
            color: '#cbd5e1',
            border: 'none',
            borderRadius: '12px',
            padding: '10px 12px',
            fontSize: '0.8rem',
            cursor: 'pointer',
          }}
        >
          بعداً
        </button>
      </div>
    </div>
  );
}
