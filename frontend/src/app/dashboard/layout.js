'use client';
import { useEffect, useState, useRef } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { App as CapApp } from '@capacitor/app';
import useAuthStore from '../../stores/authStore';
import Sidebar from '../../components/layout/Sidebar';
import Header from '../../components/layout/Header';
import MobileBottomNav from '../../components/layout/MobileBottomNav';
import MandatoryAnnouncementModal from '../../components/announcements/MandatoryAnnouncementModal';
import AutoUpdateChecker from '../../components/system/AutoUpdateChecker';
import RealtimeSyncBridge from '../../components/system/RealtimeSyncBridge';
import GlobalCallManager from '../../components/communication/GlobalCallManager';
import FeedbackModal from '../../components/common/FeedbackModal';
import PilotModeBanner from '../../components/system/PilotModeBanner';
import BrandLogo from '../../components/ui/BrandLogo';
import api from '../../lib/api';
import { HiOutlineChatBubbleBottomCenterText } from 'react-icons/hi2';
import toast, { Toaster, ToastBar, useToasterStore } from 'react-hot-toast';

/**
 * Forces reliable auto-dismissal of toasts even on Android WebView where sticky
 * touch/hover can pause react-hot-toast's internal timer, and caps visible stack to 2.
 */
function ToastAutoDismisser() {
  const { toasts } = useToasterStore();
  const timersRef = useRef(new Map());

  useEffect(() => {
    const visible = toasts.filter((t) => t.visible && t.type !== 'loading');
    if (visible.length > 2) {
      const extras = visible.slice(0, visible.length - 2);
      extras.forEach((extra) => toast.dismiss(extra.id));
    }

    const activeIds = new Set(toasts.map((t) => t.id));
    timersRef.current.forEach((timerId, id) => {
      if (!activeIds.has(id)) {
        clearTimeout(timerId);
        timersRef.current.delete(id);
      }
    });

    for (const t of visible) {
      if (!timersRef.current.has(t.id)) {
        const ms = Math.min(Math.max(Number(t.duration) || 2800, 1200), 4200);
        const timerId = setTimeout(() => {
          toast.dismiss(t.id);
          timersRef.current.delete(t.id);
        }, ms);
        timersRef.current.set(t.id, timerId);
      }
    }
  }, [toasts]);

  useEffect(() => {
    const map = timersRef.current;
    return () => {
      map.forEach((timerId) => clearTimeout(timerId));
      map.clear();
    };
  }, []);

  return null;
}

