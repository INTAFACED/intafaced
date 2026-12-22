// compare.mjs <dir with a/ and b/> <out dir> [another record of main ...]: what each open screen lost between side a
// (without the cut) and side b (with it). A line counts as lost only when a and every other record of main have it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [dir, out, ...more] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const roles = ['holder-laptop', 'holder-phone', 'light', 'staff'];
const load = (d, role) => {
  const f = [join(d, `${role}.json`), join(d, `open-screens-${role}`, `${role}.json`)].find((x) => existsSync(x));
  return f ? JSON.parse(readFileSync(f, 'utf8')) : null;
};
// A line without what changes between two runs of the same version: ids, numbers, times, names of TEST people.
const plain = (s) =>
  String(s)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/test-partner-move-[0-9a-f]+-\d+/gi, ':move')
    .replace(/test-p…\S*/gi, ':move')
    .replace(/0x[0-9a-f]+(…|\.\.\.)?[0-9a-f]*/gi, ':hex')
    .replace(/· [0-9A-F]{8}\b/g, '· :ref')
    .replace(/\b[0-9A-F]{8}\b(?= (Our|Open))/g, ':ref')
    .replace(/sha256?:? ?[0-9a-f]+…[0-9a-f]+/gi, ':sha')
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
const good = (s) => s > 0 && s < 400;

/** One record as places: place → kind → lines; `bad` keeps every refusal with its code. */
function places(record) {
  const map = new Map();
  if (!record) return map;
  const at = (where) => {
    if (!map.has(where)) map.set(where, { lines: {}, bad: new Map(), errors: new Set(), one: {}, shot: null });
    return map.get(where);
  };
  const add = (where, kind, list) => {
    const p = at(where);
    const s = (p.lines[kind] ??= new Set());
    for (const x of list ?? []) {
      const l = plain(x);
      if (l) s.add(l);
    }
  };
  const calls = (where, rows) => {
    add(where, 'request', []);
    add(where, 'answer', []);
    for (const r of rows ?? []) {
      const k = `${r.m} ${r.h}${r.p}`;
      add(where, 'request', [k]);
      if (good(r.s)) add(where, 'answer', [k]);
      else {
        const b = at(where).bad;
        const l = plain(k);
        (b.get(l) ?? b.set(l, new Set()).get(l)).add(`${r.s}${r.c ? ` ${r.c}` : ''}`);
      }
    }
  };
  const rest = (where, r) => {
    calls(where, r.requests);
    add(
      where,
      'stream',
      (r.ws ?? []).filter((x) => !x.startsWith('got')),
    );
    for (const e of [...(r.console ?? []), ...(r.errors ?? []).map((x) => `PAGE ERROR ${x}`)]) at(where).errors.add(plain(e));
  };
  for (const [name, run] of Object.entries(record.runs)) {
    for (const s of run.searches ?? []) {
      add(`search "${s.q}"`, 'search result', s.found);
      rest(`search "${s.q}"`, s);
      at(`search "${s.q}"`).one.box = s.bad ? 'no search box' : 'ok';
    }
    for (const r of run.screens ?? []) {
      const where = `${name} ${r.room}`;
      const p = at(where);
      p.one = {
        opens: `${plain(r.at)}${r.notFound ? ' (NOT FOUND)' : ''}`,
        heading: plain(r.h1),
        settled: String(r.settled),
        wide: r.wide > 0 ? 'runs past the width' : 'fits',
      };
      p.shot = r.shot;
      if (name === 'old-addresses') {
        for (const e of r.errors ?? []) p.errors.add(plain(`PAGE ERROR ${e}`));
        continue;
      }
      add(where, 'link', r.links);
      add(where, 'control', r.controls);
      add(where, 'words', String(r.words ?? '').split('\n'));
      rest(where, r);
      for (const q of r.presses ?? []) {
        if (q.gone) continue;
        const pressed = `${where} › ${q.role} "${plain(q.name)}"`;
        add(where, 'press', [`${q.role} "${plain(q.name)}"`]);
        const had = map.has(pressed);
        const w = at(pressed);
        if (!had) w.one = { opens: plain(q.at ?? ''), press: q.bad ? 'cannot be pressed' : 'ok' };
        add(pressed, 'opened words', q.added);
        rest(pressed, q);
      }
    }
  }
  return map;
}

