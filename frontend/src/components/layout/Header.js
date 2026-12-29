'use client';
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useAuthStore } from '../../stores/authStore';
import api from '@/lib/api';
import { useRealtimeSync } from '@/lib/useRealtimeSync';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import {
  HiOutlineMagnifyingGlass,
  HiOutlineBell,
  HiOutlineMoon,
  HiOutlineSun,
  HiOutlineSparkles,
  HiOutlineCalendar,
  HiOutlineClock,
  HiOutlineXMark,
  HiOutlineDocumentDuplicate,
  HiOutlineBars3,
  HiOutlineArrowUturnRight,
  HiOutlineArrowRight,
  HiOutlineChevronLeft,
} from 'react-icons/hi2';
import styles from './Header.module.css';
import toast from 'react-hot-toast';
import CustomSelect from '../common/CustomSelect';

const QUICK_NAV_ITEMS = [
  { href: '/dashboard/', title: 'میز کار هوشمند (داشبورد)', keywords: 'داشبورد میز کار خانه اصلی dashboard', icon: '🏠' },
  { href: '/dashboard/management/', title: 'اتوماسیون جامع و مدیریت مدرسه', keywords: 'مدیریت ستاد دانش آموز دبیر کلاس ثبت نام', icon: '🏛️' },
  { href: '/dashboard/smart-operations/', title: 'عملیات هوشمند (سیدا، شبا و اسکن OCR)', keywords: 'سیدا sida ocr اسکن کاغذ شبا مهاجرت داده', icon: '🤖' },
  { href: '/dashboard/finance/', title: 'امور مالی، شهریه و درگاه شاپرک', keywords: 'مالی شهریه شاپرک فیش قسط بانک حسابداری', icon: '💳' },
  { href: '/dashboard/class-rosters/', title: 'لیست‌های کلاسی و حضور و غیاب', keywords: 'لیست کلاس حضور غیاب آمار دانش آموزان', icon: '📋' },
  { href: '/dashboard/classes/', title: 'کلاس‌های درس و جلسات آنلاین', keywords: 'کلاس درس ویدیو لایو جلسه', icon: '🎓' },
  { href: '/dashboard/courses/', title: 'انتخاب واحد و دروس ترم', keywords: 'انتخاب واحد درس واحد کارنامه ترم', icon: '🏛️' },
  { href: '/dashboard/report-card/', title: 'کارنامه رسمی و دفتر نمره', keywords: 'کارنامه نمره معدل تراز مستمر پایانی', icon: '📊' },
  { href: '/dashboard/assignments/', title: 'تکالیف و تمرین‌های کلاسی', keywords: 'تکلیف تمرین مشق پروژه تحویل', icon: '📝' },
  { href: '/dashboard/quizzes/', title: 'آزمون‌های آنلاین و بانک سوال', keywords: 'آزمون کوییز تست امتحان سوال', icon: '🧪' },
  { href: '/dashboard/study-planner/', title: 'دفتر برنامه‌ریزی تحصیلی و کنکور', keywords: 'برنامه ریزی مطالعه کنکور هدف ساعت', icon: '📅' },
  { href: '/dashboard/discipline/', title: 'پرونده انضباطی و هدایت تحصیلی', keywords: 'انضباطی مشاوره تاخیر تشویقی غیبت', icon: '🛡️' },
  { href: '/dashboard/schedule/', title: 'برنامه هفتگی و تقویم آموزشی', keywords: 'برنامه هفتگی زنگ ساعت تقویم', icon: '🕒' },
  { href: '/dashboard/messages/', title: 'پیام‌رسان و گفتگوی مستقیم', keywords: 'پیام چت گفتگو اولیا دبیر شورا', icon: '💬' },
  { href: '/dashboard/announcements/', title: 'اطلاعیه‌ها و بخشنامه‌های مدرسه', keywords: 'اطلاعیه بخشنامه خبر اعلان', icon: '📢' },
  { href: '/dashboard/tickets/', title: 'پشتیبانی و تیکت‌های مدرسه', keywords: 'تیکت پشتیبانی درخواست پیگیری', icon: '🎫' },
  { href: '/dashboard/settings/', title: 'تنظیمات حساب و پروفایل کاربری', keywords: 'تنظیمات پروفایل رمز عبور آواتار', icon: '⚙️' },
];

