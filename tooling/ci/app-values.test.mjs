// tooling-tests: first. Takes ~37 s on CI (run 49468002666).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removedAtExit } from '../scripts/temp-dir.test-util.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(root, 'tooling/ci/app-values.mjs');
const TOKENS = 'packages/ui/src/app/app.css';
const PLANTED_TOKENS = "[data-system='app'] {\n  --app-key: var(--lit-primary-bg);\n  --app-t-body: 15px;\n}\n";
const PLANTED_PART = '.app-num {\n  font-size: var(--app-t-body);\n  color: #A6D94E;\n  font-size: 14px;\n}\n';
const PARTS = 'packages/ui/src/app/components/parts.css';

const check = (cwd, args = ['--base', 'HEAD'], env = process.env) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

function tree(files) {
  const dir = removedAtExit(mkdtempSync(join(tmpdir(), 'app-values-')));
  const all = { [TOKENS]: PLANTED_TOKENS, ...files };
  for (const [p, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  commit(dir);
  return dir;
}

function commit(dir) {
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'main'], { cwd: dir });
}
const put = (dir, files) => {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
};

const findings = (out) => out.split('\n').filter((l) => l.startsWith('::error'));

// Catches: a colour literal or a raw font size in an APP part passing CI (#15046); the check is new, and types, lint and
// look-drift (which judges only apps/customer and the lit kit) do not read packages/ui/src/app.
test('fails on a planted #A6D94E and a planted font-size: 14px, naming each line', () => {
  const { status, out } = check(tree({ [PARTS]: PLANTED_PART }));
  assert.equal(status, 1, out);
  assert.deepEqual(findings(out), [
    `::error file=${PARTS},line=3::app-values: colour literal: color: #A6D94E`,
    `::error file=${PARTS},line=4::app-values: font size not a token: font-size: 14px`,
  ]);
});

// Catches: a first letter as a logo, a number written by the screen itself, or a market shown by its raw code on a customer
// screen passing CI, as on the Home of 12 December (#15321).
const SCREEN = 'apps/customer/src/features/home/screen/HomeRail.tsx';
test('fails on a hand-made logo, a hand-formatted number and a raw market code, naming the part to use', () => {
  const { status, out } = check(
    tree({
      [SCREEN]: [
        "import { Row } from '@intafaced/ui/app';",
        'export const Line = ({ p }) => (',
        '  <Row',
        '    lead={p.symbol.slice(0, 1)}',
        '    name={p.symbol}',
        '    value={fmtUsd(p.value)}',
        '    note={p.change.toFixed(1)}',
        '  />',
        ');',
        '',
      ].join('\n'),
    }),
  );
  assert.equal(status, 1, out);
  assert.deepEqual(
    findings(out).map((l) => l.slice('::error file='.length)),
    [
      `${SCREEN},line=4::app-values: hand-made logo or letter: use <Coin asset={…}> from @intafaced/ui/app: lead={p.symbol.slice(0, 1)}`,
      `${SCREEN},line=5::app-values: raw market code shown as a name: use marketName from apps/customer/src/data/market-name.ts: name={p.symbol}`,
      `${SCREEN},line=6::app-values: number formatted outside the number part: use num from apps/customer/src/data/figures.ts: value={fmtUsd(p.value)}`,
      `${SCREEN},line=7::app-values: number formatted outside the number part: use num from apps/customer/src/data/figures.ts: note={p.change.toFixed(1)}`,
    ],
  );
});

// Catches: the check refusing the parts themselves (a row keyed by its raw code) or a trading-desk file it does not judge, which
// would turn every later pull request red; nothing else runs this check on a small tree.
test('passes the same screen drawn with the parts, and leaves a screen outside the APP system alone', () => {
  const parts = [
    "import { Coin, Row } from '@intafaced/ui/app';",
    "import { marketCoin, marketName, num } from '../../../data';",
    'export const Line = ({ p }) => (',
    '  <Row key={p.symbol} lead={<Coin asset={marketCoin(p.symbol)} />} name={marketName(p.symbol)} value={num.money(p.value)} />',
    ');',
  ].join('\n');
  const { status, out } = check(
    tree({ [SCREEN]: parts, 'apps/customer/src/features/trade/Desk.tsx': 'export const x = fmtUsd(p.value);\n' }),
  );
  assert.equal(status, 0, out);
});

