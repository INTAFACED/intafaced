// Plants on main's own run: runs the real script as main's job does and reads its exit code.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { S, NEW, V, LIST, clone, goodReport, find, setState, dropSpec, dropFile, planFiles, specs, walks } from './lib.mjs';
const ROOT = S + '/bench/mainroot';
fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT + '/docs/roadmap', { recursive: true });
const FAKE = S + '/bench/fake';
const planned = planFiles(NEW, LIST);
export function run({
  list = LIST,
  listText = null,
  report = goodReport(),
  reportText = null,
  files = planned,
  before = [],
  down = false,
  target = '',
  shards = null,
  env = {},
}) {
  fs.rmSync(FAKE, { recursive: true, force: true });
  fs.mkdirSync(FAKE, { recursive: true });
  fs.writeFileSync(ROOT + '/docs/roadmap/journeys.json', listText ?? JSON.stringify(list));
  const rp = FAKE + '/in.json';
  if (reportText !== null) fs.writeFileSync(rp, reportText);
  else if (report) fs.writeFileSync(rp, JSON.stringify(report));
  fs.writeFileSync(
    FAKE + '/runs.json',
    JSON.stringify({ workflow_runs: before.map((b, i) => ({ id: 900 + i, event: b.event ?? 'push' })) }),
  );
  before.forEach((b, i) => {
    fs.writeFileSync(
      `${FAKE}/artifacts-${900 + i}.json`,
      JSON.stringify({
        total_count: 1,
        artifacts: [{ id: 700 + i, name: 'real-app-journeys', expired: false, created_at: '2026-12-22T00:00:00Z' }],
      }),
    );
    const d = `${FAKE}/z${i}`;
    fs.mkdirSync(d);
    fs.writeFileSync(d + '/failed.json', JSON.stringify({ failed: b.failed, missing: [] }));
    execFileSync('python3', [
      '-I',
      '-c',
      'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1],"w");z.write(sys.argv[2],"failed.json");z.close()',
      `${FAKE}/a-${700 + i}.zip`,
      d + '/failed.json',
    ]);
  });
  if (down) fs.writeFileSync(FAKE + '/down', '');
  const r = spawnSync(
    'node',
    [
      NEW + '/tooling/ci/journey-verdict.mjs',
      '--report',
      rp,
      '--fetch',
      '--failed-out',
      FAKE + '/failed.json',
      '--passed-out',
      FAKE + '/pass.json',
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        PATH: S + '/bin:' + process.env.PATH,
        HOME: process.env.HOME,
        FAKE_DIR: FAKE,
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_SHA: 'abc',
        GITHUB_RUN_ID: '1',
        GITHUB_RUN_NUMBER: '1',
        GITHUB_RUN_ATTEMPT: '1',
        SHARDS: shards ?? JSON.stringify([files.join(' ')]),
        JOURNEYS_TARGET: target,
        ...env,
      },
    },
  );
  const passed = fs.existsSync(FAKE + '/pass.json') ? JSON.parse(fs.readFileSync(FAKE + '/pass.json')).runs['1'].passed.length : null;
  return {
    red: r.status !== 0,
    passed,
    why: (
      r.stdout
        .split('\n')
        .filter((l) => /^- |could not|no report/.test(l))
        .slice(0, 2)
        .join(' / ') ||
      r.stderr.split('\n').find((l) => /Error/.test(l)) ||
      ''
    ).slice(0, 170),
  };
}
const L = (f) => {
  const l = clone(LIST);
  f(l);
  return l;
};
const st = (l, k) => l.find((j) => j.id === k.split('#')[0]).steps.find((s) => s.n === Number(k.split('#')[1]));
const R = (f) => {
  const r = goodReport();
  f(r);
  return r;
};
const money = 'J-derivatives-01#1',
  plain = V.moneySteps(LIST);
