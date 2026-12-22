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
  const dir = mkdtempSync(join(tmpdir(), 'garden-theo-ui-'));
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

// Catches: no-em-dash-copy letting an em dash into customer copy, or firing on copy without one; types and existing tests read no copy
test('an em dash in customer copy is refused with its fix; copy without one passes', skip, () => {
  const f = 'apps/customer/src/shared/bad-ui.tsx';
  const g = 'apps/customer/src/shared/good-ui.tsx';
  const out = lint({
    [f]: 'export const Bad = () => <span>Hello — world</span>;\n',
    [g]: 'export const Good = () => <span>Hello, world</span>;\n',
  });
  assert.ok(has(out, f, 'garden(no-em-dash-copy)'), out.join('\n'));
  assert.ok(!has(out, g, 'garden(no-em-dash-copy)'), out.join('\n'));
});
