import React, { useState } from 'react';
import { api } from '../../api/client';
import type { FileItem } from '../../types';
import { getExtension } from '../../utils/format';

interface FileTypeIconProps {
  item: FileItem;
  size?: number;
  showThumbnail?: boolean;
}

function getBadgeStyle(ext: string): { label: string; bg: string } {
  const e = ext.toLowerCase();
  if (e === 'py') return { label: 'PY', bg: '#3776AB' };
  if (e === 'json') return { label: 'JSON', bg: '#D97706' };
  if (e === 'yml' || e === 'yaml') return { label: 'YML', bg: '#7C3AED' };
  if (e === 'env') return { label: 'ENV', bg: '#059669' };
  if (e === 'sh' || e === 'bash') return { label: 'SH', bg: '#334155' };
  if (['zip', 'tar', 'tar.gz', 'tgz', 'gz', '7z', 'rar'].includes(e)) return { label: e === 'tar.gz' ? 'TGZ' : e.toUpperCase(), bg: '#CA8A04' };
  if (e === 'pdf') return { label: 'PDF', bg: '#DC2626' };
  if (['mp4', 'mkv', 'webm', 'mov', 'avi'].includes(e)) return { label: e.toUpperCase(), bg: '#2563EB' };
  if (['mp3', 'wav', 'flac', 'ogg', 'm4a'].includes(e)) return { label: e.toUpperCase(), bg: '#9333EA' };
  if (['js', 'mjs', 'cjs'].includes(e)) return { label: 'JS', bg: '#EAB308' };
  if (['ts', 'tsx'].includes(e)) return { label: 'TS', bg: '#0284C7' };
  if (['html', 'htm'].includes(e)) return { label: 'HTML', bg: '#EA580C' };
  if (e === 'css') return { label: 'CSS', bg: '#2563EB' };
  if (e === 'sql') return { label: 'SQL', bg: '#0891B2' };
  if (e === 'csv') return { label: 'CSV', bg: '#16A34A' };
  if (e === 'md') return { label: 'MD', bg: '#475569' };
  if (e === 'log') return { label: 'LOG', bg: '#64748B' };
  if (e === 'txt') return { label: 'TXT', bg: '#64748B' };
  return { label: e ? e.slice(0, 4).toUpperCase() : 'FILE', bg: '#8B929E' };
}

export const FileTypeIcon: React.FC<FileTypeIconProps> = React.memo(({
  item,
  size = 64,
  showThumbnail = true,
}) => {
  const [thumbError, setThumbError] = useState(false);

  if (showThumbnail && item.has_thumbnail && !thumbError) {
    return (
      <div
        style={{ width: size, height: size }}
        className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shadow-xs flex items-center justify-center"
      >
        <img
          src={api.thumbnailUrl(item.path)}
          alt={item.name}
          loading="lazy"
          decoding="async"
          onError={() => setThumbError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  const ext = getExtension(item.name);
  const badge = getBadgeStyle(ext);
  const width = Math.round(size * 0.82);

  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 56 68"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M8 4C5.79086 4 4 5.79086 4 8V60C4 62.2091 5.79086 64 8 64H48C50.2091 64 52 62.2091 52 60V20L36 4H8Z"
        fill="var(--bg-elevated)"
        stroke="var(--border-menu)"
        strokeWidth="2"
      />
      <path d="M36 4V16C36 18.2091 37.7909 20 40 20H52" fill="var(--bg-sidebar)" />
      <path d="M36 4V16C36 18.2091 37.7909 20 40 20H52" stroke="var(--border-menu)" strokeWidth="2" />
      <rect x="9" y="34" width="38" height="18" rx="4" fill={badge.bg} />
      <text
        x="28"
        y="46.5"
        textAnchor="middle"
        fill="white"
        fontSize={badge.label.length > 3 ? '9.5' : '11'}
        fontWeight="700"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        {badge.label}
      </text>
    </svg>
  );
});
