'use client';

import { useState, useEffect, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  HiOutlineXMark,
  HiOutlinePaperAirplane,
  HiOutlineStar,
  HiStar,
  HiOutlineClipboardDocument,
  HiOutlineCheckCircle,
  HiOutlineChatBubbleBottomCenterText,
} from 'react-icons/hi2';
import api from '../../lib/api';
import styles from './FeedbackModal.module.css';

const CATEGORIES = [
  { id: 'bug', label: 'گزارش خطا', icon: '🐞' },
  { id: 'feature', label: 'پیشنهاد بهبود', icon: '💡' },
  { id: 'ui', label: 'ظاهر و کاربری', icon: '🎨' },
  { id: 'general', label: 'بازخورد کلی', icon: '💬' },
];

const STATUS_LABELS = {
  pending: 'در حال بررسی',
  in_progress: 'در دست پیگیری',
  resolved: 'برطرف شده',
};

const CATEGORY_LABELS = {
  bug: 'گزارش خطا',
  feature: 'پیشنهاد بهبود',
  ui: 'ظاهر و کاربری',
  general: 'بازخورد کلی',
  educational: 'آموزشی',
  facility: 'امکانات',
  complaint: 'شکایت',
  pilot_feedback: 'بازخورد پایلوت',
};

export default function FeedbackModal({ isOpen, onClose }) {
  const pathname = usePathname() || '/dashboard';
  const [activeTab, setActiveTab] = useState('new'); // 'new' | 'history'
  const [category, setCategory] = useState('bug');
  const [rating, setRating] = useState(0);
  const [message, setMessage] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedCode, setSubmittedCode] = useState('');

  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const { data } = await api.get('/feedback');
      setHistory(data?.data?.tickets || []);
    } catch {
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    setSubmittedCode('');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen && activeTab === 'history') {
      fetchHistory();
    }
  }, [isOpen, activeTab, fetchHistory]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) {
      toast.error('لطفاً متن بازخورد یا مشکل را بنویسید');
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await api.post('/feedback', {
        category,
        message: trimmed,
        rating: rating || undefined,
        page_path: pathname,
        is_anonymous: isAnonymous,
      });
      const code = data?.data?.tracking_code || '';
      setSubmittedCode(code);
      setMessage('');
      setRating(0);
      toast.success('بازخورد شما با موفقیت ثبت شد. سپاس از همراهی شما 🙏');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'خطا در ثبت بازخورد');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCode = async () => {
    if (!submittedCode) return;
    try {
      await navigator.clipboard.writeText(submittedCode);
      toast.success('کد پیگیری کپی شد');
    } catch {
      toast.error('کپی خودکار انجام نشد');
    }
  };

  return (
    <div
      className={styles.modalBackdrop}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="ارسال بازخورد و گزارش مشکل"
      data-testid="feedback-modal"
    >
      <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <div className={styles.titleWrap}>
            <div className={styles.titleIcon}>
              <HiOutlineChatBubbleBottomCenterText />
            </div>
            <div>
              <h3>ارسال بازخورد و گزارش مشکل</h3>
              <p>نظرات شما مستقیم برای تیم توسعه ثبت می‌شود</p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="بستن فرم بازخورد"
            data-modal-close="true"
          >
            <HiOutlineXMark />
          </button>
        </div>

        <div className={styles.tabs}>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === 'new' ? styles.tabActive : ''}`}
            onClick={() => setActiveTab('new')}
          >
            ثبت بازخورد جدید
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === 'history' ? styles.tabActive : ''}`}
            onClick={() => setActiveTab('history')}
          >
            بازخوردهای من
          </button>
        </div>

        <div className={styles.modalBody}>
          {activeTab === 'new' ? (
            submittedCode ? (
              <div className={styles.successState}>
                <HiOutlineCheckCircle className={styles.successIcon} />
                <h4>بازخورد شما ثبت شد</h4>
                <p>ممنون از وقتی که برای بهبود سامانه گذاشتید. کد پیگیری شما:</p>
                <div className={styles.trackingBox}>
                  <code>{submittedCode}</code>
                  <button type="button" onClick={handleCopyCode} title="کپی کد پیگیری">
                    <HiOutlineClipboardDocument />
                    <span>کپی</span>
                  </button>
                </div>
                <div className={styles.successActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => setSubmittedCode('')}
                  >
                    ارسال بازخورد دیگر
                  </button>
                  <button type="button" className={styles.primaryBtn} onClick={onClose}>
                    بستن
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className={styles.form}>
                <div className={styles.field}>
                  <label>دسته‌بندی بازخورد</label>
                  <div className={styles.categoryGrid}>
                    {CATEGORIES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`${styles.categoryChip} ${category === item.id ? styles.categoryActive : ''}`}
                        onClick={() => setCategory(item.id)}
                      >
                        <span aria-hidden="true">{item.icon}</span>
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.field}>
                  <label>میزان رضایت از این بخش (اختیاری)</label>
                  <div className={styles.starsRow}>
                    {[1, 2, 3, 4, 5].map((star) => {
                      const active = star <= rating;
                      return (
                        <button
                          key={star}
                          type="button"
                          className={`${styles.starBtn} ${active ? styles.starActive : ''}`}
                          onClick={() => setRating(star === rating ? 0 : star)}
                          aria-label={`امتیاز ${star} از ۵`}
                        >
                          {active ? <HiStar /> : <HiOutlineStar />}
                        </button>
                      );
                    })}
                    {rating > 0 && (
                      <span className={styles.ratingLabel}>
                        {rating.toLocaleString('fa-IR')} از ۵
                      </span>
                    )}
                  </div>
                </div>

                <div className={styles.field}>
                  <label htmlFor="feedback-message-input">شرح بازخورد یا ایراد</label>
                  <textarea
                    id="feedback-message-input"
                    rows={4}
                    maxLength={3000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="لطفاً بنویسید چه چیزی خوب بود، چه مشکلی دیدید یا چه پیشنهادی دارید..."
                    className={styles.textarea}
                    required
                  />
                  <div className={styles.metaHint}>
                    <span>صفحه فعلی: {pathname}</span>
                    <span>{message.length.toLocaleString('fa-IR')} / ۳٬۰۰۰</span>
                  </div>
                </div>

                <label className={styles.checkboxRow}>
                  <input
                    type="checkbox"
                    checked={isAnonymous}
                    onChange={(e) => setIsAnonymous(e.target.checked)}
                  />
                  <span>ارسال به‌صورت ناشناس</span>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className={styles.submitBtn}
                  data-testid="feedback-submit-btn"
                >
                  <HiOutlinePaperAirplane style={{ transform: 'rotate(180deg)' }} />
                  <span>{submitting ? 'در حال ثبت...' : 'ثبت بازخورد'}</span>
                </button>
              </form>
            )
          ) : (
            <div className={styles.historyList}>
              {loadingHistory ? (
                <div className={styles.emptyState}>در حال دریافت بازخوردها...</div>
              ) : history.length === 0 ? (
                <div className={styles.emptyState}>هنوز بازخوردی ثبت نکرده‌اید.</div>
              ) : (
                history.map((ticket) => (
                  <div key={ticket.id} className={styles.historyItem}>
                    <div className={styles.historyTop}>
                      <span className={styles.historyBadge}>
                        {CATEGORY_LABELS[ticket.category] || ticket.category}
                      </span>
                      <span className={styles.historyStatus}>
                        {STATUS_LABELS[ticket.status] || ticket.status || 'در حال بررسی'}
                      </span>
                    </div>
                    <p className={styles.historyMsg}>{ticket.message}</p>
                    <div className={styles.historyBottom}>
                      <code>{ticket.tracking_code}</code>
                      <span>
                        {ticket.created_at
                          ? new Date(ticket.created_at).toLocaleDateString('fa-IR')
                          : ''}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
