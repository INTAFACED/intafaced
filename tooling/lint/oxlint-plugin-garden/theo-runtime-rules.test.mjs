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
