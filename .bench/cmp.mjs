import fs from 'node:fs';
const S = process.argv[2];
const J = (p) => JSON.parse(fs.readFileSync(`${S}/${p}`, 'utf8'));
const { isLaunch } = await import(`${S}/old/launch-journeys.mjs`);
const o = J('old/journeys.json'),
  n = J('new/journeys.json'),
  base = J('old/journey-baseline.json'),
  proven = J('old/proven-steps.json');
const launch = o.filter(isLaunch);
console.log(
  'old total',
  o.length,
  'launch by isLaunch',
  launch.length,
  'new',
  n.length,
  'new steps',
  n.reduce((a, j) => a + j.steps.length, 0),
);
const nm = new Map(n.map((j) => [j.id, j]));
console.log(
  'launch not in new:',
  launch
    .filter((j) => !nm.has(j.id))
    .map((j) => [j.id, JSON.stringify(Object.fromEntries(Object.entries(j).filter(([k]) => k !== 'steps')))]),
);
console.log(
  'new not launch:',
  n.filter((j) => !launch.some((l) => l.id === j.id)).map((j) => j.id),
);
console.log(
  'order: ',
  n.filter((j) => o.find((x) => x.id === j.id).order !== j.order).map((j) => j.id),
  'order set',
  [...new Set(n.map((j) => j.order))],
);
const marks = {};
for (const j of launch) {
  for (const st of j.steps) {
    const e = nm.get(j.id)?.steps.find((x) => x.n === st.n);
    const om = st.money !== false;
    for (const k of Object.keys(st))
      if (!['n', 'money'].includes(k)) (marks[k] ??= []).push(`${j.id}#${st.n}:${JSON.stringify(st[k]).slice(0, 60)}`);
    if (!e) console.log('GONE', j.id, st.n, JSON.stringify(st));
    else {
      if ((e.money !== false) !== om) console.log('MONEY CHANGED', j.id, st.n, st.money, e.money);
      if (
        JSON.stringify(
          Object.keys(st)
            .filter((k) => k !== 'money')
            .map((k) => st[k]),
        ) !==
        JSON.stringify(
          Object.keys(e)
            .filter((k) => k !== 'money')
            .map((k) => e[k]),
        )
      )
        console.log('DIFF', j.id, st.n, JSON.stringify(st).slice(0, 200), '=>', JSON.stringify(e).slice(0, 200));
    }
  }
  const nj = nm.get(j.id);
  if (nj) for (const st of nj.steps) if (!j.steps.some((x) => x.n === st.n)) console.log('ADDED', j.id, st.n);
}
console.log('old step fields', Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, v.length < 12 ? v : v.length])));
console.log(
  'old journey fields',
  [...new Set(launch.flatMap((j) => Object.keys(j)))],
  'new',
  [...new Set(n.flatMap((j) => Object.keys(j)))],
  [...new Set(n.flatMap((j) => j.steps.flatMap((s) => Object.keys(s))))],
);
console.log(
  'money unset in new:',
  n.flatMap((j) => j.steps.filter((s) => s.money === undefined).map((s) => j.id + '#' + s.n)).length,
  'money true',
  n.flatMap((j) => j.steps.filter((s) => s.money === true)).length,
  'false',
  n.flatMap((j) => j.steps.filter((s) => s.money === false)).length,
);
const waits = n.flatMap((j) => j.steps.filter((s) => s.waits).map((s) => `${j.id}#${s.n} money=${s.money}: ${s.waits}`));
console.log('waits', waits);
const ids = new Set(launch.map((j) => j.id));
console.log(
  'baseline states',
  base.steps.reduce((a, e) => ((a[e.state] = (a[e.state] ?? 0) + 1), a), {}),
);
console.log(
  'baseline on launch:',
  base.steps.filter((e) => ids.has(e.step.split('#')[0])),
);
const allNew = new Set(n.flatMap((j) => j.steps.map((s) => `${j.id}#${s.n}`)));
const pl = proven.steps.filter((s) => ids.has(s.split('#')[0]));
console.log(
  'proven',
  proven.steps.length,
  'proven launch',
  pl.length,
  'proven launch not on new list',
  pl.filter((s) => !allNew.has(s)),
  'new list not proven',
  [...allNew].filter((s) => !proven.steps.includes(s)),
);
console.log(
  'proven off-launch by journey',
  Object.entries(
    proven.steps
      .filter((s) => !ids.has(s.split('#')[0]))
      .reduce((a, s) => {
        const k = s.split('#')[0];
        a[k] = (a[k] ?? 0) + 1;
        return a;
      }, {}),
  ),
);
