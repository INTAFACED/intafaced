import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
export const S = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const NEW = process.env.NEW_ROOT ?? S + '/wt-new';
export const J = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
export const V = await import(NEW + '/tooling/ci/journey-verdict.mjs');
export const LIST = V.journeysAt(NEW);
export const clone = structuredClone;
let good;
/** main's newest green report, with the account-recovery walk from the last whole run added, as the new plan would run it. Attachments cut. */
export function goodReport() {
  if (!good) {
    const cache = S + '/bench/good.json';
    if (fs.existsSync(cache)) good = J(cache);
    else {
      const r = J(S + '/runs/51131667375/report.json'),
        x = J(S + '/runs/51102508728/report.json');
      r.suites.push(...x.suites.filter((s) => s.file === 'J-identity-05.pw.mjs'));
      const slim = (s) => {
        for (const sp of s.specs ?? [])
          for (const t of sp.tests)
            for (const q of t.results) {
              q.attachments = [];
              q.stdout = [];
              q.stderr = [];
              q.steps = undefined;
              q.annotations = undefined;
            }
        for (const c of s.suites ?? []) slim(c);
      };
      r.suites.forEach(slim);
      fs.writeFileSync(cache, JSON.stringify(r));
      good = r;
    }
  }
  return clone(good);
}
export function specs(r) {
  const o = [];
  const w = (s, f, p) => {
    const h = s.file ?? f;
    for (const x of s.specs ?? []) o.push({ spec: x, file: (x.file ?? h).split('/').pop(), parent: s });
    for (const c of s.suites ?? []) w(c, h);
  };
  for (const s of r.suites) w(s, s.file);
  return o;
}
export const find = (r, step) => specs(r).filter((x) => V.stepOf(x.spec.title) === step);
export const err = { message: 'planted failure' };
export function setState(x, how) {
  for (const t of x.spec.tests) {
    const base = t.results[0];
    const R = (status) => ({ ...base, status, error: status === 'passed' ? undefined : err });
    if (how === 'failed') {
      t.status = 'unexpected';
      t.results = [R('failed'), R('failed')];
    }
    if (how === 'timedOut') {
      t.status = 'unexpected';
      t.results = [R('timedOut'), R('timedOut')];
    }
    if (how === 'flaky') {
      t.status = 'flaky';
      t.results = [R('failed'), R('passed')];
    }
    if (how === 'skipped') {
      t.status = 'skipped';
      t.results = [R('skipped')];
    }
    if (how === 'interrupted') {
      t.status = 'skipped';
      t.results = [R('interrupted')];
    }
  }
}
export const dropSpec = (r, step) => {
  for (const x of find(r, step)) x.parent.specs = x.parent.specs.filter((q) => q !== x.spec);
  return r;
};
export const dropFile = (r, f) => {
  r.suites = r.suites.filter((s) => s.file !== f);
  return r;
};
export const planFiles = (root, list) => {
  const r = spawnSync(
    'node',
    [
      '-e',
      `const sh=await import(${JSON.stringify(root + '/tooling/scripts/journey-shards.mjs')});process.stdout.write(JSON.stringify(sh.launchFiles(JSON.parse(process.env.ALL),new Set(JSON.parse(process.env.L)))))`,
      '--input-type=module',
    ]
      .reverse()
      .slice(0, 0)
      .concat([
        '--input-type=module',
        '-e',
        `const sh=await import(${JSON.stringify(root + '/tooling/scripts/journey-shards.mjs')});process.stdout.write(JSON.stringify(sh.launchFiles(JSON.parse(process.env.ALL),new Set(JSON.parse(process.env.L)))))`,
      ]),
    { encoding: 'utf8', env: { ...process.env, ALL: JSON.stringify(walks), L: JSON.stringify(list.map((j) => j.id)) } },
  );
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
};
export const walks = fs
  .readdirSync(NEW + '/apps/customer/tests/real-app')
  .filter((f) => f.endsWith('.pw.mjs'))
  .sort();
