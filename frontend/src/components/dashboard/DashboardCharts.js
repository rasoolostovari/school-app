'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { HiOutlineChartBar, HiOutlineSparkles } from 'react-icons/hi2';
import styles from '../../app/dashboard/dashboard.module.css';

/**
 * Zero-dependency interactive animated SVG Bento analytics charts (Bar + Donut Ring).
 * Uses `motion` spring physics and strictly live API data — zero bundle bloat, 100% offline/APK safe.
 */
export default function DashboardCharts({
  role = 'student', // 'admin' | 'teacher' | 'student' | 'parent'
  classesCount = 0,
  teachersCount = 0,
  studentsCount = 0,
  announcementsCount = 0,
  assignmentTotal = 0,
  assignmentPending = 0,
  quizTotal = 0,
  quizCompleted = 0,
}) {
  const [hoveredBar, setHoveredBar] = useState(null);
  const [hoveredSlice, setHoveredSlice] = useState(null);

  const isAdmin = role === 'admin';
  const isParent = role === 'parent';

  const completedAssignments = Math.max(0, assignmentTotal - assignmentPending);

  const barData = isAdmin
    ? [
        { name: 'دانش‌آموزان', value: studentsCount, color: '#f43f5e', light: '#fda4af' },
        { name: 'معلمان', value: teachersCount, color: '#6366f1', light: '#a5b4fc' },
        { name: 'کلاس‌ها', value: classesCount, color: '#0ea5e9', light: '#7dd3fc' },
        { name: 'اطلاعیه‌ها', value: announcementsCount, color: '#10b981', light: '#6ee7b7' },
      ]
    : isParent
      ? [
          { name: 'کل تکالیف', value: assignmentTotal, color: '#6366f1', light: '#a5b4fc' },
          { name: 'تحویل‌شده', value: completedAssignments, color: '#10b981', light: '#6ee7b7' },
          { name: 'در انتظار', value: assignmentPending, color: '#f59e0b', light: '#fcd34d' },
          { name: 'آزمون‌ها', value: quizTotal, color: '#0ea5e9', light: '#7dd3fc' },
        ]
      : [
          { name: 'کلاس‌ها', value: classesCount, color: '#0ea5e9', light: '#7dd3fc' },
          { name: 'کل تکالیف', value: assignmentTotal, color: '#6366f1', light: '#a5b4fc' },
          { name: 'انجام‌شده', value: completedAssignments, color: '#10b981', light: '#6ee7b7' },
          { name: 'در انتظار', value: assignmentPending, color: '#f59e0b', light: '#fcd34d' },
          { name: 'اطلاعیه‌ها', value: announcementsCount, color: '#8b5cf6', light: '#c4b5fd' },
        ];

  const maxBarVal = Math.max(1, ...barData.map((d) => Number(d.value) || 0));
  const totalBarSum = barData.reduce((acc, d) => acc + (Number(d.value) || 0), 0);

  let donutTitle = 'نرخ تکمیل تکالیف';
  let donutSubtitle = 'بر اساس داده‌های واقعی ثبت‌شده';
  let doneValue = completedAssignments;
  let remainingValue = assignmentPending;
  let doneLabel = role === 'teacher' ? 'تصحیح‌شده' : 'تحویل‌شده';
  let remLabel = role === 'teacher' ? 'نیازمند تصحیح' : 'در انتظار';
  let centerLabel = 'تکمیل‌شده';

  if (isAdmin) {
    donutTitle = 'نسبت اعضای مدرسه';
    donutSubtitle = 'ترکیب دانش‌آموزان و کادر آموزشی';
    doneValue = studentsCount;
    remainingValue = teachersCount;
    doneLabel = 'دانش‌آموزان';
    remLabel = 'معلمان و کادر';
    centerLabel = 'دانش‌آموز';
  } else if (isParent && quizTotal > 0 && assignmentTotal === 0) {
    doneValue = quizCompleted;
    remainingValue = Math.max(0, quizTotal - quizCompleted);
    doneLabel = 'آزمون‌های داده‌شده';
    remLabel = 'آزمون‌های پیش‌رو';
  }

  const donutTotal = doneValue + remainingValue;
  const donutHasData = donutTotal > 0;
  const donePct = donutHasData ? Math.round((doneValue / donutTotal) * 100) : 0;

  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const doneLen = donutHasData ? (doneValue / donutTotal) * circumference : 0;
  const remLen = donutHasData ? (remainingValue / donutTotal) * circumference : 0;
  const doneColor = isAdmin ? '#f43f5e' : '#10b981';
  const remColor = isAdmin ? '#6366f1' : '#f59e0b';

  return (
    <motion.div
      className={styles.chartsGrid}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.44, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
    >
      {/* Interactive Gradient Bar Chart Card */}
      <div className={styles.chartCard}>
        <div className={styles.chartHeader}>
          <div>
            <h3 className={styles.chartTitle}>
              <span
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '11px',
                  background: 'linear-gradient(135deg, #6366f1 0%, #0ea5e9 100%)',
                  color: '#fff',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '1.08rem',
                  boxShadow: '0 6px 14px -4px rgba(79, 70, 229, 0.42)',
                }}
              >
                <HiOutlineChartBar />
              </span>
              <span>{isAdmin ? 'نمای گرافیکی آمار مدرسه' : 'نمای گرافیکی فعالیت‌های آموزشی'}</span>
            </h3>
            <span className={styles.chartSubtitle}>داده‌های زنده و واقعی از دیتابیس سامانه</span>
          </div>
          <span className="badge badge-primary">به‌روزرسانی آنی</span>
        </div>

        <div style={{ width: '100%', minHeight: 205, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
          {totalBarSum === 0 ? (
            <div
              style={{
                minHeight: 195,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-tertiary)',
                fontSize: '0.84rem',
                gap: '6px',
              }}
            >
              <span style={{ fontSize: '2rem' }}>📊</span>
              <span>با ثبت اولین فعالیت‌ها، نمودار زنده این بخش پر می‌شود</span>
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${barData.length}, minmax(0, 1fr))`,
                gap: '12px',
                alignItems: 'end',
                height: 190,
                padding: '24px 8px 6px',
                position: 'relative',
                backgroundImage:
                  'repeating-linear-gradient(to top, var(--border-color-light) 0 1px, transparent 1px 42px)',
                borderRadius: '14px',
              }}
            >
              {barData.map((entry, idx) => {
                const pct = entry.value > 0 ? Math.max(12, Math.round((entry.value / maxBarVal) * 100)) : 4;
                const isHov = hoveredBar === idx;
                return (
                  <div
                    key={entry.name}
                    onMouseEnter={() => setHoveredBar(idx)}
                    onMouseLeave={() => setHoveredBar(null)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      height: '100%',
                      gap: '8px',
                      cursor: 'pointer',
                    }}
                  >
                    <motion.span
                      animate={{ scale: isHov ? 1.15 : 1, y: isHov ? -2 : 0 }}
                      style={{
                        fontSize: '0.8rem',
                        fontWeight: 800,
                        color: isHov ? entry.color : 'var(--text-primary)',
                        background: isHov ? 'var(--bg-card)' : 'transparent',
                        padding: '2px 8px',
                        borderRadius: '8px',
                        boxShadow: isHov ? 'var(--shadow-sm)' : 'none',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {Number(entry.value || 0).toLocaleString('fa-IR')}
                    </motion.span>
                    <div
                      style={{
                        width: '100%',
                        maxWidth: '48px',
                        flex: 1,
                        display: 'flex',
                        alignItems: 'flex-end',
                        borderRadius: '12px',
                        overflow: 'hidden',
                        background: 'var(--bg-subtle)',
                      }}
                    >
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: `${pct}%` }}
                        transition={{ duration: 0.65, delay: 0.08 * idx, ease: [0.22, 1, 0.36, 1] }}
                        style={{
                          width: '100%',
                          borderRadius: '12px 12px 5px 5px',
                          background: `linear-gradient(180deg, ${entry.light} 0%, ${entry.color} 100%)`,
                          boxShadow: isHov ? `0 8px 20px -4px ${entry.color}88` : 'none',
                          filter: isHov ? 'brightness(1.06)' : 'none',
                          transition: 'filter 0.18s ease, box-shadow 0.18s ease',
                        }}
                      />
                    </div>
                    <span
                      style={{
                        fontSize: '0.73rem',
                        fontWeight: 700,
                        color: isHov ? 'var(--text-primary)' : 'var(--text-secondary)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        maxWidth: '100%',
                      }}
                    >
                      {entry.name}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Interactive Donut Progress Card */}
      <div className={styles.chartCard}>
        <div className={styles.chartHeader}>
          <div>
            <h3 className={styles.chartTitle}>
              <span
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '11px',
                  background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                  color: '#fff',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '1.08rem',
                  boxShadow: '0 6px 14px -4px rgba(16, 185, 129, 0.42)',
                }}
              >
                <HiOutlineSparkles />
              </span>
              <span>{donutTitle}</span>
            </h3>
            <span className={styles.chartSubtitle}>{donutSubtitle}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flex: 1, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: 158, height: 158, margin: '0 auto' }}>
            <svg viewBox="0 0 156 156" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
              {/* Background ring */}
              <circle
                cx="78"
                cy="78"
                r={radius}
                fill="none"
                stroke="var(--bg-subtle)"
                strokeWidth="18"
              />
              {donutHasData && (
                <>
                  {/* Remaining arc */}
                  <motion.circle
                    cx="78"
                    cy="78"
                    r={radius}
                    fill="none"
                    stroke={remColor}
                    strokeWidth={hoveredSlice === 'rem' ? 21 : 18}
                    strokeLinecap="round"
                    strokeDasharray={`${remLen} ${circumference}`}
                    strokeDashoffset={-doneLen}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.6, delay: 0.25 }}
                    onMouseEnter={() => setHoveredSlice('rem')}
                    onMouseLeave={() => setHoveredSlice(null)}
                    style={{ cursor: 'pointer', transition: 'stroke-width 0.18s ease' }}
                  />
                  {/* Done arc */}
                  <motion.circle
                    cx="78"
                    cy="78"
                    r={radius}
                    fill="none"
                    stroke={doneColor}
                    strokeWidth={hoveredSlice === 'done' ? 21 : 18}
                    strokeLinecap="round"
                    strokeDasharray={`${doneLen} ${circumference}`}
                    initial={{ strokeDashoffset: doneLen }}
                    animate={{ strokeDashoffset: 0 }}
                    transition={{ duration: 0.75, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
                    onMouseEnter={() => setHoveredSlice('done')}
                    onMouseLeave={() => setHoveredSlice(null)}
                    style={{ cursor: 'pointer', transition: 'stroke-width 0.18s ease' }}
                  />
                </>
              )}
            </svg>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <strong style={{ fontSize: '1.52rem', fontWeight: 900, color: 'var(--text-primary)', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
                {!donutHasData
                  ? '—'
                  : hoveredSlice === 'rem'
                    ? `${Math.round((remainingValue / donutTotal) * 100).toLocaleString('fa-IR')}٪`
                    : `${donePct.toLocaleString('fa-IR')}٪`}
              </strong>
              <span style={{ fontSize: '0.68rem', color: 'var(--text-tertiary)', fontWeight: 700, marginTop: '4px' }}>
                {hoveredSlice === 'rem' ? remLabel : centerLabel}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, minWidth: '132px' }}>
            <div
              onMouseEnter={() => setHoveredSlice('done')}
              onMouseLeave={() => setHoveredSlice(null)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 13px',
                borderRadius: '13px',
                background: hoveredSlice === 'done' ? `${doneColor}1e` : 'var(--bg-subtle)',
                border: `1px solid ${hoveredSlice === 'done' ? `${doneColor}66` : 'transparent'}`,
                fontSize: '0.8rem',
                cursor: 'pointer',
                transition: 'all 0.18s ease',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontWeight: 700 }}>
                <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: doneColor, boxShadow: `0 0 8px ${doneColor}88` }} />
                {doneLabel}
              </span>
              <strong>{doneValue.toLocaleString('fa-IR')}</strong>
            </div>

            <div
              onMouseEnter={() => setHoveredSlice('rem')}
              onMouseLeave={() => setHoveredSlice(null)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 13px',
                borderRadius: '13px',
                background: hoveredSlice === 'rem' ? `${remColor}1e` : 'var(--bg-subtle)',
                border: `1px solid ${hoveredSlice === 'rem' ? `${remColor}66` : 'transparent'}`,
                fontSize: '0.8rem',
                cursor: 'pointer',
                transition: 'all 0.18s ease',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontWeight: 700 }}>
                <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: remColor, boxShadow: `0 0 8px ${remColor}88` }} />
                {remLabel}
              </span>
              <strong>{remainingValue.toLocaleString('fa-IR')}</strong>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
