interface LogoProps {
  size?: number;
  className?: string;
}

/** 应用 Logo（与 build/appicon.png 同一视觉） */
export default function Logo({ size = 32, className }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
    >
      <defs>
        <linearGradient id="cd-logo-bg" x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#23a56e" />
          <stop offset="1" stopColor="#146347" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#cd-logo-bg)" />
      <rect x="2" y="2" width="60" height="60" rx="15" stroke="#ffffff" strokeOpacity="0.18" strokeWidth="1.5" />
      <path d="M32 10.5L46.5 26H38.2V36.5H25.8V26H17.5L32 10.5Z" fill="#ffffff" />
      <rect x="14" y="43" width="36" height="3.4" rx="1.7" fill="#ffffff" fillOpacity="0.95" />
      <rect x="14" y="50" width="23" height="3.4" rx="1.7" fill="#ffffff" fillOpacity="0.55" />
    </svg>
  );
}