// Catches: the backlog the audit of 13 Dec counted (project-state#4760, finding 10) growing while every check stays green:
// spacing, weight and Tailwind sizes inside the APP system, raw values in the files its screens import, files built from
// both systems, APP parts restyled outside packages/ui, stylesheets nothing imports, CSS written into index.html and reads
// of the older tokens. Each is planted after main and fails, named; main's own backlog passes.
const HOME = 'apps/customer/src/features/home/screen/Home.tsx';
const HOME_APP =
  "import { Row } from '@intafaced/ui/app';\nimport { Tile } from './Tile';\nimport './home.css';\nexport const Home = () => <Row />;\n";
const MAIN = {
  [HOME]: HOME_APP,
  'apps/customer/src/features/home/screen/Tile.tsx': 'export const Tile = () => <div className="tile" />;\n',
  'apps/customer/src/features/home/screen/home.css': '.home { color: var(--app-text-1); }\n',
  'apps/customer/index.html': '<html><head><style>\nbody { margin: 0; }\n</style></head></html>\n',
};
const PLANTS = {
  "spacing and weight in one app's sheet": [
    { 'packages/ui/src/app/phone/parts.css': '.app-num {\n  padding: 12px;\n  font-weight: 600;\n}\n' },
    /the phone app: raw value in the APP system: 0 on main, 2 here: packages\/ui\/src\/app\/phone\/parts\.css/,
  ],
  'a Tailwind size in a part both apps draw': [
    { 'packages/ui/src/app/components/num.tsx': 'export const Num = () => <span className="w-[400px]" />;\n' },
    /falls: raw value in the APP system: 0 on main, 1 here: packages\/ui\/src\/app\/components\/num\.tsx/,
  ],
  'a raw colour in a file an APP screen imports': [
    { 'apps/customer/src/features/home/screen/Tile.tsx': "export const Tile = () => <div style={{ color: '#A6D94E' }} />;\n" },
    /raw value in the APP system: 0 on main, 1 here: apps\/customer\/src\/features\/home\/screen\/Tile\.tsx/,
  ],
  'a file built from both systems': [
    { [HOME]: HOME_APP + "import { Button } from '@intafaced/ui/lit';\n" },
    /app and lit parts in one file: 0 on main, 1 here/,
  ],
  'an APP part restyled outside packages/ui': [
    { 'apps/customer/src/features/home/screen/home.css': '.home .app-key { color: var(--app-text-1); }\n' },
    /\.app-\* part restyled outside packages\/ui: 0 on main, 1 here/,
  ],
  'a stylesheet nothing imports': [
    { 'apps/customer/src/features/home/screen/old.css': '.old { color: var(--app-text-1); }\n' },
    /stylesheet nothing imports: 1 on main, 2 here: apps\/customer\/src\/features\/home\/screen\/old\.css/,
  ],
  'CSS written into index.html': [
    { 'apps/customer/index.html': '<html><head><style>\nbody { margin: 0; }\nmain { padding: 0; }\n</style></head></html>\n' },
    /inline CSS in index\.html: 1 on main, 2 here/,
  ],
  'a read of an older token': [
    { 'apps/customer/src/features/home/screen/home.css': '.home { color: var(--if-fg); }\n' },
    /old token read \(--if-\*, --color-\*\): 0 on main, 1 here/,
  ],
};
for (const [name, [files, said]] of Object.entries(PLANTS))
  // Catches: one more of a backlog kind landing on main (the audit's case: each grew while every gate stayed green).
  test(`the backlog only falls: ${name} fails, named`, () => {
    const dir = tree(MAIN);
    assert.equal(check(dir).status, 0, check(dir).out);
    put(dir, files);
    const { status, out } = check(dir);
    assert.equal(status, 1, out);
    assert.match(out, said);
    assert.match(out, /::error::app-values: the backlog only falls/);
  });

// Catches: the ratchet refusing a change that removes backlog, or reading no main and passing over nothing (an empty
// denominator read as clean).
test('the backlog may fall: one fewer than main passes; with no main to read it refuses', () => {
  const dir = tree({
    ...MAIN,
    'apps/customer/src/features/home/screen/home.css': '.home { color: var(--if-fg); }\n.home .app-key { color: var(--if-fg); }\n',
  });
  put(dir, { 'apps/customer/src/features/home/screen/home.css': '.home { color: var(--app-text-1); }\n' });
  const ok = check(dir);
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /old token read \(--if-\*, --color-\*\): 2 on main, 0 here/);
  const none = check(dir, []);
  assert.equal(none.status, 1, none.out);
  assert.match(none.out, /no main to hold the backlog to/);
});

