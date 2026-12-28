import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('PWA manifest & icons', () => {
  it('defines valid web manifest with required icons', () => {
    const publicDir = resolve(process.cwd(), 'public');
    const manifestPath = resolve(publicDir, 'manifest.webmanifest');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
      name?: string;
      start_url?: string;
      display?: string;
      icons?: { src: string; sizes: string; type?: string }[];
    };

    expect(manifest.name).toBe('Kova');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons?.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons?.some((i) => i.sizes === '512x512')).toBe(true);
    for (const icon of manifest.icons || []) {
      expect(existsSync(resolve(publicDir, icon.src.replace(/^\//, '')))).toBe(true);
    }
  });
});
