'use client';

import { HiOutlineBeaker, HiOutlineChatBubbleBottomCenterText } from 'react-icons/hi2';
import styles from './PilotModeBanner.module.css';

export default function PilotModeBanner({ pilotStatus, onOpenFeedback }) {
  if (!pilotStatus?.enabled) return null;

  const maxMb = pilotStatus.limits?.max_upload_mb;
  const aiLimit = pilotStatus.limits?.ai_daily_per_user;

  return (
    <div className={styles.banner} role="status" data-testid="pilot-mode-banner">
      <div className={styles.info}>
        <span className={styles.badge}>
          <HiOutlineBeaker />
          <span>نسخه پایلوت</span>
        </span>
        <span className={styles.text}>
          امکانات حساس (پیامک، پرداخت واقعی، سیدا، حذف کاربر و بکاپ) محدود شده‌اند
          {maxMb ? ` • سقف فایل: ${maxMb.toLocaleString('fa-IR')} مگابایت` : ''}
          {aiLimit ? ` • سهمیه AI: ${aiLimit.toLocaleString('fa-IR')}/روز` : ''}
        </span>
      </div>
      <button
        type="button"
        className={styles.feedbackBtn}
        onClick={onOpenFeedback}
      >
        <HiOutlineChatBubbleBottomCenterText />
        <span>ارسال بازخورد</span>
      </button>
    </div>
  );
}
