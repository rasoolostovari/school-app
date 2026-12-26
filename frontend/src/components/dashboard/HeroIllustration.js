'use client';

import { motion } from 'motion/react';

/**
 * Clean, modern flat-vector academic illustration for the dashboard hero banner.
 * Pure inline SVG — zero external assets, 100% offline & Capacitor APK compatible.
 */
export default function HeroIllustration() {
  return (
    <motion.div
      aria-hidden="true"
      initial={{ opacity: 0, scale: 0.92, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: 0.55, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
      style={{
        width: '210px',
        height: '165px',
        position: 'relative',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <svg viewBox="0 0 240 190" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ width: '100%', height: '100%', overflow: 'visible' }}>
        <defs>
          <linearGradient id="cardGrad1" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#EEF2FF" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient id="barMint" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#10B981" />
            <stop offset="100%" stopColor="#34D399" />
          </linearGradient>
          <linearGradient id="barCyan" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#0284C7" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
          <linearGradient id="barViolet" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#6D28D9" />
            <stop offset="100%" stopColor="#A78BFA" />
          </linearGradient>
          <linearGradient id="barAmber" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#D97706" />
            <stop offset="100%" stopColor="#FCD34D" />
          </linearGradient>
          <filter id="softFloat" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="10" stdDeviation="12" floodColor="#1E1B4B" floodOpacity="0.24" />
          </filter>
        </defs>

        {/* Soft decorative orbit ring */}
        <circle cx="120" cy="96" r="78" stroke="#FFFFFF" strokeOpacity="0.2" strokeWidth="1.5" strokeDasharray="5 7" />
        <circle cx="120" cy="96" r="56" fill="#FFFFFF" fillOpacity="0.08" />

        {/* Main glass dashboard card */}
        <g filter="url(#softFloat)">
          <rect x="40" y="42" width="154" height="106" rx="18" fill="url(#cardGrad1)" />
          {/* Top mini header dots */}
          <circle cx="58" cy="58" r="3.5" fill="#F43F5E" />
          <circle cx="69" cy="58" r="3.5" fill="#F59E0B" />
          <circle cx="80" cy="58" r="3.5" fill="#10B981" />
          <rect x="130" y="54" width="48" height="8" rx="4" fill="#C7D2FE" />

          {/* Rising colorful analytics bars */}
          <rect x="60" y="108" width="16" height="24" rx="5" fill="url(#barCyan)" />
          <rect x="86" y="92" width="16" height="40" rx="5" fill="url(#barViolet)" />
          <rect x="112" y="78" width="16" height="54" rx="5" fill="url(#barAmber)" />
          <rect x="138" y="68" width="16" height="64" rx="5" fill="url(#barMint)" />
          <rect x="164" y="84" width="14" height="48" rx="5" fill="#818CF8" fillOpacity="0.55" />

          {/* Subtle baseline */}
          <rect x="54" y="135" width="128" height="2.5" rx="1.25" fill="#E2E8F0" />
        </g>

        {/* Floating Graduation Cap Bubble (Top Right) */}
        <motion.g
          animate={{ y: [0, -5, 0] }}
          transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
          filter="url(#softFloat)"
        >
          <rect x="166" y="16" width="52" height="52" rx="16" fill="#F59E0B" />
          <path d="M192 31L207 38.5L192 46L177 38.5L192 31Z" fill="#FFFFFF" />
          <path d="M183 42.5V48.5C183 51 187 53.5 192 53.5C197 53.5 201 51 201 48.5V42.5L192 47L183 42.5Z" fill="#FEF3C7" />
        </motion.g>

        {/* Floating Verified Check Pill (Bottom Left) */}
        <motion.g
          animate={{ y: [0, 5, 0] }}
          transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
          filter="url(#softFloat)"
        >
          <rect x="14" y="120" width="76" height="36" rx="14" fill="#10B981" />
          <circle cx="34" cy="138" r="10" fill="#FFFFFF" fillOpacity="0.22" />
          <path d="M29.5 138L32.8 141.3L38.8 134.8" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="49" y="132" width="28" height="4.5" rx="2.25" fill="#FFFFFF" />
          <rect x="49" y="140" width="18" height="4" rx="2" fill="#D1FAE5" />
        </motion.g>

        {/* Sparkles */}
        <path d="M40 30L43 37L50 40L43 43L40 50L37 43L30 40L37 37L40 30Z" fill="#FDE68A" />
        <circle cx="214" cy="126" r="5" fill="#67E8F9" />
        <circle cx="204" cy="146" r="3" fill="#FDA4AF" />
      </svg>
    </motion.div>
  );
}
