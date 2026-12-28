import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  getExtension,
  isAudioFile,
  isImageFile,
  isOfficeFile,
  isPdfFile,
  isVideoFile,
} from './format';

describe('formatBytes', () => {
  it('handles zero, negative, and non-finite values', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-10)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('0 B');
  });

  it('formats bytes and binary multiples', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5.0 GB');
  });
});

describe('getExtension', () => {
  it('handles normal extensions, tar.gz, dotfiles, and no extension', () => {
    expect(getExtension('photo.JPG')).toBe('jpg');
    expect(getExtension('backup.tar.gz')).toBe('tar.gz');
    expect(getExtension('.env')).toBe('');
    expect(getExtension('README')).toBe('');
    expect(getExtension('trailing.')).toBe('');
  });
});

describe('file type helpers', () => {
  it('classifies images, videos, audio, pdf, and office files', () => {
    expect(isImageFile('cat.webp')).toBe(true);
    expect(isImageFile('cat.mp4')).toBe(false);

    expect(isVideoFile('clip.mkv')).toBe(true);
    expect(isVideoFile('clip.mp3')).toBe(false);

    expect(isAudioFile('song.flac')).toBe(true);
    expect(isAudioFile('song.pdf')).toBe(false);

    expect(isPdfFile('manual.PDF')).toBe(true);
    expect(isPdfFile('manual.docx')).toBe(false);

    expect(isOfficeFile('sheet.xlsx')).toBe(true);
    expect(isOfficeFile('doc.odt')).toBe(true);
    expect(isOfficeFile('notes.txt')).toBe(false);
  });
});
