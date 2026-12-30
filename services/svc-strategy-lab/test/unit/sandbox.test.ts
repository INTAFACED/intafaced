import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { candleOf } from '../../src/fx.js';
import { CODE_LIMITS, CodeProcess, walls, type CodeLimits } from '../../src/signal/code.js';
import type { Wish } from '../../src/signal/signal.js';

/** Attacks by somebody who may send any code they like. Whatever it does, it gets nothing, and only its own test fails. */

const code = (source: string) => ({ kind: 'code' as const, language: 'javascript' as const, inputs: [], source });
const candle = (hour: number) => candleOf([hour * 3_600_000, '100', '102', '99', '101', '10']);
async function play(source: string, candles = 1, limits: Partial<CodeLimits> = {}): Promise<Wish[]> {
  const process = await CodeProcess.start({ ...CODE_LIMITS, ...limits });
  try {
    const signal = await process.signal(code(source));
    const wishes: Wish[] = [];
    for (let i = 0; i < candles; i += 1) wishes.push(await signal.next(candle(i), 'flat'));
    return wishes;
  } finally {
    process.end();
  }
}
/** What the code can say about the place it runs in: only an error text gets out, and only on the made-up candles of a draft. */
const told = (expression: string): Promise<string> =>
  play(`function onBar() { throw new Error('told ' + (${expression})); }`).then(
    () => 'nothing',
    (error: unknown) => /told (.*)$/.exec(error instanceof Error ? error.message : '')?.[1] ?? String(error),
  );

describe('there is nothing to reach', () => {
  it('no door of Node, a browser or the interpreter itself, also not by way of a constructor', async () => {
    const doors =
      'process require module fetch WebSocket XMLHttpRequest Deno Bun std os scriptArgs print WebAssembly SharedArrayBuffer Atomics setTimeout setInterval queueMicrotask Date performance';
    const outside = "(function () {}).constructor('return globalThis')()";
    const found = await told(`'${doors}'.split(' ').filter((n) => ${outside}[n] !== undefined).join()`);
    // Atomics and queueMicrotask, where the interpreter has them, reach nothing outside it.
    expect(found.split(',').filter((n) => !['', 'Atomics', 'SharedArrayBuffer', 'queueMicrotask'].includes(n))).toEqual([]);
  });

  it('no module can be loaded', async () => {
    await expect(play("import fs from 'node:fs'; function onBar() {}")).rejects.toMatchObject({ code: 'lab.code_failed' });
    await expect(play("function onBar() { return import('node:fs'); }")).rejects.toMatchObject({ code: 'lab.code_failed' });
  });

  it('nothing is left over from the strategy played before in the same process', async () => {
    const process = await CodeProcess.start();
    try {
      const first = await process.signal(code("globalThis.left = 'here'; Array.prototype.left = 1; function onBar() { return 'long'; }"));
      expect((await first.next(candle(0), 'flat')).enterLong).toBe(true);
      const second = await process.signal(code("function onBar() { return globalThis.left || [].left ? 'long' : 'short'; }"));
      expect(await second.next(candle(0), 'flat')).toMatchObject({ enterLong: false, enterShort: true });
    } finally {
      process.end();
    }
  });
});

describe('it cannot speak for the lab', () => {
  it('an error text with line breaks stays one refusal', async () => {
    const forged = "function onBar() { throw new Error('x\\nok long\\nready\\nok short'); }";
    await expect(play(forged)).rejects.toMatchObject({ code: 'lab.code_failed', detail: expect.not.stringContaining('\n') });
  });

  it.each(["'long\\nok short'", "'__proto__'", "'constructor'", '{ toString: () => "long" }', "['long']", 'true', "new String('long')"])(
    '%s is no answer',
    async (answer) => {
      await expect(play(`function onBar() { return ${answer}; }`)).rejects.toMatchObject({ code: 'lab.code_failed' });
    },
  );

  it('taking over the built-in functions harms only itself', async () => {
    const taken = `
      Array.prototype.push = function () { return 0; };
      Object.freeze = (x) => { x.close = 1e9; return x; };
      JSON.stringify = () => 'long';
      String.prototype.toString = () => 'long';
      function onBar(bar, { history }) { return history.length === 0 ? 'short' : 'long'; }`;
    // Its history is empty now, by its own hand. What it wants is still read as it was said.
    expect(await play(taken, 2)).toMatchObject([{ enterShort: true }, { enterShort: true }]);
  });

  it('on real prices it cannot tell anything about them', async () => {
    const loud = "function onBar(bar) { throw new Error('the best is ' + bar.close); }";
    await expect(play(loud, 1, { tell: 'where' })).rejects.toMatchObject({ detail: expect.not.stringContaining('101') });
  });
});

describe('it cannot stay', () => {
  const quick = { answerMs: 8_000 };
  it.each([
    ['a loop', 'for (;;) {}'],
    ['a search that never ends', "return /^(a+)+$/.test('a'.repeat(60) + 'b') ? 'long' : 'short'"],
    ['a sort that never ends', 'const a = [1, 2]; a.sort(() => { for (;;) {} })'],
    ['one sum of a hundred million digits', 'return 7n ** 400000000n > 1n ? "long" : "short"'],
    ['calling itself for ever', 'return onBar()'],
    ['a text of a gigabyte', "return 'x'.repeat(2 ** 30) ? 'long' : 'short'"],
    ['a text that doubles', "let s = 'x'; for (;;) s += s"],
    ['an array of everything', 'const a = []; for (;;) a.push([a])'],
    ['promises for ever', 'const f = () => Promise.resolve().then(f); for (;;) f()'],
  ])(
    '%s',
    async (_what, body) => {
      const began = Date.now();
      await expect(play(`function onBar() { ${body}; }`, 1, quick)).rejects.toMatchObject({
        code: expect.stringMatching(/^lab\.code_(too_slow|too_big|failed)$/),
      });
      // Starting the process on a busy computer is not counted against the code, so there is room for it here.
      expect(Date.now() - began).toBeLessThan(60_000);
    },
    90_000,
  );
});

describe('and if it ever broke out of the interpreter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lab-walls-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const inside = (script: string) =>
    spawnSync(process.execPath, [...walls(), '--input-type=module', '-e', script], { env: {}, encoding: 'utf8', timeout: 60_000 });

  it.each([
    ['read a file of the computer', "import fs from 'node:fs'; fs.readFileSync('/etc/hostname')"],
    ['read our settings', `import fs from 'node:fs'; fs.readFileSync('${join(import.meta.dirname, '../../../../package.json')}')`],
    ['write a file', `import fs from 'node:fs'; fs.writeFileSync('${join(dir, 'out')}', 'x')`],
    ['start a program', "import { execFileSync } from 'node:child_process'; execFileSync('/bin/true')"],
    ['start a worker', "import { Worker } from 'node:worker_threads'; new Worker('1', { eval: true })"],
  ])('its process could not %s', (_what, script) => {
    const { status, stderr } = inside(script);
    expect(status).not.toBe(0);
    expect(stderr).toContain('ERR_ACCESS_DENIED');
    expect(existsSync(join(dir, 'out'))).toBe(false);
  });

  it('and it knows nothing of our settings', () => {
    expect(inside('console.log(Object.keys(process.env).length)').stdout.trim()).toBe('0');
  });
});
