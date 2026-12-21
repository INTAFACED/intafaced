#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MENU_REACH } from '../scripts/menu-crawl.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const BETA_SCREENS = 'beta screens';
export const BETA_MOVES = 'beta moves';
const CRAWL_FILE = /(?:^|\/)menu-reach\.pw\.mjs$/;
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)(?:\s+#|,\s+part of #)(\d+)\b/;
export const stepOf = (title) => {
  const m = STEP_TITLE.exec(title ?? '');
  return m ? `${m[1]}#${Number(m[2])}` : null;
};

const annotationsOf = (tests) =>
  (tests ?? []).flatMap((t) => [...(t.annotations ?? []), ...(t.results ?? []).flatMap((r) => r.annotations ?? [])]);

const passed = (spec) => spec.ok !== false && (spec.tests ?? []).length > 0 && spec.tests.every((t) => t?.status === 'expected');

export function readReport(report) {
  let crawl = null;
  const screens = {};
  const moves = new Map();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const notes = annotationsOf(spec.tests);
      if (CRAWL_FILE.test(spec.file ?? suite.file ?? '') && String(spec.title).startsWith('menu reach:')) {
        const last = (spec.tests ?? []).flatMap((t) => t.results ?? []).at(-1);
        const a = (last?.annotations ?? []).find((x) => x?.type === MENU_REACH);
        try {
          crawl = a ? JSON.parse(a.description) : { unread: 'the crawl test left no record' };
        } catch {
          crawl = { unread: 'the crawl record is not JSON' };
        }
      }
      const step = stepOf(spec.title);
      if (!step) continue;
      if (passed(spec))
        for (const a of notes) {
          if (a?.type !== BETA_MOVES) continue;
          try {
            for (const m of JSON.parse(a.description))
              if (Array.isArray(m) && m.length === 2 && m.every((p) => typeof p === 'string' && p.startsWith('/')))
                moves.set(JSON.stringify(m), m);
          } catch {}
        }
      for (const a of notes) {
        if (a?.type !== BETA_SCREENS) continue;
        try {
          for (const path of JSON.parse(a.description)) if (typeof path === 'string') (screens[step] ??= new Set()).add(path);
        } catch {}
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of report?.suites ?? []) walk(s);
  return { crawl, screens, moves: [...moves.values()] };
}

export function pathsOf(crawl, screens, moves = []) {
  const out = new Set();
  for (const side of [crawl?.signedOut, crawl?.signedIn]) {
    for (const r of side?.roots ?? []) out.add(r);
    for (const [a, b] of side?.edges ?? []) out.add(a).add(b);
  }
  for (const set of Object.values(screens ?? {})) for (const p of set) out.add(p);
  for (const [a, b] of moves) out.add(a).add(b);
  return [...out].sort();
}

export function menuReach({ crawl, screens, moves = [], roomOf, hidden }) {
  if (!crawl) return { unread: 'no crawl record: apps/customer/tests/real-app/menu-reach.pw.mjs did not run in this run' };
  if (crawl.unread) return { unread: `the crawl broke: ${crawl.unread}` };
  if (!crawl.signedOut || !crawl.signedIn) return { unread: 'the crawl record lacks a signed-out or a signed-in crawl' };
  const left = (crawl.signedOut.left ?? 0) + (crawl.signedIn.left ?? 0);
  if (crawl.signedOut.partial || crawl.signedIn.partial) return { unread: `the crawl was cut short with ${left} rooms not opened` };
  if (!Object.keys(screens).length) return { unread: 'no journey test recorded its screens (beta screens)' };
  const node = (path) => {
    if (hidden.has(path)) return null;
    const r = roomOf(path);
    return r ? r.room : null;
  };
  const seen = new Set();
  const landsAt = new Map();
  for (const side of [crawl.signedOut, crawl.signedIn])
    for (const [path, landed] of side.opened ?? []) {
      const at = node(landed);
      if (at === null) continue;
      seen.add(at);
      const from = node(path);
      if (from !== null && from !== at && !landsAt.has(from)) landsAt.set(from, [at, landed]);
    }
  const landings = new Map();
  for (const [i, side] of [crawl.signedOut, crawl.signedIn].entries())
    for (const [path, landed] of side.opened ?? []) {
      const from = node(path);
      if (from === null) continue;
      if (!landings.has(from)) landings.set(from, [false, false]);
      if (node(landed) !== from) landings.get(from)[i] = true;
    }
  const forwards = new Set([...landings].filter(([room, both]) => both.every(Boolean) && !seen.has(room)).map(([room]) => room));
  const next = new Map();
  for (const side of [crawl.signedOut, crawl.signedIn])
    for (const [a, b] of side.edges ?? []) {
      const from = node(a);
      let to = node(b);
      let path = b;
      if (to !== null && !seen.has(to) && landsAt.has(to)) [to, path] = landsAt.get(to);
      if (from === null || to === null || from === to || !seen.has(to)) continue;
      if (!next.has(from)) next.set(from, []);
      next.get(from).push([to, path]);
    }
  for (const [a, b] of moves) {
    const from = node(a);
    const to = node(b);
    if (from === null || to === null || from === to) continue;
    if (!next.has(from)) next.set(from, []);
    next.get(from).push([to, b]);
  }
  const reached = {};
  const queue = [];
  for (const side of [crawl.signedOut, crawl.signedIn])
    for (const root of side.roots ?? []) {
      const room = node(root);
      if (room === null || reached[room] || !seen.has(room)) continue;
      reached[room] = [root];
      queue.push(room);
    }
  while (queue.length) {
    const room = queue.shift();
    for (const [to, path] of next.get(room) ?? []) {
      if (reached[to]) continue;
      reached[to] = [...reached[room], path];
      queue.push(to);
    }
  }
  const stepRooms = {};
  const notReached = [];
  for (const step of Object.keys(screens).sort()) {
    const rooms = new Set();
    const out = [];
    for (const path of [...screens[step]].sort()) {
      if (hidden.has(path)) continue;
      const r = roomOf(path);
      if (!r || r.alias || forwards.has(r.room)) continue;
      rooms.add(r.room);
      if (!reached[r.room]) out.push(path);
    }
    stepRooms[step] = [...rooms].sort();
    if (out.length) notReached.push({ step, paths: out });
  }
  return { reached, stepRooms, notReached };
}

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const firstLine = (e) =>
  String(e?.stderr || e?.message || e)
    .trim()
    .split('\n')[0]
    .slice(0, 300);
export const BETA_RULE = fileURLToPath(new URL('./beta-hides.mjs', import.meta.url));
export const ROUTES = fileURLToPath(new URL('../../apps/customer/src/app/navigation.ts', import.meta.url));

function hiddenBy(rule, paths) {
  if (!existsSync(rule)) throw new Error(`the beta's rule ${rule} is missing`);
  const got = JSON.parse(
    execFileSync(process.execPath, [rule], { input: JSON.stringify(paths), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }),
  ).hidden;
  if (!Array.isArray(got)) throw new Error('the beta rule gave no list');
  return new Set(got);
}

async function main() {
  const reportPath = arg('--report');
  const outPath = arg('--out');
  if (!reportPath || !outPath) throw new Error('usage: menu-reach.mjs --report <report.json> --out <menu-reach.json>');
  let out;
  try {
    const { crawl, screens, moves } = readReport(JSON.parse(readFileSync(reportPath, 'utf8')));
    const early = menuReach({ crawl, screens, roomOf: () => null, hidden: new Set() });
    if (early.unread) out = early;
    else {
      const { tsImport } = await import('tsx/esm/api');
      const { findRoom } = await tsImport(arg('--routes') ?? ROUTES, import.meta.url);
      const roomOf = (path) => {
        const room = findRoom(path);
        return room ? { room: room.path, alias: Boolean(room.alias) } : null;
      };
      const hidden = hiddenBy(arg('--beta-rule') ?? BETA_RULE, pathsOf(crawl, screens, moves));
      out = {
        ...menuReach({ crawl, screens, moves, roomOf, hidden }),
        moves: moves.length,
        crawl: {
          opened: (crawl.signedOut.opened?.length ?? 0) + (crawl.signedIn.opened?.length ?? 0),
          errors: [...(crawl.signedOut.errors ?? []), ...(crawl.signedIn.errors ?? [])].length,
          partial: Boolean(crawl.signedOut.partial || crawl.signedIn.partial),
        },
      };
    }
  } catch (e) {
    out = { unread: firstLine(e) };
  }
  writeFileSync(outPath, `${JSON.stringify(out)}\n`);
  const lines = [
    `### Reached through the menus on the hosted beta: ${out.unread ? 'unknown' : `${Object.keys(out.stepRooms).length - out.notReached.length} of ${Object.keys(out.stepRooms).length} steps`}`,
    '',
    'A step counts as proven only when a trader can reach its screens on the build the hosted beta serves, by links from the front page or Home (owner decision, 24 Nov 2026; menu-reach.json `notReached`). It does not turn this run red.',
    '',
    ...(out.unread
      ? [`Unknown: ${out.unread}. No step of this run is known to be reached.`]
      : out.notReached.length
        ? out.notReached.map((r) => `- ${r.step}: ${r.paths.join(', ')}`)
        : ['Every step is reached.']),
    '',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

if (isEntry(import.meta.url)) await main();
