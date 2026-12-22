// The walks part of the merge seal, old and new, on the same pull requests and the same finished runs. Offline.
import fs from 'node:fs';
const [, , oldRoot, newRoot, ...nums] = process.argv;
const S = new URL('..', import.meta.url).pathname;
const J = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
process.env.FAKE_DIR = S + '/bench/sealfake';
fs.mkdirSync(process.env.FAKE_DIR, { recursive: true });
process.env.PATH = S + '/bin:' + process.env.PATH;
const link = (id, dir) => {
  const t = `${process.env.FAKE_DIR}/report-${id}`;
  if (!fs.existsSync(t) && fs.existsSync(dir)) fs.symlinkSync(dir, t);
};
globalThis.fetch = async () => new Response('run', { status: 200 }); // the factory switch says run
const O = await import(oldRoot + '/tooling/ci/merge-seal.mjs'),
  N = await import(newRoot + '/tooling/ci/merge-seal.mjs');
const mainruns = J(S + '/mainruns.json');
for (const r of mainruns.workflow_runs) link(r.id, `${S}/runs/${r.id}`);
let diff = 0,
  ran = 0;
for (const n of nums) {
  const D = `${S}/prs/${n}`;
  if (!fs.existsSync(D + '/done')) {
    console.log('no data', n);
    continue;
  }
  const pull = J(D + '/pull.json'),
    runs = J(D + '/runs.json');
  for (const r of runs.workflow_runs) link(r.id, D + '/report');
  const io = {
    files: async () =>
      fs
        .readFileSync(D + '/files.txt', 'utf8')
        .split('\n')
        .filter((f) => f && !f.startsWith('.github/workflows/')),
    runs: async (w) => (w === 'real-app-journeys.yml' ? structuredClone(runs.workflow_runs) : []),
    jobs: async () => [],
    compare: async () => ({ ahead_by: 0, files: [] }),
    holds: async () => false,
    text: async (p) => fs.readFileSync(D + (p.includes('baseline') ? '/baseline.json' : '/list.json'), 'utf8'),
    get: async (p) =>
      p.includes('/git/trees/')
        ? J(D + '/walks.json')
        : p.includes('real-app-journeys.yml/runs?branch=main')
          ? structuredClone(mainruns)
          : (() => {
              throw new Error('unasked ' + p);
            })(),
  };
  const part = async (M) => {
    const v = await M.judgePull({ repo: 'INTAFACED/intafaced', pull, io, token: 'none' });
    return v.parts[3];
  };
  const say = console.log;
  console.log = () => {};
  const o = await part(O),
    v = await part(N);
  console.log = say;
  if (!/no critical flow/.test(o.why)) ran++;
  const same = o.state === v.state;
  if (!same) diff++;
  console.log(
    `${same ? 'same  ' : 'DIFFER'} #${n} ${pull.merged_at ? 'merged' : 'open  '} ${o.state}/${v.state} ${o.why.slice(0, 130)}${o.why === v.why ? '' : `\n        new: ${v.why.slice(0, 500)}`}`,
  );
}
console.log(`judged ${nums.length}, with walks ${ran}, differently ${diff}`);
