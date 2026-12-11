import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Drives tooling/ci/app-values.mjs as CI does, on this tree and on planted trees, so it reads only what a run prints.
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(root, 'tooling/ci/app-values.mjs');
const TOKENS = 'packages/ui/src/app/app.css';
const PARTS = 'packages/ui/src/app/components/parts.css';

const check = (cwd) => {
  const r = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

/** A git tree holding the APP tokens and the given files. */
function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'app-values-'));
  const all = { [TOKENS]: readFileSync(join(root, TOKENS), 'utf8'), ...files };
  for (const [p, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

const findings = (out) => out.split('\n').filter((l) => l.startsWith('::error'));

test('passes on the APP system and its built screens as they are', () => {
  const { status, out } = check(root);
  assert.equal(status, 0, out);
  assert.match(out, /app-values: \d+ files built in the APP system judged, 0 finding\(s\)/);
});

test('fails on a planted #A6D94E and a planted font-size: 14px, naming each line', () => {
  const parts = readFileSync(join(root, PARTS), 'utf8');
  const planted = parts.replace('.app-num {', '.app-num {\n  color: #A6D94E;\n  font-size: 14px;');
  const at = planted.split('\n').indexOf('  color: #A6D94E;') + 1;
  const { status, out } = check(tree({ [PARTS]: planted }));
  assert.equal(status, 1, out);
  assert.deepEqual(findings(out), [
    `::error file=${PARTS},line=${at}::app-values: colour literal: color: #A6D94E`,
    `::error file=${PARTS},line=${at + 1}::app-values: font size not a token: font-size: 14px`,
  ]);
});

test('fails on every other colour literal and raw size, shadow, radius and duration; passes on tokens', () => {
  const css = `.x { background: rgb(1, 2, 3); color: white; border-radius: 50%; box-shadow: 0 1px 2px var(--app-shade);
  transition: color 120ms ease; min-block-size: 52px; }
.y { font-size: var(--app-t-body); border-radius: var(--lit-radius-panel); block-size: 100%; }`;
  const kinds = findings(check(tree({ [PARTS]: css })).out).map((l) => l.split('::app-values: ')[1].split(':')[0]);
  assert.deepEqual(kinds, [
    'colour literal',
    'colour literal',
    'radius not a token',
    'shadow not a token',
    'duration not a token',
    'height not a token',
  ]);
});

test('lime only on the lime key, the chosen tab or chip, a gain, and the page glow on the shell', () => {
  const ok = `.app-key--lime { background: var(--app-key); } .app-chip[aria-pressed='true'] { box-shadow: var(--app-chosen-rim); }
.app-tabbar a[aria-current] .app-ic { color: var(--app-key); } .app-chart--gain .app-chart__line { stroke: var(--app-gain); }
.app-shell { background: var(--app-glow); }`;
  assert.equal(check(tree({ [PARTS]: ok })).status, 0);
  const bad =
    '.app-state__dot { background: var(--app-key); }\n.app-row { color: var(--lit-up); }\n.app-tag { background: var(--app-glow); }';
  const lines = findings(check(tree({ [PARTS]: bad })).out);
  assert.equal(lines.length, 3, lines.join('\n'));
  assert.ok(
    lines.every((l) => l.includes('::app-values: lime (')),
    lines.join('\n'),
  );
});

test('a Customer file built in the APP system, and its stylesheet, are judged; its neighbours and the tokens source are not', () => {
  const screen = 'apps/customer/src/features/home/screen/';
  const dir = tree({
    [`${screen}Home.tsx`]: [
      "import { Panel } from '@intafaced/ui/app';",
      "import './home.css';",
      "const a = { fontSize: 14, borderRadius: '6px', transition: 'color 120ms' };",
      "const b = { color: '#a6d94e', background: 'var(--app-key)' };",
      'const c = <button className="app-key app-key--lime">Go</button>;',
      "const d = { blockSize: 'var(--app-row-1)', fontSize: 'var(--app-t-body)' };",
    ].join('\n'),
    [`${screen}home.css`]: '.a { color: #fff; }',
    [`${screen}Old.tsx`]: "export const old = { color: '#fff' };",
    'packages/ui/src/app/tokens.ts': "export const t = '#fff';",
    'packages/ui/src/app/components/key.tsx': "const cls = 'app-key--lime';",
  });
  const lines = findings(check(dir).out).map((l) => l.replace(/^::error file=/, '').replace(/::app-values: /, ' '));
  assert.deepEqual(lines, [
    `${screen}Home.tsx,line=3 fontSize not a token: const a = { fontSize: 14, borderRadius: '6px', transition: 'color 120ms' };`,
    `${screen}Home.tsx,line=3 borderRadius not a token: const a = { fontSize: 14, borderRadius: '6px', transition: 'color 120ms' };`,
    `${screen}Home.tsx,line=3 transition not a token: const a = { fontSize: 14, borderRadius: '6px', transition: 'color 120ms' };`,
    `${screen}Home.tsx,line=4 colour literal: const b = { color: '#a6d94e', background: 'var(--app-key)' };`,
    `${screen}Home.tsx,line=4 lime (--app-key) set from code: use Key variant="lime" or a chosen or gain part: const b = { color: '#a6d94e', background: 'var(--app-key)' };`,
    `${screen}Home.tsx,line=5 app-key--lime outside packages/ui/src/app/components/key.tsx: use the part, not its class: const c = <button className="app-key app-key--lime">Go</button>;`,
    `${screen}home.css,line=1 colour literal: color: #fff`,
  ]);
});

test('refuses by name when there is no APP system to judge', () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-values-empty-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const { status, out } = check(dir);
  assert.equal(status, 1);
  assert.match(out, /APP VALUES FAILED — no APP system file .* NOTHING WAS SCANNED\./);
});
