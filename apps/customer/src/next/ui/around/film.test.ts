// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { film, forget } from './film.ts';
import { PAGES, type Film } from './pages.ts';

const bytes = new TextEncoder().encode('every picture of it');
const reel = (sha256: string): Film => ({ files: [{ type: 'video/mp4', src: '/one.mp4', sha256 }], first: '', last: '' });
const shown = vi.fn(() => 'blob:film');

beforeEach(() => {
  forget();
  shown.mockClear();
  URL.createObjectURL = shown;
  URL.revokeObjectURL = () => undefined;
  HTMLMediaElement.prototype.canPlayType = () => 'probably';
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(bytes)));
});

// Catches: a film that somebody put in the place of ours, without a change that anybody read.
it('plays the bytes whose sum stands in the code, and no others', async () => {
  const sum = createHash('sha256').update(bytes).digest('hex');
  await expect(film(reel(sum))).resolves.toBe('blob:film');
  expect(shown).toHaveBeenCalledTimes(1);
  const other = createHash('sha256').update('every picture of it.').digest('hex');
  await expect(film(reel(other))).rejects.toThrow('not the bytes');
  expect(shown).toHaveBeenCalledTimes(1);
});

// Catches: an address that says one sum while the page asks for another, and two pages that show the same film.
it('names the sum of every film in its address', () => {
  const files = PAGES.flatMap((page) => page.film.files);
  for (const { src, sha256 } of files) {
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(src.endsWith(`.${sha256}.mp4`)).toBe(true);
  }
  expect(new Set(files.map((file) => file.sha256)).size).toBe(files.length);
});
