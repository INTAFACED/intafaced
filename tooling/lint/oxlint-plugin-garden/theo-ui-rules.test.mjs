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

// Catches: regressions in no-unreasoned-state-sync, no-em-dash-copy, no-sparkles-icon, no-native-title-tooltip, and no-raw-resize-observer
test('theo UI anti-slop rules fire on violations with actionable fix messages and stay quiet on clean code', skip, () => {
  const out = lint({
    'apps/customer/src/shared/bad-ui.tsx': [
      "import { useEffect } from 'react';",
      "import { Sparkles } from 'lucide-react';",
      'export function Bad() {',
      '  useEffect(() => {',
      '    const ro = new ResizeObserver(() => {});',
      '    return () => ro.disconnect();',
      '  }, []);',
      '  return <span title="raw tip"><Sparkles />Hello — world</span>;',
      '}',
      '',
    ].join('\n'),
    'apps/customer/src/shared/good-ui.tsx': [
      "import { ShieldCheck } from 'lucide-react';",
      'export function Good() {',
      '  return <iframe title="embedded frame"><ShieldCheck />Hello, world</iframe>;',
      '}',
      '',
    ].join('\n'),
  });
  const f = 'apps/customer/src/shared/bad-ui.tsx';
  assert.ok(has(out, f, 'garden(no-unreasoned-state-sync)'), out.join('\n'));
  assert.ok(has(out, f, 'garden(no-em-dash-copy)'), out.join('\n'));
  assert.ok(has(out, f, 'garden(no-sparkles-icon)'), out.join('\n'));
  assert.ok(has(out, f, 'garden(no-native-title-tooltip)'), out.join('\n'));
  assert.ok(has(out, f, 'garden(no-raw-resize-observer)'), out.join('\n'));

  const g = 'apps/customer/src/shared/good-ui.tsx';
  assert.ok(!has(out, g, 'garden(no-unreasoned-state-sync)'), out.join('\n'));
  assert.ok(!has(out, g, 'garden(no-em-dash-copy)'), out.join('\n'));
  assert.ok(!has(out, g, 'garden(no-sparkles-icon)'), out.join('\n'));
  assert.ok(!has(out, g, 'garden(no-native-title-tooltip)'), out.join('\n'));
  assert.ok(!has(out, g, 'garden(no-raw-resize-observer)'), out.join('\n'));
});
