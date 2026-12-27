#!/usr/bin/env node
// Sorts what the restless sessions found by its cause: the same fault in the same place of the same kind of screen is one line, with how
// many sessions met it and one picture. node tooling/strangers/restless-causes.mjs <folder with the sessions> [--plants]
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
const files = fs
  .readdirSync(root, { recursive: true })
  .map(String)
  .filter((f) => f.endsWith('session.json'));
const all = files.map((f) => ({ ...JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')), from: path.dirname(path.dirname(f)) }));
all.sort((a, b) => a.seed - b.seed);
const loose = (where) => where.replace(/\.(on|off|open|now|up|down|b|n|is-[\w-]+)(?=[.> ]|$)/g, '');
const causes = new Map();
for (const s of all)
  for (const f of s.faults) {
    const kind = /phone/.test(s.shape) ? 'phone' : 'desktop';
    const key = `${f.what} | ${kind} | ${loose(f.where)} | ${f.same}`;
    const c = causes.get(key) ?? {
      what: f.what,
      kind,
      where: loose(f.where),
      same: f.same,
      sessions: [],
      one: f,
      picture: null,
      on: new Set(),
    };
    if (!c.sessions.includes(s.seed)) c.sessions.push(s.seed);
    c.on.add(`${s.os}/${s.engine}/${s.shape}`);
    if (!c.picture && f.picture) c.picture = path.join(root, s.from, f.picture);
    causes.set(key, c);
  }
const lines = [...causes.values()].sort((a, b) => b.sessions.length - a.sessions.length);
if (process.argv.includes('--plants')) {
  const by = new Map();
  for (const s of all) {
    const p = by.get(s.plant) ?? { sessions: 0, kinds: new Map() };
    p.sessions += 1;
    for (const k of new Set(s.faults.map((f) => f.what))) p.kinds.set(k, (p.kinds.get(k) ?? 0) + 1);
    by.set(s.plant, p);
  }
  for (const [plant, p] of by)
    console.log(`${plant}: ${p.sessions} session(s): ${[...p.kinds].map(([k, n]) => `${k} ×${n}`).join(', ') || 'nothing'}`);
}
const pressed = new Set(
  all.flatMap((s) =>
    s.steps.filter((x) => x.name && /press|hold/.test(x.act)).map((x) => `${x.place}|${x.name.replace(/[\d.,$%×+−-]+/g, '#')}`),
  ),
);
const broke = all.filter((s) => s.notes?.broke);
console.log(
  `${all.length} sessions, ${all.filter((s) => s.faults.length === 0 && !s.notes?.broke).length} without a fault, ${lines.length} causes, ${broke.length} sessions broke off`,
);
const sum = (f) => all.reduce((a, s) => a + (f(s) ?? 0), 0);
console.log(
  `${sum((s) => s.steps.length)} steps, ${pressed.size} different things pressed, ${sum((s) => (s.notes.account ? 1 : 0))} accounts, ${sum((s) => s.notes.orders)} orders, ${sum((s) => s.notes.fills)} fills, books to the last digit in ${sum((s) => (s.notes.books ? 1 : 0))}, copied ${sum((s) => (s.notes.copied ? 1 : 0))}`,
);
for (const s of broke.slice(0, 5)) console.log(`BROKE ${s.seed}: ${s.notes.broke.split('\n').slice(0, 2).join(' ')}`);
// Orders the app or the exchange didn't take, with the words the person read: no fault by itself, but each reason has to make sense.
const notSent = new Map();
for (const s of all)
  for (const t of s.notes.notSent ?? []) {
    const same = t.replace(/[\d.,]+/g, '#').slice(0, 170);
    notSent.set(same, [...(notSent.get(same) ?? []), s.seed]);
  }
for (const [t, seeds] of [...notSent].sort((x, y) => y[1].length - x[1].length))
  console.log(`NOT SENT ${seeds.length}×: ${t} · s${seeds.slice(0, 4).join(',s')}`);
const limit = Number(process.env.TOP ?? 60);
for (const c of lines.slice(0, limit))
  console.log(
    `${c.sessions.length}× [${c.kind}] ${c.what} · ${c.one.path} · ${c.where.slice(-110)} · ${c.one.words.slice(0, 150)}${c.one.more ? ` · ${c.one.more.slice(0, 80)}` : ''} · s${c.sessions.slice(0, 4).join(',s')}${c.on.size === 1 ? ` · only ${[...c.on][0]}` : ''} · ${c.picture ?? ''}`,
  );
