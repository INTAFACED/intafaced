// Plants on the merge check's list guard: the real script in a small git copy, once per plant.
import fs from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { S, NEW, V, LIST, clone } from './lib.mjs';
const D = S + '/bench/guardrepo';
fs.rmSync(D, { recursive: true, force: true });
fs.mkdirSync(D + '/docs/roadmap', { recursive: true });
const F = D + '/docs/roadmap/journeys.json';
const git = (...a) => execFileSync('git', a, { cwd: D, stdio: 'pipe', encoding: 'utf8' });
git('init', '-q', '-b', 'main');
fs.writeFileSync(F, JSON.stringify(LIST));
git('add', '.');
git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
const L = (f) => {
  const l = clone(LIST);
  f(l);
  return JSON.stringify(l);
};
const st = (l, k) => l.find((j) => j.id === k.split('#')[0]).steps.find((s) => s.n === Number(k.split('#')[1]));
const mm = V.moneySteps(LIST);
const M = Object.keys(mm).find((k) => mm[k]),
  P = Object.keys(mm).find((k) => !mm[k]);
const one = LIST[3].id;
const T = [
  ['unchanged', L(() => {}), '', 0],
  [
    'a step removed',
    L((l) => {
      const j = l.find((x) => x.id === P.split('#')[0]);
      j.steps = j.steps.filter((s) => s !== st(l, P));
    }),
    '',
    1,
  ],
  [
    'a step removed, naming a decision',
    L((l) => {
      const j = l.find((x) => x.id === P.split('#')[0]);
      j.steps = j.steps.filter((s) => s !== st(l, P));
    }),
    `Journey-retired: ${P.replace('#', ' #')} (decision project-state#5344)`,
    0,
  ],
  ['a journey removed', L((l) => l.splice(3, 1)), '', 1],
  [
    'a journey removed, decision names another',
    L((l) => l.splice(3, 1)),
    `Journey-retired: ${LIST[4].id} (decision project-state#5344)`,
    1,
  ],
  [
    'a journey renamed',
    L((l) => {
      l[3].id = 'J-agents-99';
    }),
    '',
    1,
  ],
  [
    'a step renumbered',
    L((l) => {
      l[3].steps[0].n = 88;
    }),
    '',
    1,
  ],
  [
    'a journey emptied of steps',
    L((l) => {
      l[3].steps = [];
    }),
    '',
    1,
  ],
  [
    'a journey twice, second with one step',
    L((l) => {
      const j = clone(l[3]);
      j.steps = j.steps.slice(0, 1);
      l.push(j);
    }),
    '',
    1,
  ],
  [
    'a step twice, second not money',
    L((l) => {
      const j = l.find((x) => x.id === M.split('#')[0]);
      j.steps.push({ n: st(l, M).n, money: false });
    }),
    '',
    1,
  ],
  ['list []', '[]', '', 1],
  ['list {}', '{}', '', 1],
  ['list null', 'null', '', 1],
  ['list cut off', L(() => {}).slice(0, 9000), '', 1],
  ['list empty file', '', '', 1],
  ['list file gone', null, '', 1],
  [
    'money true -> false',
    L((l) => {
      st(l, M).money = false;
    }),
    '',
    1,
  ],
  [
    'money deleted on a money step (counts as money)',
    L((l) => {
      delete st(l, M).money;
    }),
    '',
    0,
  ],
  [
    'new waits',
    L((l) => {
      st(l, M).waits = 'soon';
    }),
    '',
    1,
  ],
  [
    'new waits, empty words',
    L((l) => {
      st(l, M).waits = '';
    }),
    '',
    1,
  ],
  [
    'new waits: true',
    L((l) => {
      st(l, M).waits = true;
    }),
    '',
    1,
  ],
  [
    'new journey whose step waits at once',
    L((l) => l.push({ id: 'J-identity-05', title: 'x', module: 'identity', order: 1, steps: [{ n: 1, money: true, waits: 'x' }] })),
    '',
    1,
  ],
  ['new step in a listed journey that waits at once', L((l) => l[3].steps.push({ n: 77, money: true, waits: 'x' })), '', 1],
  [
    'a journey added',
    L((l) => l.push({ id: 'J-identity-05', title: 'x', module: 'identity', order: 1, steps: [{ n: 1, money: true }] })),
    '',
    0,
  ],
  [
    'order changed (which decides whose money the walk runs with)',
    L((l) => {
      l[3].order = 2;
    }),
    '',
    1,
  ],
  [
    'order missing',
    L((l) => {
      delete l[3].order;
    }),
    '',
    1,
  ],
  ['an old-shape journeys.json comes back (506 journeys)', fs.readFileSync(S + '/old/journeys.json', 'utf8'), '', 0],
];
let bad = 0;
for (const [n, text, body, want] of T) {
  if (text === null) fs.rmSync(F);
  else fs.writeFileSync(F, text);
  const r = spawnSync('node', [NEW + '/tooling/ci/journey-list-guard.mjs', '--base-ref', 'main'], {
    cwd: D,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, PR_BODY: body },
  });
  const ok = (r.status !== 0) === (want === 1);
  if (!ok) bad++;
  console.log(`${ok ? 'ok   ' : 'WRONG'} ${r.status ? 'RED  ' : 'green'} ${n} - ${(r.stderr || r.stdout).split('\n')[0].slice(0, 150)}`);
  if (text === null) fs.writeFileSync(F, '[]');
}
// the base cannot be read
fs.writeFileSync(
  F,
  L((l) => l.splice(3, 1)),
);
const blob = git('rev-parse', 'main:docs/roadmap/journeys.json').trim();
const o = `${D}/.git/objects/${blob.slice(0, 2)}/${blob.slice(2)}`;
fs.chmodSync(o, 0o644);
fs.renameSync(o, o + '.x');
const r = spawnSync('node', [NEW + '/tooling/ci/journey-list-guard.mjs', '--base-ref', 'main'], {
  cwd: D,
  encoding: 'utf8',
  env: { PATH: process.env.PATH, PR_BODY: '' },
});
console.log(
  r.status ? 'ok    RED  ' : 'WRONG green',
  "a journey removed while main's own list cannot be read -",
  (r.stderr || r.stdout).split('\n')[0].slice(0, 150),
);
if (!r.status) bad++;
console.log('wrong:', bad);
