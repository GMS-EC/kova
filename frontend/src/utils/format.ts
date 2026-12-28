import { tDynamic } from '../i18n';
const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function getActiveLanguage(): 'es' | 'en' {
  if (typeof document !== 'undefined' && document.documentElement.lang === 'en') {
    return 'en';
  }
  return 'es';
}

export function formatDateSpanish(epochSeconds: number): string {
  const d = new Date(epochSeconds * 1000);
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (getActiveLanguage() === 'en') {
    const month = MONTHS_EN[d.getMonth()] || '';
    return `${month} ${day}, ${hh}:${mm}`;
  }
  const month = MONTHS_ES[d.getMonth()] || '';
  return `${day} de ${month} a las ${hh}:${mm}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(1)} ${units[idx]}`;
}

export function getExtension(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.tar.gz')) return 'tar.gz';
  const idx = lower.lastIndexOf('.');
  if (idx <= 0 || idx === lower.length - 1) return '';
  return lower.slice(idx + 1);
}

export function isImageFile(filename: string): boolean {
  const ext = getExtension(filename);
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'].includes(ext);
}

export function isVideoFile(filename: string): boolean {
  const ext = getExtension(filename);
  return ['mp4', 'webm', 'mkv', 'mov', 'ogv', 'm4v'].includes(ext);
}

export function isAudioFile(filename: string): boolean {
  const ext = getExtension(filename);
  return ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'].includes(ext);
}

export function isPdfFile(filename: string): boolean {
  return getExtension(filename) === 'pdf';
}

export function isOfficeFile(filename: string): boolean {
  const ext = getExtension(filename);
  return ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf'].includes(ext);
}

export function getOfficeTypeLabel(filename: string): string {
  const ext = getExtension(filename);
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return tDynamic('Documento de texto (Microsoft Word / Office)');
  if (['xls', 'xlsx', 'ods'].includes(ext)) return tDynamic('Hoja de cálculo (Microsoft Excel / Office)');
  if (['ppt', 'pptx', 'odp'].includes(ext)) return tDynamic('Presentación (Microsoft PowerPoint / Office)');
  return tDynamic('Archivo');
}