const rows = [];
const pairs = [];
const totals = { screens: 0, old: 0, links: 0, controls: 0, words: 0, requests: 0, presses: 0, searches: 0 };
const everywhere = { a: {}, b: {}, more: more.map(() => ({})) };
const count = (box, kind, list) => {
  const s = (box[kind] ??= new Set());
  for (const x of list) s.add(x);
};
for (const role of roles) {
  const [ra, rb] = [load(join(dir, 'a'), role), load(join(dir, 'b'), role)];
  if (!ra && !rb) continue;
  if (!ra || !rb) {
    rows.push({ where: role, kind: 'NOT COMPARED', items: [`side ${!ra ? 'a' : 'b'} left no record`], steady: true });
    continue;
  }
  for (const [side, r] of [
    ['a', ra],
    ['b', rb],
  ])
    for (const x of r.setup.filter((s) => !s.ok))
      rows.push({ where: `${role} setup`, kind: 'NOT COMPARED', items: [`${side}: ${x.name}: ${x.why}`], steady: true });
  const [A, B] = [places(ra), places(rb)];
  const M = more.map((d) => places(load(d, role)));
  for (const [box, map] of [[everywhere.a, A], [everywhere.b, B], ...M.map((m, i) => [everywhere.more[i], m])])
    for (const p of map.values()) {
      for (const [kind, set] of Object.entries(p.lines)) count(box, kind === 'opened words' ? 'words' : kind, set);
      count(
        box,
        'link address',
        [...(p.lines.link ?? [])].map((l) => l.replace(/^.* -> /, '')),
      );
    }
  for (const [where, a] of A) {
    const b = B.get(where);
    const refs = M.map((m) => m.get(where)).filter(Boolean);
    const screen = !where.includes(' › ') && !where.startsWith('search ');
    if (where.startsWith('old-addresses ')) totals.old += 1;
    else if (screen) totals.screens += 1;
    else if (where.startsWith('search ')) totals.searches += 1;
    else totals.presses += 1;
    for (const [k, t] of [
      ['link', 'links'],
      ['control', 'controls'],
      ['words', 'words'],
      ['request', 'requests'],
    ])
      totals[t] += a.lines[k]?.size ?? 0;
    if (!b) {
      if (screen) rows.push({ where, kind: 'NOT COMPARED', items: ['not visited on b'], steady: true });
      continue;
    }
    for (const [k, v] of Object.entries(a.one))
      if (b.one[k] !== v)
        rows.push({
          where,
          kind: k,
          items: [`a: ${v} | b: ${b.one[k]}`],
          steady: refs.length === M.length && refs.every((r) => r.one[k] === v),
        });
    for (const [kind, set] of Object.entries(a.lines)) {
      const other = b.lines[kind] ?? new Set();
      const lost = [...set].filter((x) => !other.has(x));
      const steady = lost.filter((x) => refs.length === M.length && refs.every((r) => r.lines[kind]?.has(x)));
      if (kind === 'answer') {
        const refused = lost.concat([...set].filter((x) => other.has(x) && b.bad.has(x))).filter((x) => b.bad.has(x) && !a.bad.has(x));
        for (const x of refused)
          rows.push({
            where,
            kind: 'REQUEST REFUSED NOW',
            items: [`${x}: ${other.has(x) ? 'sometimes ' : ''}${[...b.bad.get(x)].join(', ')}`],
            steady: refs.every((r) => !r.bad.has(x)),
          });
        continue;
      }
      if (steady.length) rows.push({ where, kind: `${kind} lost`, items: steady, steady: true });
      const loose = lost.filter((x) => !steady.includes(x));
      if (loose.length) rows.push({ where, kind: `${kind} lost`, items: loose, steady: false });
      const fresh = [...other].filter((x) => !set.has(x) && !refs.some((r) => r.lines[kind]?.has(x)));
      if (fresh.length) rows.push({ where, kind: `${kind} new`, items: fresh, steady: false });
    }
    const errors = [...b.errors].filter((x) => !a.errors.has(x));
    const known = errors.filter((x) => refs.some((r) => r.errors.has(x)));
    if (errors.length > known.length)
      rows.push({
        where,
        kind: 'error new',
        items: errors.filter((x) => !known.includes(x)),
        steady: errors.some((x) => /PAGE ERROR/.test(x)),
      });
    for (const [x, codes] of b.bad)
      if (a.bad.has(x) && [...codes].some((c) => !a.bad.get(x).has(c)))
        rows.push({
          where,
          kind: 'refused in another way',
          items: [`${x}: a ${[...a.bad.get(x)].join(', ')} | b ${[...codes].join(', ')}`],
          steady: !refs.some((r) => [...codes].every((c) => r.bad.get(x)?.has(c) || a.bad.get(x).has(c))),
        });
    if (a.shot && b.shot) pairs.push({ where, a: a.shot, b: b.shot });
  }
}
// Seen somewhere on a and in every other record of main, and nowhere at all on b: the clearest loss there is.
const nowhere = {};
for (const kind of ['answer', 'request', 'link address', 'control', 'words', 'stream', 'search result', 'press'])
  nowhere[kind] = [...(everywhere.a[kind] ?? [])].filter(
    (x) => !everywhere.b[kind]?.has(x) && everywhere.more.every((m) => !m[kind] || m[kind].has(x)),
  );
writeFileSync(join(out, 'differences.json'), JSON.stringify({ totals, nowhere, rows }, null, 1));
writeFileSync(join(out, 'pairs.json'), JSON.stringify(pairs));
const kinds = {};
for (const r of rows) {
  const k = (kinds[r.kind] ??= [0, 0]);
  k[0] += r.items.length;
  if (r.steady) k[1] += r.items.length;
}
const text = [
  `compared: ${JSON.stringify(totals)}; other records of main: ${more.length}`,
  '',
  '| kind | differences | steady: every record of main has it |',
  '| --- | --- | --- |',
  ...Object.entries(kinds)
    .sort()
    .map(([k, [n, q]]) => `| ${k} | ${n} | ${q} |`),
  '',
  '## Nowhere on b any more',
  '',
  ...Object.entries(nowhere).map(([k, l]) => `- ${k}: ${l.length}${l.length ? ` — ${l.slice(0, 40).join(' ¦ ').slice(0, 3000)}` : ''}`),
  '',
];
for (const kind of [...new Set(rows.map((r) => r.kind))].sort()) {
  const mine = rows.filter((r) => r.kind === kind && r.steady && !kind.replace('error new', 'error').endsWith(' new'));
  if (!mine.length) continue;
  text.push(`## ${kind}`, '');
  for (const r of mine.slice(0, 120))
    text.push(
      `- ${r.where}: ${r.items.slice(0, 12).join(' ¦ ').slice(0, 900)}${r.items.length > 12 ? ` … and ${r.items.length - 12} more` : ''}`,
    );
  if (mine.length > 120) text.push(`- … and ${mine.length - 120} more places`);
  text.push('');
}
writeFileSync(join(out, 'report.md'), text.join('\n'));
console.log(text.slice(0, 400).join('\n'));
