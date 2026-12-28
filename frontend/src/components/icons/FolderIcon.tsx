import React from 'react';

interface FolderIconProps {
  name: string;
  size?: number;
  className?: string;
}

function getFolderVariant(name: string): 'appdata' | 'documents' | 'downloads' | 'gallery' | 'media' | 'default' {
  const n = name.toLowerCase();
  if (n.includes('appdata') || n.includes('docker')) return 'appdata';
  if (n === 'documents' || n === 'documentos' || n.includes('docs')) return 'documents';
  if (n === 'downloads' || n === 'descargas') return 'downloads';
  if (n === 'gallery' || n === 'galeria' || n === 'pictures' || n === 'fotos' || n === 'imagenes') return 'gallery';
  if (n === 'media' || n === 'videos' || n === 'movies' || n === 'peliculas') return 'media';
  return 'default';
}

export const FolderIcon: React.FC<FolderIconProps> = React.memo(({ name, size = 84, className = '' }) => {
  const variant = getFolderVariant(name);
  const height = Math.round(size * 0.8);
  const uid = React.useId().replace(/:/g, '');

  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 84 68"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`tab_${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0E7490" />
          <stop offset="100%" stopColor="#155E75" />
        </linearGradient>
        <linearGradient id={`body_${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#22D3EE" />
          <stop offset="100%" stopColor="#0891B2" />
        </linearGradient>
      </defs>

      <path
        d="M6 10C6 6.68629 8.68629 4 12 4H30.5C32.4 4 34.2 4.89 35.35 6.4L39.6 12H72C75.3137 12 78 14.6863 78 18V22H6V10Z"
        fill={`url(#tab_${uid})`}
      />

      <rect
        x="6"
        y="16"
        width="72"
        height="46"
        rx="7"
        fill={`url(#body_${uid})`}
      />

      <path
        d="M13 17H71C74.3 17 77 19.7 77 23V24H7V23C7 19.7 9.7 17 13 17Z"
        fill="white"
        fillOpacity="0.18"
      />

      {variant === 'appdata' && (
        <g transform="translate(27, 24)">
          <path d="M15 2L28 9.5V22.5L15 30L2 22.5V9.5L15 2Z" fill="white" fillOpacity="0.95" />
          <path d="M15 2L28 9.5L15 17L2 9.5L15 2Z" fill="white" />
          <path d="M15 17L28 9.5V22.5L15 30V17Z" fill="#ECFEFF" />
          <path d="M15 17L2 9.5V22.5L15 30V17Z" fill="#CFFAFE" />
        </g>
      )}

      {variant === 'documents' && (
        <g fill="white" fillOpacity="0.95">
          <rect x="24" y="27" width="36" height="4.5" rx="2.25" />
          <rect x="24" y="36" width="28" height="4.5" rx="2.25" />
          <rect x="24" y="45" width="32" height="4.5" rx="2.25" />
        </g>
      )}

      {variant === 'downloads' && (
        <g stroke="white" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="42" y1="27" x2="42" y2="45" />
          <polyline points="33,37 42,46 51,37" />
          <line x1="29" y1="52" x2="55" y2="52" strokeOpacity="0.8" />
        </g>
      )}

      {variant === 'gallery' && (
        <g>
          <path
            d="M18 52L35 33L46 44L53 37L66 52H18Z"
            fill="white"
            fillOpacity="0.95"
          />
          <circle cx="56" cy="29" r="5" fill="white" fillOpacity="0.9" />
        </g>
      )}

      {variant === 'media' && (
        <g>
          <path
            d="M35 28.5C35 26.9 36.75 25.95 38.1 26.8L54.2 36.8C55.45 37.58 55.45 39.42 54.2 40.2L38.1 50.2C36.75 51.05 35 50.1 35 48.5V28.5Z"
            fill="white"
            fillOpacity="0.95"
          />
        </g>
      )}
    </svg>
  );
});