const M = Object.keys(plain).find((k) => plain[k] && find(goodReport(), k).length === 1 && !st(LIST, k).waits),
  P = Object.keys(plain).find((k) => !plain[k] && find(goodReport(), k).length === 1);
const W = 'J-derivatives-07#6';
const mf = find(goodReport(), M)[0].file;
const stepless = specs(goodReport()).find((x) => !V.stepOf(x.spec.title) && !/^J-/.test(x.file));
const T = [
  ['good state', {}, false],
  ['waits step fails (excused by the list)', { report: R((r) => find(r, W).forEach((x) => setState(x, 'failed'))) }, false],
  ['plain walk needs its retry', { report: R((r) => setState(find(r, P)[0], 'flaky')) }, false],
  [`money walk failed (${M})`, { report: R((r) => setState(find(r, M)[0], 'failed')) }, true],
  [`plain walk failed (${P})`, { report: R((r) => setState(find(r, P)[0], 'failed')) }, true],
  ['walk timed out', { report: R((r) => setState(find(r, P)[0], 'timedOut')) }, true],
  ['walk interrupted', { report: R((r) => setState(find(r, P)[0], 'interrupted')) }, true],
  ['walk skipped', { report: R((r) => setState(find(r, P)[0], 'skipped')) }, true],
  ['money walk passed on its second try', { report: R((r) => setState(find(r, M)[0], 'flaky')) }, true],
  [
    'money walk failed in attempt 1, passes in attempt 2',
    { before: [{ failed: [{ walk: find(goodReport(), M)[0].spec.title, file: mf, state: 'failed', money: true, why: 'x' }] }] },
    true,
  ],
  ['earlier tries cannot be read', { down: true }, true],
  [
    'a test without a step number failed',
    {
      report: R((r) =>
        setState(
          specs(r).find((x) => x.spec.title === stepless.spec.title && x.file === stepless.file),
          'failed',
        ),
      ),
    },
    true,
  ],
  ['account recovery walk failed', { report: R((r) => setState(find(r, 'J-identity-05#1')[0], 'failed')) }, true],
  ['account recovery walk skipped', { report: R((r) => setState(find(r, 'J-identity-05#1')[0], 'skipped')) }, true],
  [
    'account recovery walk missing from the plan (file deleted)',
    { files: planned.filter((f) => f !== 'J-identity-05.pw.mjs'), report: dropFile(goodReport(), 'J-identity-05.pw.mjs') },
    true,
  ],
  ["account recovery: one step's test deleted", { report: dropSpec(goodReport(), 'J-identity-05#4') }, true],
  [
    'walk renamed so it names no step',
    {
      report: R((r) => {
        find(r, P)[0].spec.title = 'renamed';
      }),
    },
    true,
  ],
  [
    'walk renumbered',
    {
      report: R((r) => {
        const x = find(r, P)[0];
        x.spec.title = x.spec.title.replace(/#\d+/, '#77');
      }),
    },
    true,
  ],
  ['walk file deleted: not planned, not run', { files: planned.filter((f) => f !== mf), report: dropFile(goodReport(), mf) }, true],
  [
    'walk file on no machine (planned less one, still in code)',
    { files: planned.filter((f) => f !== 'J-home-ia-01.pw.mjs'), report: dropFile(goodReport(), 'J-home-ia-01.pw.mjs') },
    true,
  ],
  ['one machine never reported', { report: R((r) => planned.slice(0, 9).forEach((f) => dropFile(r, f))) }, true],
  ['no machine reported', { report: null }, true],
  ['report cut off', { reportText: JSON.stringify(goodReport()).slice(0, 50000) }, true],
  ['report empty object', { reportText: '{}' }, true],
  ['plan empty', { files: [], shards: '[]' }, true],
  ['plan unset', { shards: '' }, true],
  [
    'a file ran no test',
    {
      report: R((r) => {
        const s = r.suites.find((x) => x.file === mf);
        s.specs = [];
        s.suites = [];
        dropFile(r, mf);
      }),
    },
    true,
  ],
  [
    'list empty []',
    {
      list: [],
      files: planFiles(NEW, []),
      report: R((r) => {
        const k = new Set(planFiles(NEW, []));
        r.suites = r.suites.filter((s) => k.has(s.file));
      }),
    },
    true,
  ],
  ['list {}', { listText: '{}' }, true],
  ['list cut off', { listText: JSON.stringify(LIST).slice(0, 9000) }, true],
  ['list file gone', { listText: '' }, true],
  [
    'a journey twice, second with one step',
    {
      list: L((l) => {
        const j = clone(l[3]);
        j.steps = j.steps.slice(0, 1);
        l.push(j);
      }),
      report: goodReport(),
    },
    'guard',
  ],
  [
    'a journey with no steps',
    {
      list: L((l) => {
        l[3].steps = [];
      }),
    },
    'guard',
  ],
  [
    'a journey taken off with its walk',
    {
      list: L((l) => l.splice(3, 1)),
      files: planned.filter((f) => V.journeyOfFile(f) !== LIST[3].id),
      report: R((r) => {
        r.suites = r.suites.filter((s) => V.journeyOfFile(s.file) !== LIST[3].id);
      }),
    },
    'guard',
  ],
  [
    'a step taken off with its walk',
    {
      list: L((l) => {
        const j = l.find((x) => x.id === P.split('#')[0]);
        j.steps = j.steps.filter((s) => s !== st(l, P));
      }),
      report: dropSpec(goodReport(), P),
    },
    'guard',
  ],
  [
    'money mark turned off, walk flaky',
    {
      list: L((l) => {
        st(l, M).money = false;
      }),
      report: R((r) => setState(find(r, M)[0], 'flaky')),
    },
    'guard',
  ],
  [
    'money mark deleted, walk flaky',
    {
      list: L((l) => {
        delete st(l, P).money;
      }),
      report: R((r) => setState(find(r, P)[0], 'flaky')),
    },
    true,
  ],
  [
    'money written "no", walk flaky',
    {
      list: L((l) => {
        st(l, M).money = 'no';
      }),
      report: R((r) => setState(find(r, M)[0], 'flaky')),
    },
    true,
  ],
  [
    'money 0, walk flaky',
    {
      list: L((l) => {
        st(l, M).money = 0;
      }),
      report: R((r) => setState(find(r, M)[0], 'flaky')),
    },
    true,
  ],
  [
    'new waits mark, walk failed',
    {
      list: L((l) => {
        st(l, M).waits = 'soon';
      }),
      report: R((r) => setState(find(r, M)[0], 'failed')),
    },
    'guard',
  ],
  [
    'new entry with waits for a walk off the list (account recovery), walk failed',
    {
      list: L((l) => l.push({ id: 'J-identity-05', title: 'x', module: 'identity', order: 1, steps: [{ n: 1, money: true, waits: 'x' }] })),
      report: R((r) => setState(find(r, 'J-identity-05#1')[0], 'failed')),
    },
    'guard',
  ],
  ['a new step on the list without a walk', { list: L((l) => l[3].steps.push({ n: 99, money: true })) }, true],
  ['the listed walk is only a skipped test beside a failing non-listed', { report: R((r) => setState(find(r, P)[0], 'skipped')) }, true],
];
let bad = 0;
const only = process.argv[2];
for (const [name, p, want] of T) {
  if (only && !name.includes(only)) continue;
  const g = run(p);
  const ok = want === 'guard' ? null : g.red === want;
  if (ok === false) bad++;
  console.log(
    `${ok === null ? '  guard?' : ok ? '  ok    ' : '  WRONG '} ${g.red ? 'RED  ' : 'green'} ${name}${g.passed !== null ? ` [passed list ${g.passed}]` : ''} ${g.red ? '- ' + g.why : ''}`,
  );
}
console.log('wrong:', bad);
