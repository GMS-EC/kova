import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import type { FileItem } from '../../types';

interface ImageViewerProps {
  images: FileItem[];
  initialPath: string;
  onClose: () => void;
}

export const ImageViewer: React.FC<ImageViewerProps> = ({ images, initialPath, onClose }) => {
  const { t } = useI18n();
  const [idx, setIdx] = useState(() => Math.max(0, images.findIndex((i) => i.path === initialPath)));
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [slideshow, setSlideshow] = useState(false);

  const current = images[idx];

  const prev = () => {
    setIdx((i) => (i > 0 ? i - 1 : images.length - 1));
    setZoom(1);
    setRotation(0);
  };
  const next = () => {
    setIdx((i) => (i < images.length - 1 ? i + 1 : 0));
    setZoom(1);
    setRotation(0);
  };

  useEffect(() => {
    if (!slideshow || images.length <= 1) return;
    const timer = window.setInterval(() => {
      setIdx((i) => (i < images.length - 1 ? i + 1 : 0));
      setZoom(1);
      setRotation(0);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [slideshow, images.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, z + 0.25));
      else if (e.key === '-') setZoom((z) => Math.max(0.25, z - 0.25));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!current) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/90 text-white flex flex-col">
      <div className="flex items-center justify-between px-5 py-3 bg-black/40 backdrop-blur-sm">
        <span className="text-[14px] font-medium truncate">
          {current.name} ({idx + 1}/{images.length})
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}
            className="p-2 rounded-full hover:bg-white/15"
            title={t('Alejar')}
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-[12px] w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
            className="p-2 rounded-full hover:bg-white/15"
            title={t('Acercar')}
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className="p-2 rounded-full hover:bg-white/15"
            title={t('Rotar')}
          >
            <RotateCw className="w-4 h-4" />
          </button>
          {images.length > 1 && (
            <button
              type="button"
              onClick={() => setSlideshow((s) => !s)}
              className="p-2 rounded-full hover:bg-white/15"
              title={slideshow ? t('Pausar presentación') : t('Iniciar presentación (slideshow)')}
            >
              {slideshow ? <Pause className="w-4 h-4 text-cyan-400" /> : <Play className="w-4 h-4" />}
            </button>
          )}
          <a
            href={api.downloadUrl(current.path, false)}
            className="p-2 rounded-full hover:bg-white/15"
            title={t('Descargar')}
          >
            <Download className="w-4 h-4" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-white/15 ml-1"
            title={t('Cerrar')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 flex items-center justify-center overflow-hidden p-4">
        {images.length > 1 && (
          <button
            type="button"
            onClick={prev}
            className="absolute left-4 p-3 rounded-full bg-black/50 hover:bg-black/75 z-10"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <img
          src={api.downloadUrl(current.path, true)}
          alt={current.name}
          style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
          className="max-h-full max-w-full object-contain transition-transform duration-150 select-none"
        />

        {images.length > 1 && (
          <button
            type="button"
            onClick={next}
            className="absolute right-4 p-3 rounded-full bg-black/50 hover:bg-black/75 z-10"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>
    </div>
  );
};
