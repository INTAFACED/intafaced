/**
 * The Customer app's rendered output, part by part: every room the look gate draws (its `sweepRoutes`) and the
 * named states in parts.ts, signed in as the look gate's TEST account at its frozen time, each compared with the markup
 * main recorded in apps/customer/render-record/. A difference fails its part and prints the first lines that differ.
 * The parts are drawn in PIECES test files, render-1.compare.tsx and on, so as many workers draw them at once.
 *
 *   pnpm --filter @intafaced/customer render:compare    compare (RENDER_RESULT=<file> also writes each piece's result as JSON, <file>.<k>)
 *   pnpm --filter @intafaced/customer render:record     record again: the changed files are the change in what people see
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { rawCustomerText } from './customer-words';
import { FROZEN, renderPart, type Part } from './harness';
import { fileOf, STATES } from './parts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// From the look gate's frozen time, never the real one, even before the harness sets it for a part.
vi.useFakeTimers({ toFake: ['Date'], now: FROZEN });
// 203 parts in one worker peak at 1.8 GB without the harness's collection (harness.tsx collectAbove).
if (!(globalThis as { gc?: unknown }).gc) throw new Error('the render recording needs --expose-gc: run it with vitest.render.config.ts');

// Paths from the package root, where vitest runs (happy-dom's URL can't make a file path from import.meta.url).
const DIR = 'render-record';
const RECORD = process.env.RENDER_RECORD === '1';
// The look gate's own list, read in Node: the same rooms it draws, no second list to keep in step.
const routes: string[] = JSON.parse(
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { sweepRoutes } from '../../tooling/ci/look-gate/rooms.mjs'; console.log(JSON.stringify(sweepRoutes()))",
    ],
    { encoding: 'utf8' },
  ),
);
const everyPart: Part[] = [...routes.map((route) => ({ name: route, route })), ...STATES];
const files = new Set(everyPart.map((part) => fileOf(part.name)));
/** The test files the parts are drawn in: render-1.compare.tsx to render-<PIECES>.compare.tsx. */
const PIECES = 6;
const differing: string[] = [];
const missing: string[] = [];
let matched = 0;
let stale: string[] = [];

/**
 * A whole-app number leaves each room's record: the language menu's written share ("español · 44% written", "44% of the
 * app") counts every string in the app, so any change adding words moved /login's record, and two such changes, each
 * green alone, turned main red together. The room's own markup is still compared; language-options.test.ts holds how
 * the share is measured and language-menu.render.test.tsx that each written language shows it.
 */
const withoutWholeAppNumbers = (html: string) => html.replace(/(?:&lt;1|\d{1,3})(?=% written|% of the app)/g, '{share}');

/** One line per tag, so a difference reads as the lines that changed. */
const lines = (html: string) => withoutWholeAppNumbers(html).replace(/></g, '>\n<');

function firstDifferences(recorded: string, now: string) {
  const a = recorded.split('\n');
  const b = now.split('\n');
  const at = a.findIndex((line, i) => line !== b[i]);
  const from = at === -1 ? Math.min(a.length, b.length) : at;
  return [
    `first difference at line ${from + 1}:`,
    ...a.slice(from, from + 3).map((l) => `- ${l.slice(0, 200)}`),
    ...b.slice(from, from + 3).map((l) => `+ ${l.slice(0, 200)}`),
  ].join('\n');
}

/** Piece `k` of PIECES: every PIECES-th part from the k-th; piece 1 also holds the check for stale recordings. */
export function compareParts(k: number) {
  const parts = everyPart.filter((_, i) => i % PIECES === k - 1);
  describe('the Customer app renders what main recorded, part by part', () => {
    if (RECORD) mkdirSync(DIR, { recursive: true });

    it.each(parts.map((part) => [part.name, part]))('%s', async (_name, part) => {
      const now = `${lines(await renderPart(part as Part))}\n`;
      // What a customer reads carries no raw id, internal code or placeholder address (customer-words.ts), recorded or not.
      expect(rawCustomerText((part as Part).name, now), `${(part as Part).name} shows text no customer should read`).toEqual([]);
      const path = `${DIR}/${fileOf((part as Part).name)}`;
      // A render that never settled is a moment, not the room: recording it would replace the room's record with a
      // loading frame that every later compare then accepts. Fail instead, so the run is repeated, not committed.
      if (RECORD && now.startsWith('<!-- never settled -->'))
        throw new Error(
          `${(part as Part).name} never settled: not recorded. Run render:record again; if it repeats, the room never finishes loading`,
        );
      if (RECORD) return writeFileSync(path, now);
      if (!existsSync(path)) {
        missing.push((part as Part).name);
        throw new Error(`${path} is not recorded: run render:record and commit it`);
      }
      const recorded = readFileSync(path, 'utf8');
      if (recorded !== now) {
        differing.push((part as Part).name);
        expect.fail(`${(part as Part).name} renders differently from ${path}\n${firstDifferences(recorded, now)}`);
      }
      matched++;
    });

    if (k === 1)
      it('records no part that no longer exists', () => {
        stale = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.html') && !files.has(f)) : [];
        if (RECORD) return stale.forEach((f) => rmSync(`${DIR}/${f}`));
        expect(stale, 'recordings with no part: delete them with render:record').toEqual([]);
      });

    afterAll(() => {
      if (RECORD || !process.env.RENDER_RESULT) return;
      writeFileSync(
        `${process.env.RENDER_RESULT}.${k}`,
        // Every part that did not match counts, whatever stopped it (a difference, no recording, a throw, a timeout).
        `${JSON.stringify({ parts: parts.length, matched, differences: parts.length - matched + stale.length, differing, missing, stale }, null, 2)}\n`,
      );
    });
  });
}
