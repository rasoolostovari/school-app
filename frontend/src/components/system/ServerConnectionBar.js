'use client';

import { useState, useEffect } from 'react';
import {
  HiOutlineArrowPath,
  HiOutlineShieldCheck,
  HiOutlineCog6Tooth,
} from 'react-icons/hi2';
import {
  getApiBaseUrl,
  setApiBaseUrl,
  probeServer,
  resetToDefaultWifi,
} from '@/lib/api';
import { reconnectSocket } from '@/lib/socket';
import toast from 'react-hot-toast';
import styles from './ServerConnectionBar.module.css';

export default function ServerConnectionBar({ onConnected }) {
  const [status, setStatus] = useState('checking'); // 'checking' | 'online' | 'offline'
  const [pingMs, setPingMs] = useState(null);
  const [showConfig, setShowConfig] = useState(false);
  const [customUrlInput, setCustomUrlInput] = useState('');

  const checkCurrentServer = async (targetUrl, silent = true) => {
    const urlToTest = targetUrl || getApiBaseUrl();
    setStatus('checking');
    const t0 = Date.now();
    const res = await probeServer(urlToTest, 4000);
    if (res && res.success) {
      setPingMs(Date.now() - t0);
      setStatus('online');
      setCustomUrlInput(res.url);
      if (!silent) {
        try {
          if (localStorage.getItem('accessToken')) reconnectSocket();
        } catch {}
        toast.success('اتصال امن به هسته مرکزی ادوکانکت برقرار است');
      }
      onConnected?.(res.url);
      return true;
    }

    if (typeof window !== 'undefined' && !targetUrl) {
      const sameOrigin = `${window.location.origin}/api/v1`;
      if (urlToTest !== sameOrigin) {
        const fallbackRes = await probeServer(sameOrigin, 3500);
        if (fallbackRes && fallbackRes.success) {
          resetToDefaultWifi();
          setPingMs(Date.now() - t0);
          setStatus('online');
          setCustomUrlInput(fallbackRes.url);
          onConnected?.(fallbackRes.url);
          return true;
        }
      }
    }

    setStatus('offline');
    if (!silent) {
      toast.error('عدم پاسخگویی سرور؛ لطفاً آدرس سرور را بررسی نمایید');
    }
    return false;
  };

  useEffect(() => {
    const activeUrl = getApiBaseUrl();
    setCustomUrlInput(activeUrl);
    checkCurrentServer(activeUrl, true);
  }, []);

  const handleSaveCustomServer = async () => {
    if (!customUrlInput || !customUrlInput.trim()) {
      resetToDefaultWifi();
      const defUrl = getApiBaseUrl();
      setCustomUrlInput(defUrl);
      await checkCurrentServer(defUrl, false);
      setShowConfig(false);
      return;
    }
    const normalized = setApiBaseUrl(customUrlInput.trim());
    setCustomUrlInput(normalized);
    const ok = await checkCurrentServer(normalized, false);
    if (ok) {
      setShowConfig(false);
    }
  };

  const stateClass =
    status === 'online'
      ? styles.statusOnline
      : status === 'checking'
      ? styles.statusChecking
      : styles.statusOffline;

  return (
    <div className={styles.wrapper} dir="rtl">
      <div className={`${styles.statusBar} ${stateClass}`}>
        <div className={styles.statusInfo}>
          <span className={styles.statusDotWrap}>
            {status === 'online' ? (
              <span className={styles.dotOnline} />
            ) : status === 'checking' ? (
              <HiOutlineArrowPath className={styles.spin} style={{ width: 13, height: 13 }} />
            ) : (
              <span className={styles.dotOffline} />
            )}
          </span>

          <span className={styles.statusText}>
            {status === 'online' && (
              <>
                <HiOutlineShieldCheck style={{ width: 14, height: 14, flexShrink: 0 }} />
                <span>متصل به سرور مرکزی</span>
                {pingMs !== null && <span className={styles.pingPill}>{pingMs}ms</span>}
              </>
            )}
            {status === 'checking' && 'در حال اتصال به سرور مرکزی...'}
            {status === 'offline' && 'عدم ارتباط با سرور'}
          </span>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            onClick={() => setShowConfig((prev) => !prev)}
            className={styles.actionBtn}
            title="تنظیم آدرس سرور"
          >
            <HiOutlineCog6Tooth style={{ width: 14, height: 14 }} />
            <span>سرور</span>
          </button>
          <button
            type="button"
            onClick={() => checkCurrentServer(getApiBaseUrl(), false)}
            className={styles.actionBtn}
            title="بررسی مجدد اتصال"
          >
            <HiOutlineArrowPath
              className={status === 'checking' ? styles.spin : ''}
              style={{ width: 14, height: 14 }}
            />
            <span>بروزرسانی</span>
          </button>
        </div>
      </div>

      {(showConfig || status === 'offline') && (
        <div className={styles.configPanel}>
          <input
            type="text"
            dir="ltr"
            value={customUrlInput}
            onChange={(e) => setCustomUrlInput(e.target.value)}
            placeholder="http://192.168.1.100:5000/api/v1"
            className={styles.configInput}
          />
          <div className={styles.configBtns}>
            <button
              type="button"
              onClick={handleSaveCustomServer}
              className={styles.saveBtn}
            >
              ذخیره و اتصال
            </button>
            <button
              type="button"
              onClick={async () => {
                const defUrl = resetToDefaultWifi();
                setCustomUrlInput(defUrl);
                await checkCurrentServer(defUrl, false);
              }}
              className={styles.resetBtn}
            >
              پیش‌فرض
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