export default function DashboardLayout({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated, isLoading, initialize } = useAuthStore();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [pilotStatus, setPilotStatus] = useState(null);

  const pathnameRef = useRef(pathname);
  const isMobileMenuOpenRef = useRef(isMobileMenuOpen);
  const navStackRef = useRef(['/dashboard']);
  const lastBackTimeRef = useRef(0);

  useEffect(() => {
    initialize();
  }, []);

  useEffect(() => {
    let active = true;
    api
      .get('/system/pilot-status')
      .then((res) => {
        if (active && res?.data?.success) {
          setPilotStatus(res.data.data || null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onOpenFeedback = () => setIsFeedbackOpen(true);
    window.addEventListener('educonnect:open_feedback_modal', onOpenFeedback);
    return () => window.removeEventListener('educonnect:open_feedback_modal', onOpenFeedback);
  }, []);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/login/');
    }
  }, [isLoading, isAuthenticated]);

  // Track route changes and close mobile drawer
  useEffect(() => {
    setIsMobileMenuOpen(false);
    pathnameRef.current = pathname;

    if (pathname) {
      const cleanPath = pathname.replace(/\/+$/, '') || '/';
      const stack = navStackRef.current;
      const currentTop = stack[stack.length - 1];

      if (cleanPath !== currentTop) {
        // If user navigated backwards to previous item, pop top
        if (stack.length > 1 && stack[stack.length - 2] === cleanPath) {
          stack.pop();
        } else {
          stack.push(cleanPath);
        }
      }
    }
  }, [pathname]);

  useEffect(() => {
    isMobileMenuOpenRef.current = isMobileMenuOpen;
  }, [isMobileMenuOpen]);

  // Handle Android Hardware Back Button (Persistent listener across all pages)
  useEffect(() => {
    let removeListener = null;

    const initBackButton = async () => {
      try {
        const listener = await CapApp.addListener('backButton', () => {
          // 1. If mobile navigation drawer is open, close it
          if (isMobileMenuOpenRef.current) {
            setIsMobileMenuOpen(false);
            return;
          }

          // 2. If any custom select sheet or modal / popup dialog is open, close it first
          const customSelectClose = document.querySelector('[data-custom-select-close="true"]');
          if (customSelectClose) {
            customSelectClose.click();
            return;
          }

          const modalCloseBtn = document.querySelector(
            '[class*="modalBackdrop"] button[class*="closeBtn"], [class*="modalBackdrop"] button[class*="close"], [class*="modalOverlay"] button[class*="close"]'
          );
          if (modalCloseBtn) {
            modalCloseBtn.click();
            return;
          }

          const modalBackdrop = document.querySelector('[class*="modalBackdrop"], [class*="modalOverlay"]');
          if (modalBackdrop) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
            return;
          }

          // 3. Check current route
          const currentPath = (pathnameRef.current || window.location.pathname || '').replace(/\/+$/, '') || '/';
          const isMainDashboard = currentPath === '/dashboard' || currentPath === '' || currentPath === '/';

          if (!isMainDashboard) {
            // User is on a sub-route (e.g. /dashboard/assignments, /dashboard/videos, /dashboard/classes/...)
            // Navigate back to the previous screen in history
            const stack = navStackRef.current;
            if (stack.length > 1) {
              stack.pop(); // remove current page
              const prevPath = stack[stack.length - 1] || '/dashboard/';
              router.push(prevPath.endsWith('/') ? prevPath : `${prevPath}/`);
            } else {
              // Fallback to main dashboard if stack is shallow
              router.push('/dashboard/');
            }
            return;
          }

          // 4. On main dashboard home: require double tap within 2 seconds to exit
          const now = Date.now();
          if (now - lastBackTimeRef.current < 2000) {
            CapApp.exitApp();
          } else {
            lastBackTimeRef.current = now;
            toast('برای خروج از برنامه، مجدداً دکمه بازگشت را بزنید', {
              icon: '🚪',
              duration: 2000,
              id: 'exit-app-confirm',
            });
          }
        });

        removeListener = () => listener.remove();
      } catch (e) {
        // Not running in Capacitor Android environment
      }
    };

    initBackButton();

    return () => {
      if (removeListener) removeListener();
    };
  }, []);

  if (isLoading) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100dvh',
          background: 'var(--bg-body)',
          gap: '16px',
        }}
      >
        <div style={{ filter: 'drop-shadow(0 10px 22px rgba(19, 17, 56, 0.25))' }}>
          <BrandLogo size={58} />
        </div>
        <div className="spinner" style={{ width: 28, height: 28 }}></div>
        <p style={{ color: 'var(--text-tertiary)', fontSize: '0.86rem', fontWeight: 600 }}>در حال بارگذاری سامانه هوشمند ادوکانکت...</p>
      </div>
    );
  }

  if (!isAuthenticated) return null;

  const isLiveRoom = pathname?.includes('/live');
  const isMessagesPage = pathname?.startsWith('/dashboard/messages');
  const isRecordPage = pathname?.startsWith('/dashboard/record');
  const isMeetingPage = pathname?.startsWith('/dashboard/school-meetings');
  const showFloatingFeedback = !isLiveRoom && !isMessagesPage && !isRecordPage && !isMeetingPage;

  return (
    <div className="app-layout">
      <ToastAutoDismisser />
      <Toaster
        position="top-center"
        reverseOrder={false}
        gutter={8}
        containerStyle={{
          top: 72,
          zIndex: 999999,
          pointerEvents: 'none',
        }}
        toastOptions={{
          duration: 2800,
          error: {
            duration: 3400,
            iconTheme: {
              primary: '#ef4444',
              secondary: '#ffffff',
            },
          },
          success: {
            duration: 2200,
            iconTheme: {
              primary: '#10b981',
              secondary: '#ffffff',
            },
          },
          style: {
            background: 'var(--bg-card, #1e293b)',
            color: 'var(--text-primary, #f8fafc)',
            border: '1px solid var(--border-color, rgba(255,255,255,0.1))',
            backdropFilter: 'blur(16px)',
            borderRadius: 'var(--radius-xl, 12px)',
            fontFamily: 'var(--font-fa, inherit)',
            boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.3), 0 8px 10px -6px rgba(0, 0, 0, 0.3)',
            cursor: 'pointer',
            pointerEvents: 'auto',
            padding: '9px 14px',
            fontSize: '0.84rem',
            maxWidth: 'min(400px, calc(100vw - 24px))',
          },
        }}
      >
        {(t) => (
          <ToastBar
            toast={t}
            style={{
              ...t.style,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            {({ icon, message }) => (
              <div
                onClick={() => toast.dismiss(t.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  width: '100%',
                  cursor: 'pointer',
                }}
                title="برای بستن اعلان کلیک کنید"
              >
                {icon}
                <div style={{ flex: 1, textAlign: 'right' }}>{message}</div>
                {t.type !== 'loading' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toast.dismiss(t.id);
                    }}
                    style={{
                      background: 'rgba(255,255,255,0.12)',
                      border: 'none',
                      borderRadius: '50%',
                      width: '22px',
                      height: '22px',
                      color: 'inherit',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '11px',
                      opacity: 0.8,
                      marginRight: 'auto',
                      marginLeft: '4px',
                      flexShrink: 0,
                    }}
                    title="بستن"
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
          </ToastBar>
        )}
      </Toaster>
      {!isLiveRoom && <MandatoryAnnouncementModal />}
      <RealtimeSyncBridge />
      <GlobalCallManager />
      <AutoUpdateChecker />
      {!isLiveRoom && (
        <Sidebar
          isOpen={isMobileMenuOpen}
          onClose={() => setIsMobileMenuOpen(false)}
        />
      )}
      <div className="main-content" style={isLiveRoom ? { padding: 0, margin: 0 } : undefined}>
        {!isLiveRoom && (
          <Header
            onToggleMobileMenu={() => setIsMobileMenuOpen((prev) => !prev)}
            isMobileMenuOpen={isMobileMenuOpen}
          />
        )}
        <main className={isLiveRoom ? undefined : `content-inner${isMessagesPage ? ' content-inner-messages' : ''}`} style={isLiveRoom ? { padding: 0, margin: 0, width: '100vw', height: '100vh' } : undefined}>
          {!isLiveRoom && !isMessagesPage && pilotStatus?.enabled && (
            <PilotModeBanner
              pilotStatus={pilotStatus}
              onOpenFeedback={() => setIsFeedbackOpen(true)}
            />
          )}
          {children}
        </main>
      </div>
      {showFloatingFeedback && (
        <button
          type="button"
          onClick={() => setIsFeedbackOpen(true)}
          aria-label="ارسال بازخورد"
          title="ارسال بازخورد و گزارش مشکل"
          data-testid="floating-feedback-btn"
          style={{
            position: 'fixed',
            left: '16px',
            bottom: 'calc(80px + env(safe-area-inset-bottom, 0px))',
            zIndex: 820,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '9px 13px',
            borderRadius: '999px',
            border: '1px solid rgba(255,255,255,0.22)',
            background: 'linear-gradient(135deg, #4f46e5, #6366f1)',
            color: '#ffffff',
            fontSize: '0.78rem',
            fontWeight: 800,
            boxShadow: '0 8px 24px rgba(79, 70, 229, 0.35)',
            cursor: 'pointer',
          }}
        >
          <HiOutlineChatBubbleBottomCenterText style={{ fontSize: '1.05rem' }} />
          <span>بازخورد</span>
        </button>
      )}
      <FeedbackModal isOpen={isFeedbackOpen} onClose={() => setIsFeedbackOpen(false)} />
      {!isLiveRoom && (
        <MobileBottomNav
          onOpenMenu={() => setIsMobileMenuOpen((prev) => !prev)}
          onCloseMenu={() => setIsMobileMenuOpen(false)}
        />
      )}
    </div>
  );
}