export default function Header({ onToggleMobileMenu }) {
  const router = useRouter();
  const pathname = usePathname() || '';
  const { user } = useAuthStore();

  const isSubPage = pathname && pathname !== '/dashboard' && pathname !== '/dashboard/';

  const getSectionTitle = () => {
    if (pathname.includes('/live')) return 'کلاس پخش زنده';
    if (pathname.includes('/school-meetings')) return 'وبینار و جلسات آنلاین مدرسه';
    if (pathname.startsWith('/dashboard/classes/') && pathname.replace(/\/+$/, '').split('/').length === 4) return 'صفحه اختصاصی کلاس';
    if (pathname.includes('/manage-classes')) return 'مدیریت کلاس‌ها';
    if (pathname.includes('/teachers')) return 'دیتابیس معلمان';
    if (pathname.includes('/class-rosters')) return 'لیست‌های کلاسی';
    if (pathname.includes('/courses')) return 'انتخاب واحد و دروس';
    if (pathname.includes('/classes')) return 'کلاس‌ها و دروس';
    if (pathname.includes('/report-card')) return 'کارنامه‌ها و نمرات';
    if (pathname.includes('/quizzes')) return 'آزمون‌ها و کوییز';
    if (pathname.includes('/assignments')) return 'تکالیف درسی';
    if (pathname.includes('/messages')) return 'پیام‌ها و ارتباطات';
    if (pathname.includes('/attendance')) return 'حضور و غیاب';
    if (pathname.includes('/record')) return 'تخته هوشمند و ضبط';
    if (pathname.includes('/study-planner')) return 'برنامه‌ریزی درسی';
    if (pathname.includes('/videos')) return 'ویدیوها و رسانه';
    if (pathname.includes('/schedule')) return 'برنامه هفتگی';
    if (pathname.includes('/notifications')) return 'اعلان‌های مدرسه';
    if (pathname.includes('/announcements')) return 'اطلاعیه‌ها و بخشنامه‌ها';
    if (pathname.includes('/management')) return 'ستاد مدیریت';
    if (pathname.includes('/smart-operations')) return 'عملیات هوشمند (سیدا و OCR)';
    if (pathname.includes('/finance')) return 'امور مالی و درگاه شاپرک';
    if (pathname.includes('/discipline')) return 'انضباطی و مشاوره';
    if (pathname.includes('/analytics')) return 'تحلیل و آمار مدرسه';
    if (pathname.includes('/teacher-setup')) return 'تنظیمات تدریس';
    if (pathname.includes('/settings')) return 'تنظیمات و حساب';
    if (pathname.includes('/tickets')) return 'پشتیبانی و تیکت‌ها';
    return 'میز کار هوشمند';
  };

  const handleGoBack = () => {
    try {
      if (pathname.includes('/live')) {
        const qId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('classId') : null;
        if (qId) {
          router.push(`/dashboard/classes/1/?classId=${encodeURIComponent(qId)}`);
        } else {
          const parentClassPath = pathname.replace(/\/live\/?$/, '/');
          router.push(parentClassPath);
        }
        return;
      }
      if (pathname.startsWith('/dashboard/classes/') && pathname.replace(/\/+$/, '').split('/').length === 4) {
        router.push('/dashboard/classes/');
        return;
      }
      if (typeof window !== 'undefined' && window.history.length > 2) {
        router.back();
      } else {
        router.push('/dashboard/');
      }
    } catch {
      router.push('/dashboard/');
    }
  };

  const isRealAdmin =
    user?.original_role === 'admin' ||
    user?.original_role === 'manager' ||
    (!user?.original_role && (user?.role === 'admin' || user?.role === 'manager'));
  const [currentTheme, setCurrentTheme] = useState('light');
  const [currentTime, setCurrentTime] = useState('');
  const [currentDate, setCurrentDate] = useState('');
  const [showAiModal, setShowAiModal] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const fetchUnreadNotifications = useCallback(async () => {
    if (!user?.id) return;
    try {
      const { data } = await api.get('/notifications?limit=1');
      setUnreadNotifications(Number(data?.data?.unread_count || 0));
    } catch {}
  }, [user?.id]);

  useEffect(() => {
    fetchUnreadNotifications();
  }, [fetchUnreadNotifications, pathname]);

  useRealtimeSync(
    ['notification:new', 'notification:read', 'notification:read_all', 'socket:reconnected'],
    fetchUnreadNotifications,
    200
  );

  // Command Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef(null);
  const searchWrapRef = useRef(null);

  // AI prompt state
  const [aiTopic, setAiTopic] = useState('');
  const [aiType, setAiType] = useState('quiz');
  const [aiResult, setAiResult] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);

  const filteredNavItems = useMemo(() => {
    const teacherHiddenPaths = [
      '/dashboard/discipline/',
      '/dashboard/schedule/',
      '/dashboard/tickets/',
      '/dashboard/smart-operations/',
    ];
    const baseItems =
      user?.role === 'teacher'
        ? QUICK_NAV_ITEMS.filter((item) => !teacherHiddenPaths.includes(item.href))
        : user?.role === 'parent'
          ? QUICK_NAV_ITEMS.filter((item) => item.href !== '/dashboard/schedule/')
          : QUICK_NAV_ITEMS;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return baseItems.slice(0, 6);
    return baseItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    ).slice(0, 7);
  }, [searchQuery, user?.role]);

  useEffect(() => {
    const theme = document.documentElement.getAttribute('data-theme') || 'light';
    setCurrentTheme(theme);

    const updateDateTime = () => {
      const now = new Date();
      setCurrentDate(
        now.toLocaleDateString('fa-IR', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        })
      );
      setCurrentTime(
        now.toLocaleTimeString('fa-IR', {
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    };

    updateDateTime();
    const timer = setInterval(updateDateTime, 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    const handleClickOutside = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const toggleTheme = () => {
    const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
    setCurrentTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    localStorage.setItem('theme', nextTheme);
    toast.success(nextTheme === 'dark' ? 'حالت شب فعال شد 🌙' : 'حالت روز فعال شد ☀️');
  };

  const handleRoleSwitch = (newRole) => {
    if (!user) return;
    if (!isRealAdmin) {
      toast.error('امکان تغییر نقش برای این حساب کاربری مجاز نمی‌باشد');
      return;
    }
    if (newRole !== 'admin' && newRole !== 'teacher') {
      toast.error('تنها جابجایی بین پنل مدیریت و دبیر امکان‌پذیر است');
      return;
    }

    const originalRole = user.original_role || 'admin';
    const updatedUser = { ...user, role: newRole, original_role: originalRole };
    useAuthStore.setState({ user: updatedUser });
    try {
      localStorage.setItem('cached_user', JSON.stringify(updatedUser));
    } catch {}

    const roleNames = {
      admin: 'مدیریت مجتمع',
      teacher: 'دبیر و کادر آموزشی',
    };
    toast.success(`ورود به پنل «${roleNames[newRole] || newRole}» انجام شد ✨`);
  };

  const handleGenerateAi = async () => {
    if (!aiTopic.trim()) {
      toast.error('لطفاً موضوع یا مبحث درس را وارد کنید');
      return;
    }
    setGeneratingAi(true);
    try {
      const { data } = await api.post('/ai/generate', {
        type: aiType,
        topic: aiTopic.trim(),
        count: aiType === 'quiz' ? 2 : 3,
      });
      const payload = data?.data || {};
      let content = payload.content || payload.text || payload.raw || '';
      if (!content && Array.isArray(payload.questions)) {
        content = payload.questions
          .map((q, idx) => `${idx + 1}. ${q.question_text}\n${(q.options || []).map((o, i) => `   ${i + 1}) ${o}`).join('\n')}${q.explanation ? `\n   توضیح: ${q.explanation}` : ''}`)
          .join('\n\n');
      } else if (!content && Array.isArray(payload.items)) {
        content = payload.items.map((item, idx) => `${idx + 1}. ${item}`).join('\n');
      }
      if (content) {
        setAiResult(content);
      } else {
        setAiResult(`پاسخی برای «${aiTopic}» دریافت نشد.`);
      }
      if (payload.mode === 'cloud_ai') {
        toast.success(`پاسخ با Gemini (${payload.model || 'Cloud'}) تولید شد ✨`);
      } else {
        toast('پاسخ از موتور محلی (آفلاین) تولید شد', { icon: 'ℹ️' });
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || 'خطا در ارتباط با دستیار هوش مصنوعی');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleCopyAiResult = () => {
    if (aiResult) {
      navigator.clipboard.writeText(aiResult);
      toast.success('متن هوش مصنوعی در حافظه کپی شد 📋');
    }
  };

  // Allow dashboard cards (e.g., AI Insight) to open the real Gemini AI Assistant modal
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOpenAiModal = (e) => {
      const requestedType = e?.detail?.type;
      if (requestedType === 'quiz' || requestedType === 'announcement' || requestedType === 'homework') {
        setAiType(requestedType);
      }
      setShowAiModal(true);
    };
    window.addEventListener('educonnect:open_ai_modal', handleOpenAiModal);
    return () => window.removeEventListener('educonnect:open_ai_modal', handleOpenAiModal);
  }, []);

  // Lock background page scroll and support Escape key while the AI modal is open
  useEffect(() => {
    if (!showAiModal || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setShowAiModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.overscrollBehavior = prevOverscroll;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showAiModal]);

  const handleSelectNavResult = (href) => {
    setSearchOpen(false);
    setSearchQuery('');
    router.push(href);
  };

  return (
    <>
      <header className={styles.header}>
        {/* Left: Back Button (on subpages) + Hamburger + Live Command Search */}
        <div className={styles.leftSection}>
          {onToggleMobileMenu && (
            <button
              type="button"
              className={styles.hamburgerBtn}
              onClick={onToggleMobileMenu}
              aria-label="منوی ناوبری"
              title="باز و بستن منوی اصلی"
            >
              <HiOutlineBars3 />
            </button>
          )}

          {isSubPage && (
            <div className={styles.backNavContainer}>
              <button
                type="button"
                className={styles.backNavBtn}
                onClick={handleGoBack}
                title="بازگشت به بخش قبلی / داشبورد"
                aria-label="بازگشت به بخش قبل"
              >
                <HiOutlineArrowRight className={styles.backNavIcon} />
                <span className={styles.backNavText}>بازگشت</span>
              </button>
              <div className={styles.breadcrumbDivider} />
              <span className={styles.currentSectionBadge}>
                {getSectionTitle()}
              </span>
            </div>
          )}

          {/* Command Search Box */}
          <div className={styles.searchContainer} ref={searchWrapRef}>
            <div className={styles.searchBar} onClick={() => setSearchOpen(true)}>
              <HiOutlineMagnifyingGlass className={styles.searchIcon} />
              <input
                ref={searchInputRef}
                type="text"
                className={styles.searchInput}
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filteredNavItems.length > 0) {
                    handleSelectNavResult(filteredNavItems[0].href);
                  }
                }}
                placeholder="جستجوی سریع بخش‌ها، سیدا، شهریه، کارنامه..."
              />
              {searchQuery ? (
                <button
                  type="button"
                  className={styles.searchClearBtn}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="پاک کردن جستجو"
                >
                  <HiOutlineXMark />
                </button>
              ) : (
                <span className={styles.searchKbd}>Ctrl+K</span>
              )}
            </div>

            {searchOpen && (
              <div className={styles.searchDropdown}>
                <div className={styles.searchDropdownHeader}>
                  <span>دسترسی سریع به ماژول‌های سامانه</span>
                  <span className={styles.searchDropdownHint}>Enter برای ورود</span>
                </div>
                {filteredNavItems.length > 0 ? (
                  <div className={styles.searchDropdownList}>
                    {filteredNavItems.map((item) => (
                      <button
                        key={item.href}
                        type="button"
                        className={styles.searchResultItem}
                        onClick={() => handleSelectNavResult(item.href)}
                      >
                        <span className={styles.searchResultIcon}>{item.icon}</span>
                        <span className={styles.searchResultTitle}>{item.title}</span>
                        <HiOutlineChevronLeft className={styles.searchResultArrow} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className={styles.searchEmptyState}>
                    موردی با عبارت «{searchQuery}» یافت نشد
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Actions, AI Button, Date, Theme, Profile */}
        <div className={styles.rightSection}>
          {/* AI Assistant Button */}
          <button
            type="button"
            className={styles.aiBtn}
            onClick={() => setShowAiModal(true)}
            title="دستیار هوشمند آموزشی"
          >
            <HiOutlineSparkles style={{ fontSize: '1.125rem' }} />
            <span className={styles.aiBtnText}>دستیار هوشمند</span>
          </button>

          {/* Persian Date Widget */}
          <div className={styles.dateWidget}>
            <HiOutlineCalendar style={{ color: 'var(--primary-500)' }} />
            <span>{currentDate || 'امروز'}</span>
            <span>•</span>
            <HiOutlineClock style={{ color: '#06b6d4' }} />
            <span className="tabular-nums" style={{ fontFamily: 'monospace', fontWeight: 700 }}>
              {currentTime}
            </span>
          </div>

          {/* Panel Switcher - ONLY for Principal/Admin to view Teacher panel */}
          {isRealAdmin && (
            <div className={styles.adminRoleSwitchContainer}>
              <CustomSelect
                className={styles.roleSelect}
                value={user?.role === 'teacher' ? 'teacher' : 'admin'}
                onChange={(e) => handleRoleSwitch(e.target.value)}
                title="تغییر پنل (فقط مجاز بین مدیریت و دبیر)"
                aria-label="تغییر پنل"
              >
                <option value="admin">🏛️ پنل مدیر</option>
                <option value="teacher">👨‍🏫 پنل دبیر</option>
              </CustomSelect>

              {/* Compact mobile toggle pill (avoids clipped native <select> on narrow screens) */}
              <button
                type="button"
                className={styles.roleToggleMobileBtn}
                onClick={() => handleRoleSwitch(user?.role === 'teacher' ? 'admin' : 'teacher')}
                title={user?.role === 'teacher' ? 'بازگشت به پنل مدیر' : 'مشاهده پنل دبیر'}
                aria-label={user?.role === 'teacher' ? 'بازگشت به پنل مدیر' : 'مشاهده پنل دبیر'}
              >
                <span aria-hidden="true">{user?.role === 'teacher' ? '👨‍🏫' : '🏛️'}</span>
                <span className={styles.roleToggleMobileLabel}>
                  {user?.role === 'teacher' ? 'دبیر' : 'مدیر'}
                </span>
              </button>

              {user?.role === 'teacher' && (
                <button
                  type="button"
                  onClick={() => handleRoleSwitch('admin')}
                  className={styles.returnAdminBtn}
                  title="بازگشت به ستاد مدیریت مدرسه"
                >
                  <HiOutlineArrowUturnRight style={{ fontSize: '0.875rem' }} />
                  <span className={styles.returnAdminBtnText}>بازگشت به مدیر</span>
                </button>
              )}
            </div>
          )}

          {/* Teacher School & Grades Quick Link (hidden on narrow mobile for admins already showing role toggle) */}
          {user?.role === 'teacher' && (
            <Link
              href="/dashboard/teacher-setup/"
              className={`${styles.teacherSetupBtn} ${isRealAdmin ? styles.teacherSetupHideMobile : ''}`}
              title="ثبت و ویرایش اطلاعات مدرسه و پایه‌های تحصیلی تدریس شما"
            >
              <span>🏛️</span>
              <span className={styles.teacherSetupBtnText}>مدرسه و پایه‌ها</span>
            </Link>
          )}

          {/* Theme Toggle */}
          <button
            type="button"
            className={styles.iconBtn}
            onClick={toggleTheme}
            title="تغییر حالت شب و روز"
            aria-label="تغییر حالت شب و روز"
          >
            {currentTheme === 'dark' ? <HiOutlineSun style={{ color: '#f59e0b' }} /> : <HiOutlineMoon />}
          </button>

          {/* Notifications */}
          <Link href="/dashboard/notifications/" className={styles.iconBtn} title={unreadNotifications > 0 ? `${unreadNotifications} اعلان خوانده‌نشده` : 'اعلان‌ها'} aria-label="اعلان‌ها">
            <HiOutlineBell />
            {unreadNotifications > 0 && <span className={styles.badgeDot}></span>}
          </Link>

          {/* Profile Pill */}
          <Link href="/dashboard/settings/" className={styles.profilePill} title="مشاهده و ویرایش مشخصات پروفایل">
            <div className="avatar" style={{ width: '34px', height: '34px', fontSize: '0.875rem' }}>
              {user?.avatar_url ? (
                <img
                  src={user.avatar_url.replace(/^https?:\/\/localhost:5000/, '')}
                  alt={user?.display_name || 'کاربر'}
                />
              ) : (
                user?.display_name?.charAt(0) || 'ک'
              )}
            </div>
            <div className={styles.userTexts}>
              <span className={styles.userName}>{user?.display_name}</span>
              <span className={styles.userStatus}>
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10b981' }}></span>
                آنلاین
              </span>
            </div>
          </Link>
        </div>
      </header>

      {/* AI Assistant Modal */}
      {showAiModal && (
        <div
          className={styles.aiModalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="دستیار هوشمند آموزشی ادوکانکت"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(7, 10, 18, 0.72)',
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 99999,
            paddingTop: 'max(14px, env(safe-area-inset-top))',
            paddingBottom: 'max(14px, env(safe-area-inset-bottom))',
            paddingLeft: 'max(12px, env(safe-area-inset-left))',
            paddingRight: 'max(12px, env(safe-area-inset-right))',
            boxSizing: 'border-box',
            overflow: 'hidden',
            animation: 'fadeIn 0.18s ease',
          }}
          onClick={() => setShowAiModal(false)}
        >
          <div
            className={styles.aiModalCard}
            dir="rtl"
            style={{
              background: 'var(--bg-card)',
              width: '100%',
              maxWidth: '600px',
              maxHeight: 'min(88dvh, 760px)',
              display: 'flex',
              flexDirection: 'column',
              borderRadius: '22px',
              border: '1px solid rgba(99, 102, 241, 0.25)',
              boxShadow: '0 24px 60px -12px rgba(7, 10, 18, 0.55)',
              overflow: 'hidden',
              boxSizing: 'border-box',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Fixed Header (never scrolls off-screen) */}
            <div
              style={{
                flexShrink: 0,
                background: 'linear-gradient(135deg, #1e1b4b 0%, #242a6b 58%, #3b1d60 100%)',
                padding: '14px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                borderBottom: '1px solid rgba(165, 180, 252, 0.2)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <div
                  style={{
                    flexShrink: 0,
                    width: '38px',
                    height: '38px',
                    borderRadius: '12px',
                    background: 'rgba(165, 180, 252, 0.16)',
                    border: '1px solid rgba(165, 180, 252, 0.4)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#e0e7ff',
                    fontSize: '1.15rem',
                  }}
                >
                  <HiOutlineSparkles />
                </div>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ fontSize: '0.96rem', fontWeight: 800, color: '#ffffff', margin: 0, lineHeight: 1.35 }}>
                    دستیار هوشمند ادوکانکت
                  </h3>
                  <span style={{ fontSize: '0.71rem', color: 'rgba(226, 232, 240, 0.8)', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    متصل به Gemini · سوال تستی، اطلاعیه و تمرین
                  </span>
                </div>
              </div>
              <button
                type="button"
                aria-label="بستن دستیار هوشمند"
                style={{
                  flexShrink: 0,
                  background: 'rgba(255, 255, 255, 0.14)',
                  border: '1px solid rgba(255, 255, 255, 0.28)',
                  borderRadius: '12px',
                  width: '40px',
                  height: '40px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff',
                  cursor: 'pointer',
                  fontSize: '1.3rem',
                  touchAction: 'manipulation',
                }}
                onClick={() => setShowAiModal(false)}
              >
                <HiOutlineXMark />
              </button>
            </div>

            {/* Smoothly Scrollable Body */}
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                WebkitOverflowScrolling: 'touch',
                overscrollBehavior: 'contain',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                padding: '16px',
                boxSizing: 'border-box',
              }}
            >
              <div>
                <label style={{ fontSize: '0.78rem', fontWeight: 700, display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>
                  نوع محتوای مورد نیاز:
                </label>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))',
                    gap: '8px',
                  }}
                >
                  {[
                    { id: 'quiz', label: 'سوالات تستی' },
                    { id: 'announcement', label: 'اطلاعیه کلاسی' },
                    { id: 'homework', label: 'تمارین تکمیلی' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`btn btn-sm ${aiType === opt.id ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setAiType(opt.id)}
                      style={{
                        width: '100%',
                        justifyContent: 'center',
                        padding: '9px 10px',
                        fontSize: '0.8rem',
                        whiteSpace: 'nowrap',
                        touchAction: 'manipulation',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.78rem', fontWeight: 700, display: 'block', marginBottom: '8px', color: 'var(--text-secondary)' }}>
                  مبحث درسی یا موضوع مورد نظر:
                </label>
                <input
                  type="text"
                  className="input"
                  dir="rtl"
                  placeholder="مثلاً: مشتق توابع مثلثاتی، قوانین نیوتن، آرایه‌های ادبی..."
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !generatingAi) {
                      e.preventDefault();
                      handleGenerateAi();
                    }
                  }}
                  style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.9rem' }}
                />
              </div>

              <button
                type="button"
                className="btn btn-gold"
                onClick={handleGenerateAi}
                disabled={generatingAi}
                style={{
                  width: '100%',
                  justifyContent: 'center',
                  padding: '12px 18px',
                  fontSize: '0.9rem',
                  fontWeight: 700,
                  flexShrink: 0,
                  touchAction: 'manipulation',
                }}
              >
                <HiOutlineSparkles />
                <span>{generatingAi ? 'در حال تولید پاسخ...' : 'تولید محتوا با هوش مصنوعی'}</span>
              </button>

              {aiResult && (
                <div
                  dir="rtl"
                  style={{
                    background: 'var(--bg-subtle)',
                    borderRadius: '16px',
                    padding: '14px',
                    border: '1px solid var(--gold-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    minWidth: 0,
                    boxSizing: 'border-box',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      flexWrap: 'wrap',
                      paddingBottom: '8px',
                      borderBottom: '1px solid var(--border-color)',
                    }}
                  >
                    <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--gold-600)' }}>
                      ✨ پاسخ دستیار هوشمند
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleCopyAiResult}
                      title="کپی در حافظه"
                      style={{ padding: '5px 10px', fontSize: '0.75rem', touchAction: 'manipulation' }}
                    >
                      <HiOutlineDocumentDuplicate />
                      <span>کپی متن</span>
                    </button>
                  </div>
                  <div
                    style={{
                      fontFamily: 'inherit',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                      textAlign: 'right',
                      fontSize: '0.88rem',
                      color: 'var(--text-primary)',
                      lineHeight: 1.85,
                      userSelect: 'text',
                    }}
                  >
                    {aiResult}
                  </div>
                </div>
              )}
            </div>

            {/* Fixed Footer (always reachable with one thumb on mobile) */}
            <div
              style={{
                flexShrink: 0,
                padding: '10px 16px',
                borderTop: '1px solid var(--border-color)',
                background: 'var(--bg-card)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              {aiResult ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setAiResult('')}
                  style={{ fontSize: '0.8rem', padding: '8px 14px', touchAction: 'manipulation' }}
                >
                  پاک کردن پاسخ
                </button>
              ) : (
                <span style={{ fontSize: '0.72rem', color: 'var(--text-tertiary)' }}>
                  برای خروج روی «بستن» یا بیرون کادر بزنید
                </span>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowAiModal(false)}
                style={{
                  fontSize: '0.84rem',
                  fontWeight: 700,
                  padding: '8px 18px',
                  touchAction: 'manipulation',
                }}
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
