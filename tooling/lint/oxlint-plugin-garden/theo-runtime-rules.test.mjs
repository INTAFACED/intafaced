import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const CONFIG = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
const skip = { skip: !existsSync(OXLINT) && 'no node_modules' };

function lint(files) {
  const dir = mkdtempSync(join(tmpdir(), 'garden-theo-runtime-'));
  try {
    const config = { ...CONFIG, jsPlugins: CONFIG.jsPlugins.map((p) => join(ROOT, p)) };
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify(config));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', join(dir, '.oxlintrc.json'), '--format', 'unix', ...Object.keys(files)], {
        cwd: dir,
        encoding: 'utf8',
      });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return out.split('\n').filter((l) => /:\d+:\d+:/.test(l));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const has = (out, file, rule) => out.some((l) => l.startsWith(`${file}:`) && l.includes(rule));

// Catches: regressions in no-unbounded-retry allowing infinite retry loops or Infinity retry limits in product code
test('no-unbounded-retry fires on unbounded retry loops and Infinity helpers, allows bounded retries', skip, () => {
  const out = lint({
    'services/svc-x/src/retry.ts': [
      'export async function badLoop() {',
      '  while (true) {',
      '    await sleep(50);',
      '  }',
      '}',
      'export const badHelper = () => retry(work, { times: Infinity });',
      '',
    ].join('\n'),
    'services/svc-x/src/good.ts': [
      'export async function bounded(signal: AbortSignal) {',
      '  for (let attempt = 0; attempt < 3; attempt++) {',
      '    if (signal.aborted) break;',
      '    await sleep(50);',
      '  }',
      '}',
      '',
    ].join('\n'),
  });
  const hits = out.filter((l) => l.startsWith('services/svc-x/src/retry.ts:') && l.includes('garden(no-unbounded-retry)'));
  assert.equal(hits.length, 2, out.join('\n'));
  assert.ok(hits[0].includes('maxAttempts'));
  assert.ok(!has(out, 'services/svc-x/src/good.ts', 'garden(no-unbounded-retry)'));
});

// Catches: regressions in prefer-redacted-config allowing secret env values in logs, errors, or plain Config.string
test('prefer-redacted-config fires on secret logging, error interpolation, and Config.string', skip, () => {
  const out = lint({
    'services/svc-x/src/secrets.ts': [
      'export function leak(logger: { error: (x: unknown) => void }) {',
      '  logger.error(process.env.API_SECRET);',
      '  const cfg = Config.string("JWT_TOKEN");',
      '  throw new Error(`bad ${process.env.DB_PASSWORD}`);',
      '}',
      '',
    ].join('\n'),
    'services/svc-x/src/safe.ts': [
      'export function safe(logger: { info: (x: unknown) => void }) {',
      '  logger.info({ hasSecret: Boolean(process.env.SERVICE_NAME) });',
      '  return Config.Redacted("JWT_TOKEN");',
      '}',
      '',
    ].join('\n'),
  });
  const hits = out.filter((l) => l.startsWith('services/svc-x/src/secrets.ts:') && l.includes('garden(prefer-redacted-config)'));
  assert.equal(hits.length, 3, out.join('\n'));
  assert.ok(!has(out, 'services/svc-x/src/safe.ts', 'garden(prefer-redacted-config)'));
});

// Catches: regressions in require-error-cause allowing catch blocks to drop original errors when throwing new Errors
test('require-error-cause fires when catch throws new Error without cause or referencing err', skip, () => {
  const out = lint({
    'services/svc-x/src/cause.ts': [
      'export function bad(fn: () => void) {',
      '  try { fn(); } catch (err) { throw new Error("failed"); }',
      '}',
      'export function badPromise(p: Promise<void>) {',
      '  return p.catch(() => { throw new Error("boom"); });',
      '}',
      '',
    ].join('\n'),
    'services/svc-x/src/kept.ts': [
      'export function good(fn: () => void) {',
      '  try { fn(); } catch (err) { throw new Error("failed", { cause: err }); }',
      '}',
      '',
    ].join('\n'),
  });
  const hits = out.filter((l) => l.startsWith('services/svc-x/src/cause.ts:') && l.includes('garden(require-error-cause)'));
  assert.equal(hits.length, 2, out.join('\n'));
  assert.ok(hits[0].includes('cause'));
  assert.ok(!has(out, 'services/svc-x/src/kept.ts', 'garden(require-error-cause)'));
});

// Catches: regressions in no-inline-schema-compile allowing per-call Zod or Effect schema compilation inside functions
test('no-inline-schema-compile fires on z.object and Schema.decodeSync inside functions, allows module scope', skip, () => {
  const out = lint({
    'services/svc-x/src/schema.ts': [
      'export function parse(input: unknown) {',
      '  const s = z.object({ a: z.string(), nested: z.object({ b: z.number() }) });',
      '  const d = Schema.decodeSync(MySchema)(input);',
      '  return [s.parse(input), d];',
      '}',
      '',
    ].join('\n'),
    'services/svc-x/src/hoisted.ts': [
      'const S = z.object({ a: z.string() });',
      'const decode = Schema.decodeSync(MySchema);',
      'export const parse = (x: unknown) => [S.parse(x), decode(x)];',
      '',
    ].join('\n'),
  });
  const hits = out.filter((l) => l.startsWith('services/svc-x/src/schema.ts:') && l.includes('garden(no-inline-schema-compile)'));
  assert.equal(hits.length, 2, out.join('\n'));
  assert.ok(hits[0].includes('module scope'));
  assert.ok(!has(out, 'services/svc-x/src/hoisted.ts', 'garden(no-inline-schema-compile)'));
});
