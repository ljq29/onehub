import React, { useEffect, useId, useState } from 'react';
import { useBranding } from '@/contexts/BrandingContext';

export interface BrandLogoProps {
  variant: 'sidebar' | 'auth';
  srcOverride?: string | null;
}

const OneHubMark: React.FC<{ size: number }> = ({ size }) => {
  const gradientId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="2" y1="2" x2="62" y2="62" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6366F1" />
          <stop offset="1" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${gradientId})`} />
      <g stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round">
        <path d="M32 32V13" />
        <path d="M32 32H51" />
        <path d="M32 32V51" />
        <path d="M32 32H13" />
      </g>
      <circle cx="32" cy="13" r="5" fill="#FFFFFF" />
      <circle cx="51" cy="32" r="5" fill="#FFFFFF" />
      <circle cx="32" cy="51" r="5" fill="#FFFFFF" />
      <circle cx="13" cy="32" r="5" fill="#FFFFFF" />
      <circle cx="32" cy="32" r="10.5" fill="#FFFFFF" />
      <circle cx="32" cy="32" r="5.2" fill="#6D28D9" />
    </svg>
  );
};

const BrandLogo: React.FC<BrandLogoProps> = ({ variant, srcOverride }) => {
  const { logoUrl, dashboardTitle } = useBranding();
  const effectiveUrl = srcOverride !== undefined ? srcOverride : logoUrl;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    setFailedUrl(null);
  }, [effectiveUrl]);

  const showImage = Boolean(effectiveUrl && failedUrl !== effectiveUrl);

  if (variant === 'sidebar') {
    if (showImage && effectiveUrl) {
      return (
        <div className="grid shrink-0 h-7 w-7 place-items-center overflow-hidden rounded-md">
          <img
            src={effectiveUrl}
            alt={dashboardTitle}
            className="h-7 w-7 object-contain"
            onError={() => setFailedUrl(effectiveUrl)}
          />
        </div>
      );
    }

    return (
      <div className="grid shrink-0 h-7 w-7 place-items-center">
        <OneHubMark size={28} />
      </div>
    );
  }

  if (showImage && effectiveUrl) {
    return (
      <div
        className="relative grid place-items-center overflow-hidden"
        style={{
          width: 44,
          height: 44,
          borderRadius: 10,
        }}
      >
        <img
          src={effectiveUrl}
          alt={dashboardTitle}
          className="h-full w-full object-contain"
          onError={() => setFailedUrl(effectiveUrl)}
        />
      </div>
    );
  }

  return (
    <div
      className="relative grid place-items-center"
      style={{
        width: 44,
        height: 44,
        borderRadius: 10,
      }}
    >
      <OneHubMark size={44} />
    </div>
  );
};

export default BrandLogo;