// Catches: #16260 blocked the exact undo of Home. The ordinary rise tests never exercise the bot's commit or a lookalike.
test('only a verified automatic revert can restore the previous inline CSS count', () => {
  const dir = tree(MAIN);
  put(dir, { 'apps/customer/index.html': '<html></html>\n' });
  commit(dir);
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  const sha = git('rev-parse', 'HEAD');
  git('revert', '--no-edit', sha);
  const env = {
    ...process.env,
    GITHUB_REPOSITORY: 'o/r',
    PR_HEAD_REPO: 'o/r',
    PR_HEAD_REF: 'revert/auto-' + sha.slice(0, 10),
    PR_AUTHOR: 'intafaced-mac-agents[bot]',
    PR_AUTHOR_TYPE: 'Bot',
    PR_COMMITS: '1',
    PR_HEAD_SHA: git('rev-parse', 'HEAD'),
  };
  const run = (over) => check(dir, ['--base', sha], { ...env, ...over });
  const restored = run();
  assert.equal(restored.status, 0, restored.out);
  assert.equal(run({ PR_AUTHOR_TYPE: 'User' }).status, 1);
  put(dir, { 'apps/customer/index.html': MAIN['apps/customer/index.html'] + '<!-- added -->\n' });
  git('commit', '-a', '--amend', '--no-edit');
  assert.equal(run({ PR_HEAD_SHA: git('rev-parse', 'HEAD') }).status, 1);
});

// Catches: one product's backlog growing under cover of the other's falling (both counted as one), or the desk held to the
// app's parts: a desk sheet on its own roles passes, an old token in it is the desk's, and the same sheet one folder out
// is the app's.
test("the desk's backlog is counted apart from the app's", () => {
  const sheet = '.ds-link { color: var(--lit-text-2); padding: var(--if-space-2); }\n';
  const dir = tree(MAIN);
  put(dir, {
    'apps/customer/src/app/products/desk/desk.css': sheet.replace('--if-space-2', '--ds-gap'),
    'apps/customer/src/app/products/desk/desk-frame.tsx': "import './desk.css';\n",
  });
  assert.equal(check(dir).status, 0, check(dir).out);
  put(dir, { 'apps/customer/src/app/products/desk/desk.css': sheet });
  assert.match(
    check(dir).out,
    /the desk: old token read \(--if-\*, --color-\*\): 0 on main, 1 here: apps\/customer\/src\/app\/products\/desk/,
  );
  put(dir, { 'apps/customer/src/app/products/core.css': sheet, 'apps/customer/src/app/products/Frame.tsx': "import './core.css';\n" });
  const { status, out } = check(dir);
  assert.equal(status, 1, out);
  assert.match(out, /falls: old token read \(--if-\*, --color-\*\): 0 on main, 1 here: apps\/customer\/src\/app\/products\/core\.css/);
});

// Catches: the desktop app's cleaned sheet paying for new raw values in the phone's (both counted as one), or the split of one
// shared sheet into two copies read as a rise: a sheet both apps draw counts for each, so each copy starts where it was.
test("each app's sheets are counted apart, and a shared sheet counts for both", () => {
  const shared = '.app-num { padding: 12px; }\n.app-row { margin: 4px; }\n';
  const dir = tree({ ...MAIN, [PARTS]: shared });
  const own = (app) => `packages/ui/src/app/${app}/parts.css`;
  const entry = "@import '../desktop/parts.css' (width >= 1024px);\n@import '../phone/parts.css' (width < 1024px);\n";
  put(dir, { [PARTS]: entry, [own('desktop')]: shared, [own('phone')]: shared });
  const split = check(dir);
  assert.equal(split.status, 0, split.out);
  for (const app of ['desktop', 'phone'])
    assert.match(split.out, new RegExp(`the ${app} app: raw value in the APP system: 2 on main, 2 here`));
  put(dir, { [own('desktop')]: '.app-num { padding: 0; }\n', [own('phone')]: `${shared}.app-key { gap: 6px; }\n` });
  const { status, out } = check(dir);
  assert.equal(status, 1, out);
  assert.match(out, /falls: the phone app: raw value in the APP system: 2 on main, 3 here: packages\/ui\/src\/app\/phone\/parts\.css/);
  assert.match(out, /backlog: the desktop app: raw value in the APP system: 2 on main, 0 here/);
});

