// compare.mjs <dir with a/ and b/> <out dir>: what each open screen lost between side a (without the cut) and side b (with it).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [dir, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const roles = ['holder-laptop', 'holder-phone', 'light', 'staff'];
const load = (side, role) => {
  const f = join(dir, side, `${role}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};
// A line without what changes between two runs of the same version: ids, numbers, times, names of TEST people.
const plain = (s) =>
  String(s)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/0x[0-9a-f]+(…|\.\.\.)?[0-9a-f]*/gi, ':hex')
    .replace(/\bosn?[a-z0-9]{8,}(@[a-z.-]+)?/gi, ':me')
    .replace(/\b(Mon|Tues?|Wed(nes)?|Thu(rs)?|Fri|Sat(ur)?|Sun)(day)?\b/g, 'DAY')
    .replace(
      /\b(Jan(uary)?|Feb(ruary)?|Mar(ch)?|Apr(il)?|May|June?|July?|Aug(ust)?|Sep(tember)?|Oct(ober)?|Nov(ember)?|Dec(ember)?)\b/g,
      'MON',
    )
    .replace(/[−+-]?\$?\d[\d.,:]*%?/g, '#')
    .replace(/#(\s*#)+/g, '#')
    .replace(/# (seconds?|minutes?|hours?|days?|s|m|h|d)( ago)?\b/g, '# TIME')
    .replace(/\s+/g, ' ')
    .trim();
const set = (list) => new Set((list ?? []).map(plain).filter(Boolean));
const minus = (a, b) => [...a].filter((x) => !b.has(x));
const ok = (s) => s > 0 && s < 400;
const calls = (rows) => {
  const m = new Map();
  for (const r of rows ?? []) {
    const k = `${r.m} ${r.h}${r.p}`;
    const v = m.get(k) ?? { ok: 0, bad: new Set() };
    if (ok(r.s)) v.ok += 1;
    else v.bad.add(`${r.s}${r.c ? ` ${r.c}` : ''}`);
    m.set(k, v);
  }
  return m;
};
function callDiff(a, b) {
  const A = calls(a);
  const B = calls(b);
  const gone = [];
  const refused = [];
  for (const [k, v] of A) {
    const w = B.get(k);
    if (!w) gone.push(`${k}${v.ok ? '' : ` (was ${[...v.bad]})`}`);
    else if (v.ok && w.bad.size && !v.bad.size) refused.push(`${k}: ${w.ok ? 'sometimes ' : ''}${[...w.bad]}`);
  }
  const fresh = [];
  for (const [k, w] of B) if (!A.has(k)) fresh.push(`${k}${w.ok ? '' : ` ${[...w.bad]}`}`);
  return { gone, refused, fresh };
}
const errs = (r) => new Set([...(r.console ?? []), ...(r.errors ?? []).map((e) => `PAGE ERROR ${e}`)].map(plain));
const wsOf = (r) => set((r.ws ?? []).filter((x) => !x.startsWith('got')));
const rows = [];
const totals = { screens: 0, controls: 0, links: 0, requests: 0, presses: 0, searches: 0, old: 0 };
const note = (where, kind, items) => items.length && rows.push({ where, kind, items });
for (const role of roles) {
  const [a, b] = [load('a', role), load('b', role)];
  if (!a || !b) {
    rows.push({ where: role, kind: 'NOT COMPARED', items: [`side ${!a ? 'a' : 'b'} left no record`] });
    continue;
  }
  const bad = (s) => s.setup.filter((x) => !x.ok).map((x) => `${x.name}: ${x.why}`);
  note(`${role} setup`, 'setup failed on a', bad(a));
  note(`${role} setup`, 'setup failed on b', bad(b));
  for (const [name, runA] of Object.entries(a.runs)) {
    const runB = b.runs[name];
    if (!runB) {
      rows.push({ where: name, kind: 'NOT COMPARED', items: ['side b has no such run'] });
      continue;
    }
    if (runA.searches) {
      for (const s of runA.searches) {
        const t = runB.searches.find((x) => x.q === s.q);
        totals.searches += 1;
        if (!t) {
          rows.push({ where: `search "${s.q}"`, kind: 'NOT COMPARED', items: ['missing on b'] });
          continue;
        }
        note(`search "${s.q}"`, 'results lost', minus(set(s.found), set(t.found)));
        note(`search "${s.q}"`, 'results new', minus(set(t.found), set(s.found)));
        if (Boolean(s.bad) !== Boolean(t.bad)) note(`search "${s.q}"`, 'search box differs', [`a: ${s.bad} b: ${t.bad}`]);
      }
      continue;
    }
    for (const r of runA.screens) {
      const s = runB.screens.find((x) => x.room === r.room);
      const where = `${name} ${r.room}`;
      if (!s) {
        rows.push({ where, kind: 'NOT COMPARED', items: ['not visited on b'] });
        continue;
      }
      const old = name === 'old-addresses';
      totals[old ? 'old' : 'screens'] += 1;
      if (plain(r.at) !== plain(s.at) || r.notFound !== s.notFound)
        rows.push({
          where,
          kind: 'opens elsewhere',
          items: [`a: ${r.at}${r.notFound ? ' (not found)' : ''} "${r.h1}" | b: ${s.at}${s.notFound ? ' (not found)' : ''} "${s.h1}"`],
        });
      if (old) {
        note(
          where,
          'new errors',
          minus(errs(s), errs(r)).filter((x) => /PAGE ERROR/.test(x)),
        );
        continue;
      }
      if (plain(r.h1) !== plain(s.h1)) rows.push({ where, kind: 'heading', items: [`a: ${r.h1} | b: ${s.h1}`] });
      if (r.settled !== s.settled) rows.push({ where, kind: 'settles', items: [`a: ${r.settled} | b: ${s.settled}`] });
      if (r.wide !== s.wide) rows.push({ where, kind: 'runs past the width', items: [`a: ${r.wide}px | b: ${s.wide}px`] });
      const [la, lb, ca, cb] = [set(r.links), set(s.links), set(r.controls), set(s.controls)];
      totals.links += la.size;
      totals.controls += ca.size;
      note(where, 'links lost', minus(la, lb));
      note(where, 'links new', minus(lb, la));
      note(where, 'controls lost', minus(ca, cb));
      note(where, 'controls new', minus(cb, ca));
      const [wa, wb] = [set(String(r.words).split('\n')), set(String(s.words).split('\n'))];
      note(where, 'words lost', minus(wa, wb));
      note(where, 'words new', minus(wb, wa));
      const c = callDiff(r.requests, s.requests);
      totals.requests += calls(r.requests).size;
      note(where, 'REQUEST REFUSED NOW', c.refused);
      note(where, 'requests gone', c.gone);
      note(where, 'requests new', c.fresh);
      note(where, 'new errors', minus(errs(s), errs(r)));
      note(where, 'errors gone', minus(errs(r), errs(s)));
      note(where, 'streams gone', minus(wsOf(r), wsOf(s)));
      note(where, 'streams new', minus(wsOf(s), wsOf(r)));
      for (const p of r.presses ?? []) {
        const q = (s.presses ?? []).find((x) => x.role === p.role && plain(x.name) === plain(p.name));
        const at = `${where} › ${p.role} "${plain(p.name)}"`;
        if (!q) {
          rows.push({ where: at, kind: 'press missing on b', items: [`a opened ${p.added?.length ?? 0} lines`] });
          continue;
        }
        totals.presses += 1;
        if (plain(p.at ?? '') !== plain(q.at ?? ''))
          rows.push({ where: at, kind: 'press opens elsewhere', items: [`a: ${p.at} | b: ${q.at}`] });
        if (Boolean(p.bad) !== Boolean(q.bad))
          rows.push({ where: at, kind: 'press', items: [`a: ${p.bad ?? 'ok'} | b: ${q.bad ?? 'ok'}`] });
        note(at, 'opened words lost', minus(set(p.added), set(q.added)));
        note(at, 'opened words new', minus(set(q.added), set(p.added)));
        const d = callDiff(p.requests, q.requests);
        totals.requests += calls(p.requests).size;
        note(at, 'REQUEST REFUSED NOW', d.refused);
        note(at, 'requests gone', d.gone);
        note(at, 'requests new', d.fresh);
        note(at, 'new errors', minus(errs(q), errs(p)));
      }
      if (r.shot && s.shot) (globalThis.pairs ??= []).push({ where, a: r.shot, b: s.shot });
    }
  }
}
// The noise of main against main, taken off when it is given: the same place, kind and line differed with no cut at all.
const noiseFile = process.env.OPEN_SCREENS_NOISE;
const noise = new Set(
  noiseFile && existsSync(noiseFile)
    ? JSON.parse(readFileSync(noiseFile, 'utf8')).flatMap((r) => r.items.flatMap((i) => [`${r.where}|${i}`]))
    : [],
);
for (const r of rows) r.quiet = r.items.filter((i) => !noise.has(`${r.where}|${i}`));
writeFileSync(join(out, 'differences.json'), JSON.stringify(rows, null, 1));
writeFileSync(join(out, 'pairs.json'), JSON.stringify(globalThis.pairs ?? []));
const kinds = {};
for (const r of rows) kinds[r.kind] = [(kinds[r.kind]?.[0] ?? 0) + r.items.length, (kinds[r.kind]?.[1] ?? 0) + r.quiet.length];
const order = [
  'NOT COMPARED',
  'REQUEST REFUSED NOW',
  'opens elsewhere',
  'press opens elsewhere',
  'new errors',
  'links lost',
  'controls lost',
  'press missing on b',
  'press',
  'requests gone',
  'streams gone',
  'results lost',
  'words lost',
  'opened words lost',
  'heading',
  'settles',
  'runs past the width',
];
const text = [
  `compared: ${JSON.stringify(totals)}`,
  '',
  '| kind | differences | not seen in main against main |',
  '| --- | --- | --- |',
  ...Object.entries(kinds)
    .sort((x, y) => ((order.indexOf(x[0]) + 99) % 99) - ((order.indexOf(y[0]) + 99) % 99))
    .map(([k, [n, q]]) => `| ${k} | ${n} | ${q} |`),
  '',
];
for (const kind of order) {
  const mine = rows.filter((r) => r.kind === kind && r.quiet.length);
  if (!mine.length) continue;
  text.push(`## ${kind}`, '');
  for (const r of mine.slice(0, 150))
    text.push(
      `- ${r.where}: ${r.quiet.slice(0, 12).join(' ¦ ').slice(0, 900)}${r.quiet.length > 12 ? ` … and ${r.quiet.length - 12} more` : ''}`,
    );
  if (mine.length > 150) text.push(`- … and ${mine.length - 150} more places`);
  text.push('');
}
writeFileSync(join(out, 'report.md'), text.join('\n'));
console.log(text.slice(0, 400).join('\n'));
