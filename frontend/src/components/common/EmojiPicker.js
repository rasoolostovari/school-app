'use client';

import { useEffect, useRef, useState } from 'react';
import { HiOutlineFaceSmile } from 'react-icons/hi2';
import styles from './EmojiPicker.module.css';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '👏', '🔥'];

const EMOJI_CATEGORIES = [
  {
    id: 'smileys',
    icon: '😀',
    label: 'صورتک‌ها',
    emojis: [
      '😀', '😄', '😁', '😆', '😂', '🤣', '😊',
      '😇', '🙂', '😉', '😍', '🥰', '😘', '😋',
      '😎', '🤓', '🧐', '🤔', '🤨', '😐', '😑',
      '🙄', '😮', '😲', '🥺', '😢', '😭', '😅',
      '😴', '🤗', '🤭', '🤫', '😬', '😤', '😡',
    ],
  },
  {
    id: 'hearts',
    icon: '❤️',
    label: 'احساسات',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🤍',
      '💖', '💗', '💓', '💕', '💯', '🔥', '✨',
      '⭐', '🌟', '🎉', '🎊', '🎈', '🏆', '🥇',
      '🌹', '🌸', '💐', '☀️', '🌈', '⚡', '💎',
    ],
  },
  {
    id: 'gestures',
    icon: '👍',
    label: 'اشاره‌ها',
    emojis: [
      '👍', '👎', '👌', '✌️', '🤞', '🤟', '👏',
      '🙌', '🙏', '🤝', '💪', '✍️', '✋', '👋',
      '☝️', '👉', '👈', '👀', '🫡', '🫶', '🥳',
    ],
  },
  {
    id: 'school',
    icon: '🎓',
    label: 'مدرسه و درس',
    emojis: [
      '🎓', '📚', '📖', '📝', '✏️', '🖊️', '📐',
      '📏', '🧮', '🔬', '🔭', '🧪', '💻', '🖥️',
      '📱', '🎧', '🎙️', '📹', '⏰', '📅', '📌',
      '📎', '✅', '❌', '❓', '❗', '💡', '🔔',
    ],
  },
];

export default function EmojiPicker({
  onSelect,
  disabled = false,
  theme = 'auto',
  align = 'left',
  buttonClassName = '',
  closeOnSelect = false,
}) {
  const [open, setOpen] = useState(false);
  const [activeCat, setActiveCat] = useState('smileys');
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const currentCategory = EMOJI_CATEGORIES.find((c) => c.id === activeCat) || EMOJI_CATEGORIES[0];

  const handlePick = (emoji) => {
    onSelect?.(emoji);
    if (closeOnSelect) setOpen(false);
  };

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={`${styles.triggerBtn} ${theme === 'dark' ? styles.triggerBtnDark : ''} ${
          open ? styles.triggerBtnActive : ''
        } ${buttonClassName}`.trim()}
        title="درج ایموجی"
        aria-label="درج ایموجی"
        aria-expanded={open}
      >
        <HiOutlineFaceSmile />
      </button>

      {open && (
        <div
          className={`${styles.popover} ${theme === 'dark' ? styles.popoverDark : ''} ${
            align === 'right' ? styles.alignRight : styles.alignLeft
          }`.trim()}
          role="dialog"
          aria-label="انتخاب ایموجی"
        >
          <div className={styles.tabs}>
            {EMOJI_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`${styles.tabBtn} ${activeCat === cat.id ? styles.tabBtnActive : ''}`.trim()}
                onClick={() => setActiveCat(cat.id)}
                title={cat.label}
                aria-label={cat.label}
              >
                {cat.icon}
              </button>
            ))}
          </div>
          <div className={styles.grid}>
            {currentCategory.emojis.map((emoji, idx) => (
              <button
                key={`${catKey(currentCategory.id, idx)}`}
                type="button"
                className={styles.emojiBtn}
                onClick={() => handlePick(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function catKey(catId, idx) {
  return `${catId}-${idx}`;
}
