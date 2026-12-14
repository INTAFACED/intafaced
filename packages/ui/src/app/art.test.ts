import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const artDir = resolve(here, '../../assets/art');
const MAX_ART_BYTES = 65_536;

type ArtEntry = { file: string; licence: string; alpha: boolean; width: number; height: number };

describe('Pure Direction B studio art assets', () => {
  // Catches: missing, corrupted, oversized, or untracked studio /art/*.webp files referenced by Pure Direction B primitives; Vite copies static assets without checking WebP headers or licences.
  it('manifest.json matches packages/ui/assets/art and every file is valid WebP under 65 KB', () => {
    const manifest: { assets: Record<string, ArtEntry> } = JSON.parse(readFileSync(join(artDir, 'manifest.json'), 'utf8'));
    const listed = new Set<string>();
    for (const [id, entry] of Object.entries(manifest.assets)) {
      listed.add(entry.file);
      expect(entry.licence, id).toBe('INTAFACED-original');
      const abs = join(artDir, entry.file);
      expect(existsSync(abs), `${id}: ${entry.file}`).toBe(true);
      const bytes = readFileSync(abs);
      expect(bytes.byteLength, `${id} size`).toBeGreaterThan(0);
      expect(bytes.byteLength, `${id} size cap`).toBeLessThanOrEqual(MAX_ART_BYTES);
      expect(bytes.subarray(0, 4).toString('ascii'), `${id} RIFF`).toBe('RIFF');
      expect(bytes.subarray(8, 12).toString('ascii'), `${id} WEBP`).toBe('WEBP');
    }
    const onDisk = readdirSync(artDir)
      .filter((f) => /\.(?:webp|png|svg)$/.test(f))
      .sort();
    expect(onDisk).toEqual([...listed].sort());
  });
});
