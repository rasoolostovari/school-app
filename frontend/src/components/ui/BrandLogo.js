'use client';

export default function BrandLogo({ size = 40, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ecCrestBg" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4f46e5" />
          <stop offset="55%" stopColor="#7c3aed" />
          <stop offset="100%" stopColor="#0ea5e9" />
        </linearGradient>
        <linearGradient id="ecCrestGold" x1="10" y1="10" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="55%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#f97316" />
        </linearGradient>
        <linearGradient id="ecRim" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="rgba(255,255,255,0.65)" />
          <stop offset="50%" stopColor="rgba(255,255,255,0.18)" />
          <stop offset="100%" stopColor="rgba(125,211,252,0.55)" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="46" height="46" rx="13" fill="url(#ecCrestBg)" />
      <rect x="1" y="1" width="46" height="46" rx="13" stroke="url(#ecRim)" strokeWidth="1.25" />
      <path
        d="M24 11L38.5 18.2L24 25.4L9.5 18.2L24 11Z"
        fill="url(#ecCrestGold)"
      />
      <path
        d="M14.5 22.8V29.8C14.5 31.6 18.75 34.4 24 34.4C29.25 34.4 33.5 31.6 33.5 29.8V22.8L24 27.6L14.5 22.8Z"
        fill="rgba(255,255,255,0.92)"
      />
      <path
        d="M35.5 19.6V29.5"
        stroke="url(#ecCrestGold)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="35.5" cy="30.6" r="1.8" fill="url(#ecCrestGold)" />
    </svg>
  );
}
