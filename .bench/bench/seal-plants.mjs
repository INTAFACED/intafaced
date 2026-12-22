// Plants on the browser-walk part of the merge seal: the real judgePull, on facts written here. Offline.
import fs from 'node:fs';
import { S, NEW, V, LIST, clone, goodReport, find, setState, dropSpec, dropFile, specs } from './lib.mjs';
const F = S + '/bench/plantfake';
fs.rmSync(F, { recursive: true, force: true });
fs.mkdirSync(F, { recursive: true });
process.env.FAKE_DIR = F;
process.env.PATH = S + '/bin:' + process.env.PATH;
globalThis.fetch = async () => new Response('run', { status: 200 });
const N = await import(NEW + '/tooling/ci/merge-seal.mjs');
const JD = 'apps/customer/tests/real-app/';
const id = 'J-wallet-01',
  files = fs.readdirSync(NEW + '/' + JD).filter((f) => f.endsWith('.pw.mjs'));
const mm = V.moneySteps(LIST);
const only = (r, ids) => {
  r.suites = r.suites.filter((s) => ids.includes(V.journeyOfFile(s.file)));
  return r;
};
const own = () => only(goodReport(), [id]);
const steps = LIST.find((j) => j.id === id)
  .steps.map((s) => `${id}#${s.n}`)
  .filter((k) => find(own(), k).length === 1);
const K = steps.find((k) => mm[k]),
  Q = steps.find((k) => !mm[k]) ?? steps[1];
