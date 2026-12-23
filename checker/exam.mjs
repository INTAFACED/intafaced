// exam.mjs <old service> <new service> <part/parts>: what a removed or changed test noticed on the old side has to be noticed on the new side.
import fs from 'node:fs';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { open } from './run.mjs';
const me = fileURLToPath(import.meta.url);
if (process.argv[2] === 'side') {
  const [, , , root, side, inFile, outFile, part, parts] = process.argv;
  const job = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  const x = await open(root);
  const files = (side === 'old' ? job.oldTests : (process.env.EXAM_NEW?.split(',') ?? x.files)).filter((f) => x.files.includes(f));
  const say = (...a) => console.log(`[${side} ${part}]`, ...a);
  const broken = [];
  const by = new Map();
  const chunks = [];
  for (let i = 0; i < files.length; i += 8) chunks.push(files.slice(i, i + 8));
  for (const c of chunks) {
    let r = await x.reach(c);
    if (r.failed)
      for (const f of c) {
        const one = await x.reach([f]);
        if (one.failed) {
          broken.push([f, one.why[0]]);
          by.delete(f);
        } else for (const [k, v] of one.by) by.set(k, v);
      }
    else for (const [k, v] of r.by) by.set(k, v);
  }
  if (broken.length) say('tests that fail without a mistake, left out:', JSON.stringify(broken));
  say(files.length, 'tests,', by.size, 'measured');
  const known = new Map(x.all(job.files.filter((f) => fs.existsSync(path.join(root, f)))).map((p) => [p.id, p]));
  let todo;
  if (side === 'old') {
    const there = new Set(job.newIds);
    const all = [...known.keys()].filter((id) => there.has(id) && [...by.values()].some((s) => s.has(id))).sort();
    todo = all.filter((_, i) => i % parts === Number(part));
    say(all.length, 'mistakes in reach of the removed or changed tests;', todo.length, 'here');
  } else todo = job.todo;
  const result = [];
  const started = Date.now();
  const size = (f) => by.get(f).size;
  for (const id of todo) {
    let hit = null;
    const cand = [...by.keys()].filter((f) => by.get(f).has(id)).sort((a, b) => size(a) - size(b));
    for (const f of cand) {
      const n = await x.noticed(id, f);
      if (n.failed) {
        hit = { f, why: n.why[0] ?? '' };
        break;
      }
    }
    const { s, e, ...p } = known.get(id) ?? { id };
    result.push({ ...p, hit, tried: cand.length });
  }
  say(todo.length, 'planted in', Math.round((Date.now() - started) / 1000), 's');
  fs.writeFileSync(outFile, JSON.stringify({ result, broken }));
  await x.close();
  process.exit(0);
}
const [, , oldRoot, newRoot, slice] = process.argv;
const [part, parts] = slice.split('/').map(Number);
const tmp = fs.mkdtempSync('/tmp/exam-');
const job = JSON.parse(fs.readFileSync(path.join(path.dirname(me), 'job.json'), 'utf8'));
const run = (root, side, input) =>
  new Promise((ok, no) => {
    const i = `${tmp}/${side}.in`,
      o = `${tmp}/${side}.out`;
    fs.writeFileSync(i, JSON.stringify(input));
    fork(me, ['side', root, side, i, o, part, parts], { cwd: root, stdio: 'inherit' }).on('exit', (c) =>
      c === 0 && fs.existsSync(o) ? ok(JSON.parse(fs.readFileSync(o, 'utf8'))) : no(new Error(`${side} stopped with ${c}`)),
    );
  });
const old = await run(oldRoot, 'old', job);
const seen = old.result.filter((r) => r.hit);
console.log(`OLD part ${slice}: planted ${old.result.length}, noticed ${seen.length}`);
const now = await run(newRoot, 'new', { ...job, todo: seen.map((r) => r.id) });
const lost = now.result.filter((r) => !r.hit);
console.log(`NEW part ${slice}: planted ${now.result.length}, noticed ${now.result.length - lost.length}, LOST ${lost.length}`);
const was = new Map(seen.map((r) => [r.id, r.hit]));
for (const l of lost)
  console.log('LOST', JSON.stringify({ at: `${l.file}:${l.line}`, kind: l.kind, was: l.was, tried: l.tried, oldTest: was.get(l.id) }));
for (const r of old.result.filter((r) => !r.hit)) console.log('NEITHER', `${r.file}:${r.line} | ${r.kind} | ${r.was}`);