// Catches: --app-e3-depth (which carries the V2 Bioluminescent emerald specular top hairline) either being rejected on
// elevated floating surfaces (.app-sheet/.app-tabbar) or sneaking onto ordinary panels (.app-panel) without failing.
test('allows --app-e3-depth emerald specular hairline on floating surfaces and refuses it on ordinary panels', () => {
  const tokens =
    "[data-system='app'] {\n  --app-key: var(--lit-primary-bg);\n  --app-rim-e3: color-mix(in srgb, var(--app-key) 22%, transparent);\n  --app-e3-depth: inset 0 1px 0 var(--app-rim-e3);\n}\n";
  const good = check(tree({ [TOKENS]: tokens, [PARTS]: '.app-sheet {\n  box-shadow: var(--app-e3-depth);\n}\n' }));
  assert.equal(good.status, 0, good.out);
  const bad = check(tree({ [TOKENS]: tokens, [PARTS]: '.app-panel {\n  box-shadow: var(--app-e3-depth);\n}\n' }));
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /lime \(--app-e3-depth\) on "\.app-panel"/);
});

// Catches: lazy-loaded APP child components escaping the import graph for @intafaced/ui/lit imports, raw spacing,
// font-weight, or Tailwind arbitrary px sizes, or screens re-introducing ad-hoc date formatters outside dates.ts
// (project-state decision PR #4930, project-state decision PR #4936).
test('closes APP import graph, lazy child lit-import, spacing/weight/Tailwind, and ad-hoc date formatter blind spots (project-state decision PR #4930, project-state decision PR #4936)', () => {
  const lazyChild = 'apps/customer/src/features/home/screen/LazyPanel.tsx';
  const baseFiles = {
    ...MAIN,
    [HOME]:
      "import { Row } from '@intafaced/ui/app';\nimport { dates } from '../../../data/dates';\nconst Lazy = () => import('./LazyPanel');\nexport const Home = ({ ts }: { ts: string }) => <Row name={dates.stamp(ts)} value={String(Boolean(Lazy))} />;\n",
    [lazyChild]: 'export const LazyPanel = () => <section className="panel" />;\n',
    'apps/customer/src/data/dates.ts': 'export const dates = { stamp: (v: string) => v };\n',
  };

  const dirLit = tree(baseFiles);
  assert.equal(check(dirLit).status, 0, check(dirLit).out);
  put(dirLit, { [lazyChild]: "import { Panel } from '@intafaced/ui/lit/templates';\nexport const LazyPanel = () => <Panel />;\n" });
  const litFail = check(dirLit);
  assert.equal(litFail.status, 1, litFail.out);
  assert.match(
    litFail.out,
    /lit import in APP screen graph: 0 on main, 1 here: apps\/customer\/src\/features\/home\/screen\/LazyPanel\.tsx/,
  );

  const dirSpacing = tree(baseFiles);
  put(dirSpacing, {
    [lazyChild]:
      'export const LazyPanel = () => <div className="w-[400px] p-[12px] text-[15px]" style={{ padding: "12px", fontWeight: 600 }} />;\n',
  });
  const spacingFail = check(dirSpacing);
  assert.equal(spacingFail.status, 1, spacingFail.out);
  assert.match(
    spacingFail.out,
    /raw value in the APP system: 0 on main, [1-9]\d* here: apps\/customer\/src\/features\/home\/screen\/LazyPanel\.tsx/,
  );

  const dirDate = tree(baseFiles);
  put(dirDate, {
    [HOME]:
      "import { Row } from '@intafaced/ui/app';\nexport const Home = ({ d }: { d: Date }) => <Row name={new Intl.DateTimeFormat('en-US').format(d)} value={d.toLocaleDateString()} />;\n",
  });
  const dateFail = check(dirDate);
  assert.equal(dateFail.status, 1, dateFail.out);
  assert.match(dateFail.out, /ad-hoc date formatter: use dates from apps\/customer\/src\/data\/dates\.ts/);
  assert.match(dateFail.out, /ad-hoc date formatter outside dates\.ts: 0 on main, 1 here/);
});