const file = find(own(), K)[0].file;
const st = (l, k) => l.find((j) => j.id === k.split('#')[0]).steps.find((s) => s.n === Number(k.split('#')[1]));
const mainRun = (id) => ({
  id,
  head_branch: 'main',
  head_repository: { full_name: 'o/r' },
  event: 'push',
  conclusion: 'failure',
  head_sha: 'm' + id,
});
let n = 0;
async function seal({
  report = own(),
  changed = [JD + file],
  title = 'x',
  body = '',
  main = null,
  list = null,
  listText = null,
  run = { status: 'completed' },
  noRun = false,
  here = files,
}) {
  n++;
  const put = (id, r) => {
    fs.mkdirSync(`${F}/report-${id}`, { recursive: true });
    fs.writeFileSync(`${F}/report-${id}/report.json`, JSON.stringify(r));
  };
  if (report) put(1000 + n, report);
  if (main) put(2000 + n, main);
  const pull = { number: 1, title, body, head: { sha: 'h' } };
  const io = {
    files: async () => changed,
    runs: async (w) => (w === 'real-app-journeys.yml' && !noRun ? [{ id: 1000 + n, ...run }] : []),
    jobs: async () => [],
    compare: async () => ({ ahead_by: 0 }),
    holds: async () => true,
    text: async () => listText ?? JSON.stringify(list),
    get: async (p) =>
      p.includes('/git/trees/')
        ? { truncated: false, tree: here.map((path) => ({ path })) }
        : { workflow_runs: main ? [mainRun(2000 + n)] : [] },
  };
  const say = console.log;
  console.log = () => {};
  const v = await N.judgePull({ repo: 'o/r', pull, io, token: 'none' });
  console.log = say;
  return v.parts[3];
}
const R = (f, b = own()) => {
  f(b);
  return b;
};
const L = (f) => {
  const l = clone(LIST);
  f(l);
  return l;
};
const LP = 'docs/roadmap/journeys.json';
const bad = (k, how) => R((r) => find(r, k).forEach((x) => setState(x, how)));
const off = (how, j = 'J-p2p-01', k = '4') => {
  const r = own(),
    x = clone(r.suites[0]);
  x.file = j + '.pw.mjs';
  const sp = clone(find(own(), K)[0].spec);
  sp.title = `${j} #${k} planted`;
  sp.file = j + '.pw.mjs';
  x.specs = [sp];
  x.suites = [];
  r.suites = [x];
  if (how) find(r, `${j}#${k}`).forEach((y) => setState(y, how));
  return r;
};
const T = [
  ['good state', {}, 'pass'],
  ['a money step fails', { report: bad(K, 'failed') }, 'fail'],
  ['another step fails', { report: bad(Q, 'failed') }, 'fail'],
  ['a step times out', { report: bad(Q, 'timedOut') }, 'fail'],
  ['a step is skipped', { report: bad(Q, 'skipped') }, 'fail'],
  ["a step's test is deleted", { report: dropSpec(own(), Q) }, 'fail'],
  [
    "a step's test is renamed",
    {
      report: R((r) => {
        find(r, Q)[0].spec.title = 'renamed';
      }),
    },
    'fail',
  ],
  ['one of its walk files never reported', { report: dropFile(own(), file) }, 'fail'],
  ['no report at all', { report: null }, 'fail'],
  ['walks still running', { run: { status: 'in_progress' } }, 'wait'],
  ['walks never started', { noRun: true }, 'wait'],
  ["main fails the same step the same way (its owner's rule, #4578)", { report: bad(K, 'failed'), main: bad(K, 'failed') }, 'pass'],
  ['main has it skipped, here it fails', { report: bad(K, 'failed'), main: bad(K, 'skipped') }, 'fail'],
  ['main fails another step', { report: bad(K, 'failed'), main: bad(Q, 'failed') }, 'fail'],
  ['main passed it', { report: bad(K, 'failed'), main: own() }, 'fail'],
  ['its test deleted here, failing on main', { report: dropSpec(own(), K), main: bad(K, 'failed') }, 'fail'],
  [
    'main fails it too, but this change edits its entry on the list',
    {
      changed: [JD + file, LP],
      list: L((l) => {
        st(l, K).money = false;
      }),
      report: bad(K, 'failed'),
      main: bad(K, 'failed'),
    },
    'fail',
  ],
  [
    'a new step on the list without a walk',
    { changed: [JD + file, LP], list: L((l) => l.find((j) => j.id === id).steps.push({ n: 99, money: true })) },
    'fail',
  ],
  ['the list at its head is cut off', { changed: [JD + file, LP], listText: '[{"id":' }, 'fail'],
  ['the list at its head is empty, a step fails', { changed: [JD + file, LP], list: [], report: bad(K, 'failed') }, 'fail'],
  [
    'a step and its test go together',
    {
      changed: [JD + file, LP],
      list: L((l) => {
        const j = l.find((x) => x.id === id);
        j.steps = j.steps.filter((s) => s !== st(l, Q));
      }),
      report: dropSpec(own(), Q),
    },
    'guard',
  ],
  [
    'newly marked waits, and it fails',
    {
      changed: [JD + file, LP],
      list: L((l) => {
        st(l, K).waits = 'soon';
      }),
      report: bad(K, 'failed'),
    },
    'guard',
  ],
  [
    'a list of the old shape (506) from a pull request opened before',
    { changed: [JD + file, LP], list: JSON.parse(fs.readFileSync(S + '/old/journeys.json', 'utf8')) },
    'pass',
  ],
  [
    'the same, and a step fails',
    { changed: [JD + file, LP], list: JSON.parse(fs.readFileSync(S + '/old/journeys.json', 'utf8')), report: bad(K, 'failed') },
    'fail',
  ],
  [
    'its title claims a step that fails, main too',
    { title: `feat: ${K.replace('#', ' #')}`, report: bad(K, 'failed'), main: bad(K, 'failed') },
    'fail',
  ],
  [
    'a test without a step number fails',
    {
      report: R((r) => {
        const x = find(r, Q)[0];
        r.suites.find((s) => s.file === x.file).specs.push({ ...clone(x.spec), title: 'no number' });
        setState(
          specs(r).find((y) => y.spec.title === 'no number'),
          'failed',
        );
      }),
    },
    'fail',
  ],
  [
    'account recovery: a step fails',
    {
      changed: [JD + 'J-identity-05.pw.mjs'],
      report: R((r) => setState(find(r, 'J-identity-05#2')[0], 'failed'), only(goodReport(), ['J-identity-05'])),
    },
    'fail',
  ],
  [
    "account recovery: a step's test is deleted",
    { changed: [JD + 'J-identity-05.pw.mjs'], report: dropSpec(only(goodReport(), ['J-identity-05']), 'J-identity-05#2') },
    'other',
  ],
  [
    'account recovery: a step is skipped',
    {
      changed: [JD + 'J-identity-05.pw.mjs'],
      report: R((r) => setState(find(r, 'J-identity-05#2')[0], 'skipped'), only(goodReport(), ['J-identity-05'])),
    },
    'other',
  ],
  ['a step off the list fails', { changed: [JD + 'J-p2p-01.pw.mjs'], report: off('failed') }, 'fail'],
  [
    'a step off the list fails, and the body names another',
    { changed: [JD + 'J-p2p-01.pw.mjs'], report: off('failed'), body: 'Left-or-replaced: J-p2p-01 #5' },
    'fail',
  ],
  [
    'a step off the list fails, and the body names it',
    { changed: [JD + 'J-p2p-01.pw.mjs'], report: off('failed'), body: 'Left-or-replaced: J-p2p-01 #4' },
    'fail',
  ],
  [
    'a later step that was never built fails',
    { changed: [JD + 'J-ops-console-22.pw.mjs'], report: off('failed', 'J-ops-console-22', '5') },
    'pass',
  ],
  [
    'the same step, once its journey is on the list',
    {
      changed: [JD + 'J-ops-console-22.pw.mjs', LP],
      list: L((l) => l.push({ id: 'J-ops-console-22', title: 'x', module: 'ops-console', order: 1, steps: [{ n: 5, money: false }] })),
      report: off('failed', 'J-ops-console-22', '5'),
    },
    'fail',
  ],
  ['a step off the list passes', { changed: [JD + 'J-p2p-01.pw.mjs'], report: off() }, 'pass'],
  ['a launch step fails, and the body names it', { report: bad(K, 'failed'), body: `Left-or-replaced: ${K.replace('#', ' #')}` }, 'fail'],
  [
    'a launch step lost its test, and the body names it',
    { report: dropSpec(own(), Q), body: `Left-or-replaced: ${Q.replace('#', ' #')}` },
    'fail',
  ],
  [
    'account recovery fails, and the body names it',
    {
      changed: [JD + 'J-identity-05.pw.mjs'],
      body: 'Left-or-replaced: J-identity-05 #2',
      report: R((r) => setState(find(r, 'J-identity-05#2')[0], 'failed'), only(goodReport(), ['J-identity-05'])),
    },
    'fail',
  ],
  [
    'a step leaves the list and fails, and the body names it',
    {
      changed: [JD + file, LP],
      list: L((l) => {
        const j = l.find((x) => x.id === id);
        j.steps = j.steps.filter((s) => s !== st(l, K));
      }),
      report: bad(K, 'failed'),
      body: `Left-or-replaced: ${K.replace('#', ' #')}`,
    },
    'fail',
  ],
];
let wrong = 0;
for (const [name, p, want] of T) {
  const v = await seal(p);
  const ok = ['guard', 'other'].includes(want) || v.state === want;
  if (!ok) wrong++;
  console.log(`${ok ? (want === v.state ? 'ok    ' : want + '?').padEnd(7) : 'WRONG  '} ${v.state} ${name} - ${v.why.slice(0, 150)}`);
}
console.log('wrong:', wrong);
