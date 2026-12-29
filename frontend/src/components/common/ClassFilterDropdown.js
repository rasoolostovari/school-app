'use client';

import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  HiOutlineChevronDown,
  HiOutlineCheck,
  HiOutlineFunnel,
  HiOutlineXMark,
  HiOutlineAcademicCap,
} from 'react-icons/hi2';

/**
 * Custom responsive class/grade filter dropdown.
 * Replaces the bulky native Android <select> radio dialog with a clean
 * frosted bottom sheet on mobile and compact popover on desktop.
 */
export default function ClassFilterDropdown({
  value = 'all',
  onChange,
  classes = [],
  uniqueGrades = [],
  allLabel = 'همه کلاس‌ها و پایه‌ها',
  countBadge = null,
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);

  const selectedClass = value !== 'all' ? classes.find((c) => String(c.id) === String(value)) : null;
  const triggerLabel = selectedClass
    ? `${selectedClass.name}${selectedClass.subject ? ` — ${selectedClass.subject}` : ''}`
    : allLabel;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleSelect = (nextValue) => {
    onChange?.(nextValue);
    setOpen(false);
  };

  const ungradedClasses = classes.filter((c) => !c.grade || !String(c.grade).trim());
  const grouped = uniqueGrades
    .filter((g) => g && String(g).trim() && String(g).trim() !== 'همه')
    .map((grade) => ({
      grade,
      items: classes.filter((c) => c.grade === grade),
    }))
    .filter((g) => g.items.length > 0);
  const generalGroup = classes.filter((c) => String(c.grade || '').trim() === 'همه');

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="listbox"
        aria-expanded={open}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          width: '100%',
          maxWidth: '320px',
          minWidth: 0,
          padding: '9px 12px',
          borderRadius: '13px',
          border: '1px solid var(--border-color)',
          background: 'var(--bg-card)',
          color: 'var(--text-primary)',
          fontSize: '0.84rem',
          fontWeight: 700,
          fontFamily: 'inherit',
          cursor: 'pointer',
          boxShadow: 'var(--shadow-xs)',
          boxSizing: 'border-box',
          touchAction: 'manipulation',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', minWidth: 0, flex: 1 }}>
          <HiOutlineFunnel style={{ color: 'var(--primary-500)', flexShrink: 0, fontSize: '1rem' }} />
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textAlign: 'right',
            }}
          >
            {triggerLabel}
          </span>
          {value === 'all' && countBadge !== null && (
            <span
              style={{
                flexShrink: 0,
                padding: '1px 7px',
                borderRadius: '999px',
                background: 'rgba(79, 70, 229, 0.12)',
                color: 'var(--primary-600)',
                fontSize: '0.72rem',
                fontWeight: 800,
              }}
            >
              {countBadge}
            </span>
          )}
        </span>
        <HiOutlineChevronDown
          style={{
            flexShrink: 0,
            color: 'var(--text-tertiary)',
            fontSize: '1rem',
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.18s ease',
          }}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setOpen(false)}
            dir="rtl"
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.55)',
              backdropFilter: 'blur(4px)',
              WebkitBackdropFilter: 'blur(4px)',
              zIndex: 2147482000,
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              padding: '12px 12px max(12px, env(safe-area-inset-bottom, 0px)) 12px',
              boxSizing: 'border-box',
            }}
          >
            <div
              role="listbox"
              aria-label="فیلتر کلاس و پایه"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '460px',
                maxHeight: 'min(74dvh, 560px)',
                background: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '22px',
                boxShadow: '0 24px 60px -12px rgba(7, 10, 18, 0.45)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                boxSizing: 'border-box',
              }}
            >
              {/* Handle + Header */}
              <div
                style={{
                  flexShrink: 0,
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <HiOutlineAcademicCap style={{ color: 'var(--primary-500)', fontSize: '1.2rem' }} />
                  <span style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--text-primary)' }}>
                    انتخاب کلاس یا پایه
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="بستن"
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '10px',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-subtle)',
                    color: 'var(--text-secondary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    fontSize: '1.1rem',
                  }}
                >
                  <HiOutlineXMark />
                </button>
              </div>

              {/* Scrollable List */}
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: 'auto',
                  WebkitOverflowScrolling: 'touch',
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                {/* All option */}
                <button
                  type="button"
                  onClick={() => handleSelect('all')}
                  style={{
                    width: '100%',
                    padding: '11px 12px',
                    borderRadius: '13px',
                    border: value === 'all' ? '1.5px solid var(--primary-500)' : '1px solid var(--border-color)',
                    background: value === 'all' ? 'rgba(79, 70, 229, 0.1)' : 'var(--bg-subtle)',
                    color: value === 'all' ? 'var(--primary-600)' : 'var(--text-primary)',
                    fontWeight: 800,
                    fontSize: '0.84rem',
                    fontFamily: 'inherit',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    cursor: 'pointer',
                    textAlign: 'right',
                    touchAction: 'manipulation',
                  }}
                >
                  <span>
                    {allLabel}
                    {countBadge !== null ? ` (${countBadge})` : ''}
                  </span>
                  {value === 'all' && <HiOutlineCheck style={{ fontSize: '1.1rem', flexShrink: 0 }} />}
                </button>

                {/* General (همه) classes */}
                {generalGroup.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '4px' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--text-tertiary)', padding: '2px 6px' }}>
                      کلاس‌های عمومی
                    </div>
                    {generalGroup.map((cls) => {
                      const active = String(value) === String(cls.id);
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          onClick={() => handleSelect(cls.id)}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            borderRadius: '12px',
                            border: active ? '1.5px solid var(--primary-500)' : '1px solid var(--border-color)',
                            background: active ? 'rgba(79, 70, 229, 0.08)' : 'var(--bg-card)',
                            color: active ? 'var(--primary-600)' : 'var(--text-primary)',
                            fontSize: '0.83rem',
                            fontWeight: active ? 800 : 600,
                            fontFamily: 'inherit',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            cursor: 'pointer',
                            textAlign: 'right',
                            touchAction: 'manipulation',
                          }}
                        >
                          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {cls.name}
                            {cls.subject ? ` — ${cls.subject}` : ''}
                          </span>
                          {active && <HiOutlineCheck style={{ fontSize: '1.05rem', flexShrink: 0 }} />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Grade groups */}
                {grouped.map(({ grade, items }) => (
                  <div key={grade} style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '6px' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--text-tertiary)', padding: '2px 6px' }}>
                      {grade}
                    </div>
                    {items.map((cls) => {
                      const active = String(value) === String(cls.id);
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          onClick={() => handleSelect(cls.id)}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            borderRadius: '12px',
                            border: active ? '1.5px solid var(--primary-500)' : '1px solid var(--border-color)',
                            background: active ? 'rgba(79, 70, 229, 0.08)' : 'var(--bg-card)',
                            color: active ? 'var(--primary-600)' : 'var(--text-primary)',
                            fontSize: '0.83rem',
                            fontWeight: active ? 800 : 600,
                            fontFamily: 'inherit',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            cursor: 'pointer',
                            textAlign: 'right',
                            lineHeight: 1.45,
                            touchAction: 'manipulation',
                          }}
                        >
                          <span style={{ minWidth: 0 }}>
                            {cls.name}
                            {cls.subject ? <span style={{ color: 'var(--text-tertiary)', fontWeight: 600 }}> — {cls.subject}</span> : null}
                          </span>
                          {active && <HiOutlineCheck style={{ fontSize: '1.05rem', flexShrink: 0 }} />}
                        </button>
                      );
                    })}
                  </div>
                ))}

                {/* Ungraded classes */}
                {ungradedClasses.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '6px' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--text-tertiary)', padding: '2px 6px' }}>
                      سایر کلاس‌ها
                    </div>
                    {ungradedClasses.map((cls) => {
                      const active = String(value) === String(cls.id);
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          onClick={() => handleSelect(cls.id)}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            borderRadius: '12px',
                            border: active ? '1.5px solid var(--primary-500)' : '1px solid var(--border-color)',
                            background: active ? 'rgba(79, 70, 229, 0.08)' : 'var(--bg-card)',
                            color: active ? 'var(--primary-600)' : 'var(--text-primary)',
                            fontSize: '0.83rem',
                            fontWeight: active ? 800 : 600,
                            fontFamily: 'inherit',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            cursor: 'pointer',
                            textAlign: 'right',
                            touchAction: 'manipulation',
                          }}
                        >
                          <span>
                            {cls.name}
                            {cls.subject ? ` — ${cls.subject}` : ''}
                          </span>
                          {active && <HiOutlineCheck style={{ fontSize: '1.05rem', flexShrink: 0 }} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
