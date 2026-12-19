import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { rawCustomerText } from './customer-words';
import { FROZEN, renderPart, type Part } from './harness';
import { fileOf, STATES } from './parts';
import { foldPhone, unfoldPhone } from './phone-lines';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'], now: FROZEN });
if (!(globalThis as { gc?: unknown }).gc) throw new Error('the render recording needs --expose-gc: run it with vitest.render.config.ts');

const DIR = 'render-record';
const RECORD = process.env.RENDER_RECORD === '1';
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
const PIECES = 6;
const differing: string[] = [];
const missing: string[] = [];
let matched = 0;
let stale: string[] = [];

const withoutWholeAppNumbers = (html: string) => html.replace(/(?:&lt;1|\d{1,3})(?=% written|% of the app)/g, '{share}');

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

export function compareParts(k: number) {
  const parts = everyPart.filter((_, i) => i % PIECES === k - 1);
  describe('the Customer app renders what main recorded, part by part', () => {
    if (RECORD) mkdirSync(DIR, { recursive: true });

    it.each(parts.map((part) => [part.name, part]))('%s', async (_name, part) => {
      const drawn = `${lines(await renderPart(part as Part))}\n`;
      expect(rawCustomerText((part as Part).name, drawn), `${(part as Part).name} shows text no customer should read`).toEqual([]);
      const now = foldPhone(drawn);
      expect(unfoldPhone(now) === drawn, `${(part as Part).name}: the phone's page can't be rebuilt from its recording`).toBe(true);
      const path = `${DIR}/${fileOf((part as Part).name)}`;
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
        `${JSON.stringify({ parts: parts.length, matched, differences: parts.length - matched + stale.length, differing, missing, stale }, null, 2)}\n`,
      );
    });
  });
}
