import React from 'react';

interface BrandLogoProps {
  size?: number;
  variant?: 'light' | 'dark';
  showWordmark?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 32,
  variant = 'dark',
  showWordmark = true,
}) => {
  return (
    <span className="inline-flex items-center gap-2.5 shrink-0">
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="16" fill="#0D122B" />
        <rect x="1.5" y="1.5" width="61" height="61" rx="14.5" stroke="#243056" strokeWidth="1.5" />
        <path d="M32 11C35.3137 11 38 13.6863 38 17V25H26V17C26 13.6863 28.6863 11 32 11Z" fill="#10B981" />
        <path d="M53 32C53 35.3137 50.3137 38 47 38H39V26H47C50.3137 26 53 28.6863 53 32Z" fill="#2563EB" />
        <path d="M32 53C28.6863 53 26 50.3137 26 47V39H38V47C38 50.3137 35.3137 53 32 53Z" fill="#06B6D4" />
        <path d="M11 32C11 28.6863 13.6863 26 17 26H25V38H17C13.6863 38 11 35.3137 11 32Z" fill="#F22F46" />
        <rect x="24" y="24" width="16" height="16" rx="5" fill="#FFFFFF" />
        <circle cx="32" cy="32" r="3.5" fill="#0D122B" />
      </svg>
      {showWordmark && (
        <span
          className={`text-base font-bold tracking-tight whitespace-nowrap font-display ${
            variant === 'light' ? 'text-white' : 'text-slate-900'
          }`}
        >
          SunMedX Connect
        </span>
      )}
    </span>
  );
};
