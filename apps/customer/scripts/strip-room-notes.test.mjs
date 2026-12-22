import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stripRoomNotes, stripRoomNotesSource } from './strip-contracts.mjs';

const app = new URL('../src/app/', import.meta.url);
const files = ['feature-registry.ts', ...readdirSync(new URL('rooms/', app)).map((name) => `rooms/${name}`)].filter(
  (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
);
const kept = (code) => code.match(/\b(?:status|paths|feature|waitsFor|needs|tab): .+/g);

describe('the notes on our rooms', () => {
  // Catches: a build step that takes a room's status or address out with its note, so a room hidden from customers opens to them; the page still builds.
  it('leave the customer build, and what opens or hides a room stays', () => {
    const read = files.map((name) => {
      const url = new URL(name, app);
      const code = readFileSync(url, 'utf8');
      return { code, out: stripRoomNotesSource(url.pathname, code) ?? code };
    });
    expect(read.some(({ code }) => code.includes('Real-app journeys run'))).toBe(true);
    for (const { code, out } of read) {
      expect(out).not.toContain('Real-app journeys run');
      expect(kept(out)).toEqual(kept(code));
    }
  });

  // Catches: the notes missing from /dev/features on the local test stack, where we read them.
  it('stay in a local test build', () => {
    const url = new URL('feature-registry.ts', app);
    expect(stripRoomNotes({ VITE_LOCAL_TEST: '1' }).transform(readFileSync(url, 'utf8'), url.pathname)).toBeNull();
  });
});
