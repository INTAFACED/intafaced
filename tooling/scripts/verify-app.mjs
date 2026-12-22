#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKOUT, slotClaims, slotPorts } from './local-test-facts.mjs';
import { JOURNEY_DIR, onlyReady, readyStack, realIo, refusal } from './journey-local.mjs';
import { READS_PAST, withoutComments } from './journey-market-past.mjs';
import { WORLD, declaredWorld, marketLive, stackFresh } from '../../apps/customer/tests/real-app/world-line.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STACK = path.join(HERE, 'local-test-stack.mjs');
const CONFIG = path.join(JOURNEY_DIR, 'real-app.playwright.config.mjs');
const LOOK_CONFIG = path.join(HERE, 'verify-look.config.mjs');
const VERIFY_DIR = path.join(CHECKOUT, '.verify');
const RUNS_DIR = path.join(VERIFY_DIR, 'runs');
const LAUNCH = path.join(VERIFY_DIR, 'launch.json');
const FEATURES_DIR = path.join(CHECKOUT, '.claude/skills/verify-intafaced/features');
const JOURNEYS_JSON = path.join(CHECKOUT, 'docs', 'roadmap', 'journeys.json');
const PREFIX = 'verify:';
const RUN = 'pnpm local:stack verify';

const USAGE = `usage: ${RUN} launch [<J-id> ...] [--only a,b] | doctor | drive <J-id> [#n ...] | look <path> [--sign-up] [--selector <css>] | map [<J-id> ...] | evidence | stop`;

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const flag = (name) => {
    const at = rest.indexOf(name);
    if (at === -1) return { value: null };
    const value = rest[at + 1];
    if (!value || value.startsWith('--')) return { error: `${name} needs a value` };
    rest.splice(at, 2);
    return { value };
  };
  const unknown = () => rest.find((a) => a.startsWith('--'));
  if (cmd === 'launch') {
    const only = flag('--only');
    if (only.error) return only;
    if (unknown()) return { error: `unknown option ${unknown()}` };
    return { cmd, ids: rest, only: only.value };
  }
  if (cmd === 'drive') {
    if (unknown()) return { error: `unknown option ${unknown()}` };
    const [id, ...steps] = rest;
    if (!id || !/^J-[a-z0-9-]+-\d+$/.test(id)) return { error: `drive needs a journey id: ${RUN} drive <J-id> [#n ...]` };
    const ns = steps.map((s) => s.replace(/^#/, ''));
    if (ns.some((n) => !/^\d+$/.test(n))) return { error: `steps are written #1 #2 (got ${steps.join(' ')})` };
    return { cmd, id, steps: [...new Set(ns.map(Number))].sort((a, b) => a - b) };
  }
  if (cmd === 'look') {
    const selector = flag('--selector');
    if (selector.error) return selector;
    const signUp = rest.includes('--sign-up');
    const left = rest.filter((a) => a !== '--sign-up');
    if (left.find((a) => a.startsWith('--'))) return { error: `unknown option ${left.find((a) => a.startsWith('--'))}` };
    if (left.length !== 1 || !left[0].startsWith('/')) return { error: `look needs one path that starts with /: ${RUN} look /predict` };
    return { cmd, path: left[0], signUp, selector: selector.value };
  }
  if (cmd === 'map') {
    if (unknown()) return { error: `unknown option ${unknown()}` };
    return { cmd, ids: rest };
  }
  if (['doctor', 'evidence', 'stop'].includes(cmd)) {
    if (rest.length) return { error: `${cmd} takes no arguments` };
    return { cmd };
  }
  return { error: USAGE };
}

export const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b\s*:?\s*(.*)$/s;

export function testTitles(src) {
  const j = /^const J = (['"`])(J-[a-z0-9-]+-\d+)\1;?$/m.exec(src)?.[2] ?? null;
  const out = [];
  const re = /\btest(?:\.(?:only|skip|fixme|fail|slow))?\(\s*(`|'|")((?:\\[\s\S]|(?!\1)[^\\])*)\1/g;
  for (const m of src.matchAll(re)) {
    const title = m[2]
      .replace(/\$\{J\}/g, j ?? '${J}')
      .replace(/\s+/g, ' ')
      .trim();
    out.push({ title, line: src.slice(0, m.index).split('\n').length });
  }
  return out;
}

export function pagePaths(src) {
  const seen = [];
  for (const m of withoutComments(src).matchAll(/\.goto\(\s*(`|'|")(\/[^`'"]*)\1/g)) {
    const p = m[2].replace(/\$\{[^}]*\}/g, '…');
    if (!seen.includes(p)) seen.push(p);
  }
  return seen;
}

function venueSwitch(plain) {
  const m = /\bvenueForThisFile\(\s*test\s*(?:,\s*['"`]([^'"`]+)['"`])?/.exec(plain);
  return m ? (m[1] ?? 'on') : null;
}

export function launchVenue(infos, env) {
  if (env.LOCAL_STACK_USER_VENUE !== undefined) return {};
  const wanted = infos.map((i) => i.venue).filter(Boolean);
  if (!wanted.length) return {};
  return { LOCAL_STACK_USER_VENUE: wanted.includes('two') ? 'two' : 'on', LOCAL_STACK_RESTART_ON_SETTINGS: 'on' };
}

export function journeyIndex(files, read) {
  const index = new Map();
  const entry = (id) => {
    if (!index.has(id)) index.set(id, { files: new Map(), steps: new Map() });
    return index.get(id);
  };
  for (const file of files) {
    const src = read(file);
    const titles = testTitles(src);
    let world;
    try {
      world = declaredWorld(src);
    } catch {
      world = 'unread';
    }
    const plain = withoutComments(src);
    const facts = {
      serial: /test\.describe\.configure\(\{\s*mode:\s*'serial'/.test(src),
      shared: /\bjourneyState\(/.test(plain),
      chain: /\btestChain\b|local-test-chain|\binstallTestWallet\b/.test(plain),
      titles,
      world: world instanceof Set ? [...world] : world,
      fresh: stackFresh(src),
      live: marketLive(src),
      past: READS_PAST.test(plain),
      paths: pagePaths(src),
      states: namedStates(plain, titles),
      actors: actorsUsed(plain),
      venue: venueSwitch(plain),
      others: 0,
    };
    for (const t of titles) {
      const m = STEP_TITLE.exec(t.title);
      if (!m) continue;
      const e = entry(m[1]);
      if (!e.files.has(file)) e.files.set(file, { ...facts });
      const n = Number(m[2]);
      if (!e.steps.has(n)) e.steps.set(n, []);
      e.steps.get(n).push({ file, line: t.line, title: t.title, words: m[3].trim() });
    }
    for (const [, e] of index)
      for (const [f, info] of e.files) if (f === file) info.others = titles.filter((t) => !STEP_TITLE.test(t.title)).length;
  }
  return index;
}

const UI_STATES = [
  ['hover', /\bhover/i, /\.hover\(/],
  ['focus', /\bfocus/i, /\.focus\(|toBeFocused\(|keyboard\.press\(\s*['"`](?:Shift\+)?Tab['"`]/],
  ['disabled', /\bdisabled\b|\bno enabled\b/i, /toBeDisabled\(|aria-disabled/],
  ['loading', /\bloading\b|\bloads\b/i, /aria-busy/],
  ['empty', /\bempty\b/i, null],
  ['error or refusal', /\brefus|\berror\b|\bis told\b/i, /getByRole\(\s*['"`]alert['"`]/],
  ['selected', /\bselected\b|\bmarked\b|\bpressed\b/i, /toBeChecked\(|aria-selected|aria-current|aria-pressed/],
  ['open or expanded', /\bexpand|\b(?:dialog|drawer|menu)\b/i, /aria-expanded|getByRole\(\s*['"`]dialog['"`]/],
];

function namedStates(plain, titles) {
  const lines = plain.split('\n');
  const out = {};
  for (const [name, words, call] of UI_STATES) {
    const t = titles.find((x) => words.test(x.title));
    const c = call ? lines.findIndex((l) => call.test(l)) + 1 : 0;
    const at = [t?.line, c || undefined].filter(Boolean);
    if (at.length) out[name] = Math.min(...at);
  }
  return out;
}

function actorsUsed(plain) {
  return [
    /\btestPerson\(|\bsignUpInBrowser\(/.test(plain) ? 'a TEST person it signs up itself' : null,
    /\botherTrader\(/.test(plain) ? 'a second TEST trader (otherTrader)' : null,
    /\bstaff(?:SignIn|Freeze|Restore)\(/.test(plain) ? 'staff (staffSignIn, staffFreeze)' : null,
    /\bfounder(?:SignIn|Code)\(/.test(plain) ? 'a founder in the admin console (founderSignIn)' : null,
  ].filter(Boolean);
}

function roomRows(src) {
  const rows = [];
  for (const m of src.matchAll(/\{\s*path:\s*'([^']+)'([^{}]*)\}/g)) {
    const screen = /\bscreen:\s*'([^']+)'/.exec(m[2])?.[1] ?? null;
    const alias = /\balias:\s*'([^']+)'/.exec(m[2])?.[1] ?? null;
    rows.push({ path: m[1], screen, alias });
  }
  return rows;
}

function roomFor(rooms, testPath) {
  const segs = testPath.split(/[?#]/)[0].replace(/\/$/, '').split('/');
  const fits = (pattern) => {
    const want = pattern.replace(/\/$/, '').split('/');
    if (!want.at(-1)?.endsWith('*') && want.length !== segs.length) return false;
    return want.every((w, i) => w === '*' || (w.startsWith(':') ? Boolean(segs[i]) : w === segs[i] || segs[i] === '…'));
  };
  const exact = segs.join('/') || '/';
  let room = rooms.find((r) => r.path === exact) ?? rooms.find((r) => fits(r.path));
  for (let hops = 0; room?.alias && hops < 3; hops++) room = rooms.find((r) => r.path === room.alias.split('?')[0]);
  return room ?? null;
}

function importClosure(entry, read) {
  const seen = new Set();
  const todo = [entry];
  while (todo.length) {
    const file = todo.shift();
    if (seen.has(file)) continue;
    const src = read(file);
    if (src === null) continue;
    seen.add(file);
    for (const m of src.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*'(\.[^']+)'/gm)) {
      const base = path.resolve(path.dirname(file), m[1]);
      const hit = [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')].find(
        (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && read(f) !== null,
      );
      if (hit) todo.push(hit);
    }
  }
  return [...seen];
}

function boundKeys(src) {
  const out = [];
  const lines = src.split('\n');
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/\b(?:event|e|ev|evt)\.key\s*===?\s*(['"])((?:\\.|(?!\1).)+)\1/g))
      out.push({ key: m[2] === ' ' ? 'Space' : m[2], line: i + 1 });
  });
  return out;
}

function standIns(doc) {
  const at = doc.indexOf('## Every Customer door is reachable');
  if (at < 0) return [];
  const out = [];
  for (const line of doc.slice(at).split('\n').slice(1)) {
    if (line.startsWith('## ')) break;
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 4 || !cells[1] || /^-+$/.test(cells[1]) || cells[1] === 'Door') continue;
    out.push({ door: cells[1], names: cells[1].toLowerCase().split(/\s*\/\s*/), notConnected: cells[2] });
  }
  return out;
}

function marks(step) {
  return [
    step.parked ? `parked${step.parkedUntil ? ` until ${step.parkedUntil}` : ''}` : null,
    step.later ? `later (${step.later})` : null,
    step.deferred ? `deferred${typeof step.deferred === 'string' ? ` (${step.deferred})` : ''}` : null,
  ].filter(Boolean);
}

const relJourney = (file) => `apps/customer/tests/real-app/${file}`;

function keyList(keys) {
  const by = new Map();
  for (const k of keys) by.set(k.key, [...(by.get(k.key) ?? []), `\`${k.at}\``]);
  return [...by].map(([key, at]) => `${key} (${at.join(', ')})`).join(', ');
}

function roomKeys(app, p) {
  const room = roomFor(app.rooms, p);
  if (!room) return 'No room row in `apps/customer/src/app/rooms/` names it by a fixed path (a computed row), so its keys were not read.';
  if (!room.screen)
    return `Its room (\`${room.path}\`) has no screen under \`apps/customer/src/features/<id>/screen/\` or \`apps/customer/src/screens/\`, so its keys are not mapped.`;
  const keys = app.screenKeys(room.screen);
  return keys.length ? `Keys its screen binds: ${keyList(keys)}.` : 'Its screen binds no key by name.';
}

function stepNeeds(j, tests, found) {
  const needs = new Set();
  for (const t of tests) {
    const i = found.files.get(t.file);
    if (i.chain) needs.add('the TEST chain (an anvil binary)');
    if (i.past) needs.add(`past trades (\`${RUN} launch ${j.id}\`)`);
    if (i.fresh) needs.add('a fresh stack');
    if (i.live) needs.add("the TEST market's own trades");
  }
  return needs.size ? ` It needs ${[...needs].join(', ')}.` : '';
}

export function featureMarkdown(j, found, app = null) {
  const files = found ? [...found.files.keys()] : [];
  const infos = found ? [...found.files.values()] : [];
  const out = [];
  out.push(`# ${j.id}: ${j.title}`, '');
  out.push(
    `A ${j.persona} person's ${j.tier} journey in the ${j.module} part of the app, order ${j.order}${marks(j).length ? `, ${marks(j).join(', ')}` : ''}. ` +
      (files.length
        ? `Its steps are driven by the tests titled \`${j.id} #<n>\` in ${files.map((f) => `\`${relJourney(f)}\``).join(', ')}.`
        : 'No journey test file holds a test titled with its id yet, so nothing drives it.') +
      ' Generated from `docs/roadmap/journeys.json` and those titles by `pnpm local:stack verify map`: change them, never this file.',
    '',
  );
  out.push('## Sub-features', '');
  for (const st of j.steps) {
    const tests = found?.steps.get(st.n) ?? [];
    const m = marks(st);
    const words = tests.length
      ? tests.map((t) => t.words || t.title).join(' / ')
      : 'no test is titled with this step yet: nothing drives it';
    out.push(`- \`#${st.n}\` ${words}${m.length ? ` (${m.join(', ')})` : ''}`);
  }
  for (const [n, tests] of found?.steps ?? [])
    if (!j.steps.some((st) => st.n === n))
      out.push(`- \`#${n}\` ${tests.map((t) => t.words).join(' / ')} (a test names this step; journeys.json does not list it)`);
  const named = new Map();
  for (const [f, i] of found?.files ?? [])
    for (const [state, line] of Object.entries(i.states ?? {})) if (!named.has(state)) named.set(state, `${f}:${line}`);
  const unnamed = UI_STATES.map(([s]) => s).filter((s) => !named.has(s));
  out.push(
    `- States its tests name: ${named.size ? [...named].map(([s, at]) => `${s} (\`${at}\`)`).join(', ') : 'none'}. Not named, so no drive shows them: ${unnamed.length ? unnamed.join(', ') : 'none'}.`,
  );
  out.push('', '## How to get to it (user POV)', '');
  const paths = [...new Set(infos.flatMap((i) => i.paths))];
  if (paths.length)
    for (const p of paths) out.push(`- Open \`${p}\` in the app (the journey's tests open it).${app ? ` ${roomKeys(app, p)}` : ''}`);
  else out.push('- The tests open no page by a fixed path: read the step tests for how a person gets there.');
  if (app?.shellKeys.length) out.push(`- On every page with the app's top bar: ${keyList(app.shellKeys)}.`);
  out.push('', '## Driving it with verify', '', 'Preconditions:', '');
  out.push(`- \`${RUN} doctor\` ends \`worth driving\`.`);
  for (const [f, i] of found?.files ?? [])
    out.push(
      `- \`${f}\` changes in the shared stack: ${i.world === null ? 'unknown (no `// World:` line)' : i.world === 'unread' ? 'what its own `// World:` line says' : i.world.length ? i.world.map((w) => `${w} (${WORLD[w]})`).join('; ') : 'nothing'}. It acts as ${i.actors?.length ? i.actors.join(', ') : 'no one the shared helpers sign up or sign in'}.`,
    );
  out.push('');
  const proven = j.steps.filter((st) => found?.steps.has(st.n));
  for (const st of proven) {
    const tests = found.steps.get(st.n);
    out.push(
      `- **Step #${st.n}.** Run \`${RUN} drive ${j.id} '#${st.n}'\`. It passes when ${tests.map((t) => `\`${relJourney(t.file)}:${t.line}\``).join(' and ')} pass${tests.length === 1 ? 'es' : ''}; the screenshot of each page at its end, the report and summary.md are in the run folder it prints.${stepNeeds(j, tests, found)}`,
    );
  }
  if (proven.length > 1) out.push(`- **Every step.** Run \`${RUN} drive ${j.id}\`.`);
  if (!proven.length) out.push(`- Nothing to drive yet: no test is titled \`${j.id} #<n>\`.`);
  out.push('', '## Gotchas', '');
  const gotchas = [];
  for (const [f, i] of found?.files ?? []) {
    if (i.serial || i.shared)
      gotchas.push(
        `\`${f}\` ${i.serial ? 'runs serially' : 'hands state from test to test (journeyState)'}: a later step acts as the TEST person an earlier one made, so a drive of one step runs that file's tests up to it, and says so.`,
      );
    if (i.chain)
      gotchas.push(
        `\`${f}\` uses the TEST chain: on a stack without one (launch prints \`chain: no anvil binary\`, the doctor's health shows \`svc-indexer absent (no TEST chain)\`) its chain steps fail; report that as the missing precondition.`,
      );
    if (i.past)
      gotchas.push(
        `\`${f}\` reads past trades (charts, candles, the tape): launch with \`${RUN} launch ${j.id}\` so the TEST chart history is written, or its steps fail on an empty chart.`,
      );
    if (i.fresh)
      gotchas.push(
        `\`${f}\` needs a fresh stack (\`// Stack: fresh\`): drive it before anything else uses the stack, or relaunch on a new state folder.`,
      );
    if (i.live) gotchas.push(`\`${f}\` waits for the TEST market's own trades (\`// Market: live\`).`);
    if (i.others)
      gotchas.push(
        `\`${f}\` has ${i.others} test(s) that prove no step (a start, an end, or a part of a step); ${i.serial || i.shared ? 'a drive runs those before its step too' : 'a step drive leaves them out'}.`,
      );
  }
  const unproven = j.steps.filter((st) => !found?.steps.has(st.n) && !marks(st).length).map((st) => `#${st.n}`);
  if (unproven.length) gotchas.push(`Steps ${unproven.join(', ')} have no test titled with them: a drive cannot prove them.`);
  const marked = j.steps.filter((st) => marks(st).length).map((st) => `#${st.n} ${marks(st).join(', ')}`);
  if (marked.length)
    gotchas.push(`Marked in journeys.json: ${marked.join('; ')}. Such a step is not built for launch; never weaken it to pass.`);
  for (const d of app?.doors ?? [])
    if (paths.some((p) => d.names.includes(p.split('/')[1]?.toLowerCase())))
      gotchas.push(
        `TEST stand-in: on this stack the ${d.door} door's outside part (${d.notConnected}) is not connected, so a step meets the stand-in or a refusal by name, never the real provider (docs/LOCAL-TEST-STACK.md, "Every Customer door is reachable").`,
      );
  gotchas.push(
    'A seed that lacks what a step needs makes the step fail: report the failure and its reason; never weaken the test to pass.',
  );
  for (const g of gotchas) out.push(`- ${g}`);
  return `${out.join('\n')}\n`;
}

export function indexMarkdown(journeys, index) {
  const out = [
    '# Feature index (generated)',
    '',
    `Generated by \`${RUN} map\` from \`docs/roadmap/journeys.json\` and the journey tests' titles. Read [README.md](./README.md) first; open a journey's own file for its recipe.`,
    '',
  ];
  const byModule = new Map();
  for (const j of journeys) {
    if (!byModule.has(j.module)) byModule.set(j.module, []);
    byModule.get(j.module).push(j);
  }
  for (const [module, list] of [...byModule].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(`## ${module}`, '');
    for (const j of list) {
      const proven = j.steps.filter((st) => index.get(j.id)?.steps.has(st.n)).length;
      out.push(
        `- [${j.id}](./${j.id}.md) ${j.title} (${proven} of ${j.steps.length} steps drivable${marks(j).length ? `; ${marks(j).join(', ')}` : ''})`,
      );
    }
    out.push('');
  }
  return `${out.join('\n')}`;
}

export function titlePattern(title) {
  return title
    .split(/\$\{[^}]*\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
}

export function planDrive(id, steps, found) {
  if (!found || found.steps.size === 0) return { error: `no test is titled ${id} #<n> in apps/customer/tests/real-app` };
  const want = steps.length ? steps : [...found.steps.keys()].sort((a, b) => a - b);
  const missing = want.filter((n) => !found.steps.has(n));
  if (missing.length)
    return {
      error: `${id} has no test titled ${missing.map((n) => `#${n}`).join(', ')} (it has ${[...found.steps.keys()]
        .sort((a, b) => a - b)
        .map((n) => `#${n}`)
        .join(' ')})`,
    };
  const tests = want.flatMap((n) => found.steps.get(n));
  const files = [...new Set(tests.map((t) => t.file))].sort();
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = [];
  const chained = [];
  const plain = [];
  for (const f of files) {
    const info = found.files.get(f);
    if (info?.serial || info?.shared) {
      const last = Math.max(...tests.filter((t) => t.file === f).map((t) => t.line));
      const upTo = info.titles.filter((t) => t.line <= last);
      chained.push({ file: f, tests: upTo.length });
      parts.push(...upTo.map((t) => titlePattern(t.title)));
    } else plain.push(f);
  }
  if (plain.length) parts.unshift(`${esc} #(?:${want.join('|')})\\b`);
  const grep = parts.length === 1 ? parts[0] : parts.map((p) => `(?:${p})`).join('|');
  return { files, grep, steps: want, chained, past: files.filter((f) => found.files.get(f)?.past) };
}

const ESC = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

const shotNumber = (p) => Number(/-(\d+)\.png$/.exec(p)?.[1] ?? 0);

export function reportTests(report) {
  const out = [];
  const walk = (suite, file) => {
    for (const s of suite.suites ?? []) walk(s, s.file ?? file);
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests ?? []) {
        const last = t.results?.at(-1);
        const error = String(last?.error?.message ?? last?.errors?.[0]?.message ?? '')
          .replace(ESC, '')
          .split('\n')
          .map((l) => l.trim())
          .find(Boolean);
        out.push({
          file: spec.file ?? file,
          line: spec.line ?? null,
          title: spec.title,
          status: t.status === 'expected' ? 'passed' : t.status === 'skipped' ? 'skipped' : 'failed',
          error: t.status === 'expected' ? null : (error ?? t.status ?? 'failed'),
          shots: (last?.attachments ?? [])
            .filter((a) => a.contentType === 'image/png' && a.path)
            .map((a) => a.path)
            .sort((a, b) => shotNumber(a) - shotNumber(b)),
          trace: (last?.attachments ?? []).find((a) => a.name === 'trace')?.path ?? null,
        });
      }
  };
  for (const s of report?.suites ?? []) walk(s, s.file);
  for (const e of report?.errors ?? [])
    out.push({
      file: null,
      line: null,
      title: 'run error',
      status: 'failed',
      error: String(e.message ?? e).split('\n')[0],
      shots: [],
      trace: null,
    });
  return out;
}

const WORD = { passed: 'PASS', failed: 'FAIL', skipped: 'SKIP' };

export function shellWord(w) {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(w) ? w : `'${String(w).replace(/'/g, `'\\''`)}'`;
}

/** External: Playwright empties its --output folder before a run. */
export function againCommand(checkout, env, argv, dir) {
  const word = (v) => {
    const rest = String(v).startsWith(dir) ? String(v).slice(dir.length) : null;
    return rest === null ? shellWord(v) : `"$OUT"${rest ? shellWord(rest) : ''}`;
  };
  const vars = Object.entries(env).map(([k, v]) => `${k}=${word(v)}`);
  return `cd ${shellWord(checkout)} && OUT="$(mktemp -d)" && ${[...vars, ...argv.map(word)].join(' ')}`;
}

export function summaryMarkdown(run) {
  const lines = [
    `# ${run.label}: ${run.verdict}`,
    '',
    `- What: ${run.what}`,
    `- Command (runs it again, writing to a new temporary folder, $OUT, never this one): \`${run.command}\``,
    `- Code: ${run.head}, ${run.dirty ? `with uncommitted edits (${run.dirty} path(s) in git status)` : 'clean (git status empty)'}, ${run.branch === 'HEAD' ? 'detached HEAD' : `branch ${run.branch}`}`,
    `- Stack: slot ${run.slot}, ${run.customer}`,
    `- Started ${run.startedAt}, ended ${run.endedAt}, exit ${run.exit}`,
    '',
    '## Tests',
    '',
  ];
  for (const t of run.tests) {
    const at = t.file ? ` (\`${t.file}${t.line ? `:${t.line}` : ''}\`)` : '';
    lines.push(`- ${WORD[t.status]} ${t.title}${at}${t.error ? `: ${t.error}` : ''}`);
    if (t.shots.length > 1)
      lines.push(
        `  - ${t.shots.length} screenshots, one per browser page the test used: first the pages still open when it ended, in the order they were opened, then each page whose browser the test closed earlier. Look at each before you say which shows the step.`,
      );
    for (const s of t.shots) lines.push(`  - screenshot: ${path.relative(run.dir, s)}`);
    if (t.trace) lines.push(`  - trace: ${path.relative(run.dir, t.trace)}`);
  }
  lines.push('', '## What the harness said', '');
  if (run.notes?.length)
    lines.push(
      "Lines the journeys harness printed while it put the shared test world back (world-restore.mjs). One naming another file is that file's run, earlier in this slot; the whole output is output.log.",
      '',
      ...run.notes.map((n) => `- ${n}`),
    );
  else
    lines.push(
      'No WORLD RESTORE line in output.log: the journeys harness prints one only for what it could not put back (world-restore.mjs), so nothing was left out of place.',
    );
  if (run.files?.length) lines.push('', '## Files kept', '', ...run.files.map((f) => `- ${f}`));
  lines.push('', 'A local pass never counts as proof: a step counts when it passes in the Real-app journeys run on main.');
  return `${lines.join('\n')}\n`;
}

export function doctorChecks({ claim, status, plan, launch, stack }) {
  const checks = [];
  const add = (ok, name, detail, fix = null) => checks.push({ ok, name, detail, fix });
  if (!claim?.live) {
    add(false, 'stack', 'this checkout has no running stack of its own', `${RUN} launch`);
    return checks;
  }
  const ports = slotPorts(claim.slot).stack;
  add(true, 'stack', `slot ${claim.slot}, this checkout's, Customer at http://127.0.0.1:${ports.customer}`);
  const rows = parseHealth(status.text);
  const bad = rows.filter((r) => !/^(ok|absent|off)\b/.test(r.health) && r.name !== 'market-maker');
  add(
    rows.length > 0 && bad.length === 0,
    'health',
    rows.length === 0
      ? 'the health table did not print'
      : bad.length
        ? bad.map((r) => `${r.name} ${r.health}`).join(', ')
        : `${rows.length} rows ok`,
    `${RUN} launch`,
  );
  const market = rows.find((r) => r.name === 'market-maker');
  if (market) add(!/^(down|stale)\b/i.test(market.health), 'market', `TEST market maker: ${market.health}`, `${RUN} launch`);
  const answering = rows.filter((r) => /^ok\b/.test(r.health) && r.name.startsWith('svc-')).map((r) => r.name.slice(4));
  const notOurs = plan ? answering.filter((n) => plan.services.find((s) => s.name === n)?.running === false) : [];
  add(
    Boolean(plan) && notOurs.length === 0,
    'owned',
    !plan
      ? 'plan --json did not answer'
      : notOurs.length
        ? `answering but not started by this stack: ${notOurs.join(', ')}`
        : "every answering service is this stack's own process",
    'stop whatever holds those ports; never drive an instance this run did not start',
  );
  const stale = plan ? plan.services.filter((s) => s.running && s.onCurrentBuild === false).map((s) => s.name) : [];
  const build = plan?.build ?? null;
  add(
    Boolean(build) && build.backend === 'none' && !build.customer && stale.length === 0,
    'build',
    !build
      ? 'plan --json says nothing of the build'
      : build.backend !== 'none' || build.customer
        ? `the source changed since the last build (a start would build: ${[build.backend !== 'none' ? `backend ${build.backend}` : null, build.customer ? 'customer' : null].filter(Boolean).join(', ')})`
        : stale.length
          ? `running on an older build: ${stale.join(', ')}`
          : `running the build of ${build.head?.slice(0, 10) ?? 'this checkout'}${build.edits ? " with this checkout's uncommitted edits" : ''}`,
    `${RUN} launch`,
  );
  const same = Boolean(stack) && launch?.stack === stack;
  add(
    same && Boolean(launch?.readiedAt),
    'readied',
    same && launch?.readiedAt
      ? `readied ${launch.readiedAt}${launch.history ? ', TEST chart history step run (a market that already had trades keeps its own)' : ''}`
      : 'this stack was not readied by verify launch (gates, market, TEST content)',
    `${RUN} launch`,
  );
  return checks;
}

export function parseHealth(text) {
  const rows = [];
  let inTable = false;
  for (const l of String(text ?? '').split('\n')) {
    if (/^\s{2}SERVICE\s+PORT\s+PID\s+HEALTH\s*$/.test(l)) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    const m = /^\s{2}(\S+(?: \(TEST\))?)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(l);
    if (!m) break;
    rows.push({ name: m[1].replace(/ \(TEST\)$/, ''), pid: /^\d+$/.test(m[3]) ? Number(m[3]) : null, health: m[4].trim() });
  }
  return rows;
}

const ourClaim = () => slotClaims().find((c) => c.claim?.repo === CHECKOUT) ?? null;

export function stackId(postmaster) {
  const [pid, , started] = String(postmaster ?? '').split('\n');
  return /^\d+$/.test(pid ?? '') && /^\d+$/.test(started ?? '') ? `${pid}@${started}` : null;
}

function currentStackId(claim) {
  if (!claim?.live || !claim.claim?.state) return null;
  try {
    return stackId(fs.readFileSync(path.join(claim.claim.state, 'data', 'postgres', 'postmaster.pid'), 'utf8'));
  } catch {
    return null;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

const git = (...args) => spawnSync('git', args, { cwd: CHECKOUT, encoding: 'utf8' }).stdout?.trim() ?? '';

function journeyFilesOnDisk() {
  return fs
    .readdirSync(JOURNEY_DIR)
    .filter((f) => /^J-[A-Za-z0-9._-]+\.pw\.mjs$/.test(f))
    .sort();
}

function loadIndex() {
  return journeyIndex(journeyFilesOnDisk(), (f) => fs.readFileSync(path.join(JOURNEY_DIR, f), 'utf8'));
}

function newRunDir(label) {
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
  const dir = path.join(RUNS_DIR, `${stamp}-${label.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-|-$/g, '')}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, RUN_PID), `${process.pid}\n`);
  return dir;
}

const RUN_PID = 'pid';
export const KEEP_DAYS = 14;

function oldRuns(dir, { now, days = KEEP_DAYS, list, stat, pidOf, alive }) {
  const cutoff = now - days * 24 * 3600 * 1000;
  return list(dir).filter((name) => {
    const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-/.exec(name);
    if (!m) return false;
    const started = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    const st = stat(path.join(dir, name));
    if (!st?.isDirectory || started >= cutoff || st.mtimeMs >= cutoff) return false;
    const pid = pidOf(path.join(dir, name));
    return !(pid && alive(pid));
  });
}

export function pruneRuns(dir = RUNS_DIR, now = Date.now()) {
  if (!fs.existsSync(dir)) return 0;
  const gone = oldRuns(dir, {
    now,
    list: (d) => fs.readdirSync(d),
    stat: (p) => {
      const st = fs.lstatSync(p);
      return { mtimeMs: st.mtimeMs, isDirectory: st.isDirectory() };
    },
    pidOf: (d) => {
      const n = Number.parseInt(fs.existsSync(path.join(d, RUN_PID)) ? fs.readFileSync(path.join(d, RUN_PID), 'utf8') : '', 10);
      return Number.isInteger(n) && n > 0 ? n : null;
    },
    alive: (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (e) {
        return e.code === 'EPERM';
      }
    },
  });
  for (const name of gone) fs.rmSync(path.join(dir, name), { recursive: true });
  return gone.length;
}

export function installedAnvil({ env, home, exists, list }) {
  if (env.LOCAL_STACK_ANVIL_BIN) return null;
  if ((env.PATH ?? '').split(path.delimiter).some((d) => d && exists(path.join(d, 'anvil')))) return null;
  const versions = list(path.join(home, '.intafaced'))
    .filter((d) => /^foundry-\d/.test(d))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((d) => path.join(home, '.intafaced', d, 'anvil'));
  return [path.join(home, '.foundry', 'bin', 'anvil'), ...versions].find(exists) ?? null;
}

const listDir = (d) => {
  try {
    return fs.readdirSync(d);
  } catch {
    return [];
  }
};

export function lsofPorts(text) {
  return [...new Set([...String(text ?? '').matchAll(/^n.*:(\d+)$/gm)].map((m) => Number(m[1])))];
}

function stackPorts(slot, statusText) {
  const pids = parseHealth(statusText)
    .filter((r) => r.pid && r.health.startsWith('ok'))
    .map((r) => r.pid);
  const held = pids.length
    ? lsofPorts(spawnSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(','), '-F', 'n'], { encoding: 'utf8' }).stdout)
    : [];
  return [...new Set([...Object.values(slotPorts(slot)).flatMap((group) => Object.values(group)), ...held])].sort((a, b) => a - b);
}

async function portsAnswering(ports) {
  const answers = (port) =>
    new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port });
      const done = (v) => {
        s.destroy();
        resolve(v);
      };
      s.setTimeout(500, () => done(false));
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
    });
  const open = [];
  for (const p of ports) if (await answers(p)) open.push(p);
  return open;
}

async function doctor(io, { quiet = false } = {}) {
  const claim = ourClaim();
  let status = { code: 1, text: '' };
  let plan = null;
  if (claim?.live) {
    status = await io.run(['node', STACK, 'status'], { capture: true, echo: false });
    const p = await io.run(['node', STACK, 'plan', '--json'], { capture: true, echo: false });
    try {
      plan = JSON.parse(p.text);
    } catch {
      plan = null;
    }
  }
  const checks = doctorChecks({ claim, status, plan, launch: readJson(LAUNCH), stack: currentStackId(claim) });
  const ok = checks.every((c) => c.ok);
  const others = slotClaims()
    .filter((c) => c.live && c.claim?.repo !== CHECKOUT)
    .map((c) => `slot ${c.slot} (${c.claim.repo})`);
  const othersLine = `other slots up: ${others.length ? others.join(', ') : 'none'}`;
  if (!quiet || !ok) {
    for (const c of checks) io.say(`${PREFIX} doctor ${c.ok ? 'ok ' : 'NOT'} ${c.name}: ${c.detail}`);
    io.say(`${PREFIX} doctor ${othersLine}`);
    const first = checks.find((c) => !c.ok);
    io.say(ok ? `${PREFIX} doctor: worth driving` : `${PREFIX} doctor: not worth driving (${first.name}). Fix: ${first.fix}`);
  } else io.say(`${PREFIX} doctor: worth driving (${checks.map((c) => c.name).join(', ')} ok; ${othersLine}; ${RUN} doctor prints each)`);
  return { ok, checks, claim };
}

async function launch(opts, io) {
  const t0 = Date.now();
  const before = ourClaim();
  const hadStack = Boolean(before?.live);
  const prev = readJson(LAUNCH);
  let files = null;
  if (opts.ids.length) {
    const index = loadIndex();
    const missing = opts.ids.filter((id) => !index.has(id));
    if (missing.length) {
      io.say(`${PREFIX} launch: no test is titled ${missing.join(', ')} #<n>`);
      return 2;
    }
    files = [...new Set(opts.ids.flatMap((id) => [...index.get(id).files.keys()]))];
    const venue = launchVenue(
      opts.ids.flatMap((id) => [...index.get(id).files.values()]),
      process.env,
    );
    if (venue.LOCAL_STACK_USER_VENUE) {
      io.say(
        `${PREFIX} launch: these journeys' tests switch the LOCAL TEST venue on, so the stack starts with LOCAL_STACK_USER_VENUE=${venue.LOCAL_STACK_USER_VENUE}`,
      );
      Object.assign(process.env, venue);
    }
  }
  io.say(
    `${PREFIX} launch: ${hadStack ? `this checkout's stack is up on slot ${before.slot}; starting what is not running and rebuilding what changed` : 'starting a stack for this checkout'}`,
  );
  const anvil = installedAnvil({ env: process.env, home: os.homedir(), exists: fs.existsSync, list: listDir });
  if (anvil) {
    io.say(`${PREFIX} launch: anvil is not on PATH; the TEST chain uses the installed ${anvil}`);
    process.env.LOCAL_STACK_ANVIL_BIN = anvil;
  }
  const start = await io.run(['node', STACK, 'start', ...(opts.only ? ['--only', opts.only] : [])], { capture: true });
  const why = refusal(start.text);
  const ready = start.code === 0 || (opts.only && start.code === 1 && !why && onlyReady(start.text, opts.only).ready);
  if (!ready) {
    if (why) {
      io.say(
        `${PREFIX} launch: the start refused (${why}). Prove the change on CI's stack instead: gh workflow run real-app-journeys.yml --ref <branch> -f journeys="<J-x>.pw.mjs"`,
      );
      return 3;
    }
    io.say(`${PREFIX} launch: the stack did not come up healthy; see the table above. Then: ${RUN} doctor`);
    return 1;
  }
  const claim = ourClaim();
  const stack = currentStackId(claim);
  const same = Boolean(stack) && prev?.stack === stack;
  const startedByUs = same ? Boolean(prev.startedByUs) : !hadStack;
  const record = {
    checkout: CHECKOUT,
    slot: claim?.slot,
    stack,
    startedByUs,
    readiedAt: same ? prev.readiedAt : null,
    history: same ? Boolean(prev.history) : false,
  };
  writeJson(LAUNCH, record);
  const needHistory = files !== null && !record.history;
  if (!record.readiedAt || needHistory) {
    io.say(
      `${PREFIX} launch: readying it as a journeys shard is readied (gates, TEST market, TEST content${files ? ', chart history when these journeys read it' : ''})`,
    );
    try {
      const r = await readyStack(io, files);
      record.readiedAt = new Date().toISOString();
      record.history = record.history || r.history;
      writeJson(LAUNCH, record);
    } catch (e) {
      io.say(`${PREFIX} launch: the stack could not be readied: ${e.message}. Clean up: ${RUN} stop`);
      return 1;
    }
  } else {
    io.say(`${PREFIX} launch: already readied ${record.readiedAt}`);
    if (!opts.only) {
      for (const [step, what] of [
        ['options', 'the TEST paper options were not listed again'],
        ['assets', 'the asset registry was not published again'],
        ['deposit-terms', 'the deposit networks and terms were not published again'],
      ]) {
        const r = await io.run(['node', path.join(HERE, 'local-test-gates.mjs'), step], { capture: false });
        if (r.code !== 0) io.say(`${PREFIX} launch: ${what} (exited ${r.code})`);
      }
    }
  }
  const d = await doctor(io, { quiet: true });
  const secs = Math.round((Date.now() - t0) / 1000);
  if (!d.ok) return 1;
  const customer = `http://127.0.0.1:${slotPorts(claim.slot).stack.customer}`;
  io.say(
    `${PREFIX} launch: ready in ${secs}s: ${customer} (slot ${claim.slot}; ${startedByUs ? `${RUN} stop stops it` : 'not started by verify launch, so verify stop leaves it running'})`,
  );
  return 0;
}

async function drive(opts, io) {
  const index = loadIndex();
  const plan = planDrive(opts.id, opts.steps, index.get(opts.id));
  if (plan.error) {
    io.say(`${PREFIX} drive: ${plan.error}`);
    return 2;
  }
  const d = await doctor(io, { quiet: true });
  if (!d.ok) return 1;
  const launchRec = readJson(LAUNCH);
  if (plan.past.length && !launchRec?.history) {
    io.say(
      `${PREFIX} drive: ${plan.past.join(', ')} read past trades and this stack has not run the TEST chart history step. Fix: ${RUN} launch ${opts.id}`,
    );
    return 1;
  }
  for (const c of plan.chained)
    io.say(`${PREFIX} drive: ${c.file} hands its TEST person from test to test, so its first ${c.tests} test(s), up to the step, run`);
  const label = `${opts.id}${opts.steps.length ? `-${opts.steps.map((n) => `s${n}`).join('-')}` : ''}`;
  const dir = newRunDir(label);
  const report = path.join(dir, 'report.json');
  const argv = [
    'pnpm',
    'exec',
    'playwright',
    'test',
    '--config',
    CONFIG,
    '--output',
    path.join(dir, 'results'),
    ...(plan.grep ? ['--grep', plan.grep] : []),
  ];
  const command = againCommand(CHECKOUT, { JOURNEY_FILES: plan.files.join(' '), JOURNEY_REPORT: report }, argv, dir);
  const startedAt = new Date().toISOString();
  io.say(`${PREFIX} drive: ${opts.id} ${plan.steps.map((n) => `#${n}`).join(' ')} in ${plan.files.join(', ')}`);
  const pw = await io.run(argv, { capture: true, env: { JOURNEY_FILES: plan.files.join(' '), JOURNEY_REPORT: report } });
  return finishRun(io, {
    dir,
    output: pw.text,
    label,
    what: `journey ${opts.id}, steps ${plan.steps.map((n) => `#${n}`).join(' ')}${plan.chained.length ? `, with the tests before them in ${plan.chained.map((c) => c.file).join(', ')}` : ''}`,
    command,
    startedAt,
    exit: pw.code,
    report,
    claim: d.claim,
  });
}

async function look(opts, io) {
  const d = await doctor(io, { quiet: true });
  if (!d.ok) return 1;
  const label = `look${opts.path.replace(/[/?#=&]+/g, '-')}`;
  const dir = newRunDir(label);
  const report = path.join(dir, 'report.json');
  const argv = ['pnpm', 'exec', 'playwright', 'test', '--config', LOOK_CONFIG, '--output', path.join(dir, 'results')];
  const env = {
    VERIFY_LOOK_PATH: opts.path,
    VERIFY_LOOK_OUT: dir,
    ...(opts.signUp ? { VERIFY_LOOK_SIGN_UP: '1' } : {}),
    ...(opts.selector ? { VERIFY_LOOK_SELECTOR: opts.selector } : {}),
    JOURNEY_REPORT: report,
  };
  const command = againCommand(CHECKOUT, env, argv, dir);
  const startedAt = new Date().toISOString();
  io.say(
    `${PREFIX} look: ${opts.path}${opts.signUp ? ' as a new TEST person' : ' signed out'}${opts.selector ? `, element ${opts.selector}` : ''}`,
  );
  const pw = await io.run(argv, { capture: true, env });
  return finishRun(io, {
    dir,
    output: pw.text,
    label,
    what: `page ${opts.path}`,
    command,
    startedAt,
    exit: pw.code,
    report,
    claim: d.claim,
  });
}

export function harnessNotes(output) {
  return String(output ?? '')
    .split('\n')
    .map((l) => l.replace(ESC, '').trim())
    .filter((l) => /^WORLD RESTORE\b/.test(l));
}

function finishRun(io, { dir, output, label, what, command, startedAt, exit, report, claim }) {
  fs.writeFileSync(path.join(dir, 'output.log'), String(output ?? ''));
  const tests = reportTests(readJson(report));
  const passed = exit === 0 && tests.length > 0 && tests.every((t) => t.status !== 'failed');
  const listFiles = (d) =>
    fs.existsSync(d)
      ? fs
          .readdirSync(d, { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)))
      : [];
  const run = {
    dir,
    label,
    what,
    command,
    verdict: passed ? 'PASS' : 'FAIL',
    head: git('rev-parse', 'HEAD'),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    dirty: git('status', '--porcelain').split('\n').filter(Boolean).length,
    slot: claim?.slot,
    customer: claim ? `http://127.0.0.1:${slotPorts(claim.slot).stack.customer}` : '?',
    startedAt,
    endedAt: new Date().toISOString(),
    exit,
    tests,
    notes: harnessNotes(output),
  };
  run.files = listFiles(dir)
    .filter((f) => f !== 'summary.md' && f !== 'summary.json' && f !== RUN_PID)
    .sort();
  writeJson(path.join(dir, 'summary.json'), run);
  fs.writeFileSync(path.join(dir, 'summary.md'), summaryMarkdown(run));
  for (const t of tests) io.say(`${PREFIX} ${WORD[t.status]} ${t.title}${t.error ? `: ${t.error}` : ''}`);
  if (!tests.length) io.say(`${PREFIX} FAIL: Playwright exited ${exit} and reported no test`);
  io.say(`${PREFIX} ${run.verdict}. Evidence: ${path.relative(CHECKOUT, dir)}/summary.md (kept after ${RUN} stop)`);
  return passed ? 0 : 1;
}

function evidence(io) {
  const runs = fs.existsSync(RUNS_DIR) ? fs.readdirSync(RUNS_DIR).sort().reverse() : [];
  if (!runs.length) io.say(`${PREFIX} evidence: none yet in ${path.relative(CHECKOUT, RUNS_DIR)}`);
  for (const r of runs) {
    const s = readJson(path.join(RUNS_DIR, r, 'summary.json'));
    io.say(
      `${PREFIX} ${path.relative(CHECKOUT, path.join(RUNS_DIR, r))}/summary.md  ${s ? `${s.verdict} ${s.what}` : 'no summary (the run did not finish)'}`,
    );
  }
  return 0;
}

export function stopDecision({ claim, launch, stack }) {
  if (!claim?.live) return 'none';
  return launch?.startedByUs && launch.stack && launch.stack === stack ? 'stop' : 'not-ours';
}

async function stop(io) {
  const claim = ourClaim();
  const rec = readJson(LAUNCH);
  const decision = stopDecision({ claim, launch: rec, stack: currentStackId(claim) });
  const kept = () => {
    const removed = pruneRuns();
    const n = fs.existsSync(RUNS_DIR) ? fs.readdirSync(RUNS_DIR).length : 0;
    io.say(
      `${PREFIX} stop: evidence kept: ${n} run(s) in ${path.relative(CHECKOUT, RUNS_DIR)} (${RUN} evidence lists them); ${removed} run(s) older than ${KEEP_DAYS} days removed`,
    );
  };
  if (decision === 'none') {
    io.say(`${PREFIX} stop: this checkout has no running stack`);
    kept();
    return 0;
  }
  if (decision === 'not-ours') {
    io.say(
      `${PREFIX} stop: this checkout's stack on slot ${claim.slot} was not started by verify launch, so it is left running (pnpm local:stack:stop stops it, if it is yours to stop)`,
    );
    kept();
    return 1;
  }
  const ports = stackPorts(claim.slot, (await io.run(['node', STACK, 'status'], { capture: true, echo: false })).text);
  const market = await io.run(['node', path.join(HERE, 'local-test-market.mjs'), 'stop'], { capture: false });
  const r = await io.run(['node', STACK, 'stop'], { capture: false });
  if (market.code !== 0) io.say(`${PREFIX} stop: the TEST market maker's own stop exited ${market.code}; its line above says why`);
  writeJson(LAUNCH, { ...rec, stoppedAt: new Date().toISOString() });
  let left = await portsAnswering(ports);
  for (let i = 0; i < 10 && left.length; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    left = await portsAnswering(ports);
  }
  io.say(
    left.length
      ? `${PREFIX} stop: still answering on port(s) ${left.join(', ')} of this stack; lsof -nP -iTCP:<port> -sTCP:LISTEN names the process`
      : `${PREFIX} stop: nothing answers on any of the stack's ${ports.length} ports (slot ${claim.slot}'s own, and each one its processes listened on): ${ports.join(', ')}`,
  );
  kept();
  return r.code === 0 && market.code === 0 && !left.length ? 0 : 1;
}

const CUSTOMER_SRC = path.join(CHECKOUT, 'apps', 'customer', 'src');

const screenIndex = (src, id) => {
  const moved = path.join(src, 'features', id, 'screen', 'index.tsx');
  return fs.existsSync(moved) ? moved : path.join(src, 'screens', id, 'index.tsx');
};

export function appFacts(src = CUSTOMER_SRC, doc = path.join(CHECKOUT, 'docs', 'LOCAL-TEST-STACK.md')) {
  const cache = new Map();
  const read = (f) => {
    if (!cache.has(f)) cache.set(f, fs.existsSync(f) && fs.statSync(f).isFile() ? fs.readFileSync(f, 'utf8') : null);
    return cache.get(f);
  };
  const keysFrom = (entry) =>
    importClosure(entry, read).flatMap((f) => boundKeys(read(f)).map((k) => ({ key: k.key, at: `${path.relative(src, f)}:${k.line}` })));
  const roomsDir = path.join(src, 'app', 'rooms');
  const rooms = fs
    .readdirSync(roomsDir)
    .filter((f) => /^[a-z]+\.ts$/.test(f) && f !== 'room.ts')
    .flatMap((f) => roomRows(read(path.join(roomsDir, f))));
  const shellKeys = keysFrom(path.join(src, 'app', 'Shell.tsx'));
  const shellAt = new Set(shellKeys.map((k) => k.at));
  const screens = new Map();
  return {
    rooms,
    shellKeys,
    screenKeys: (id) => {
      if (!screens.has(id))
        screens.set(
          id,
          keysFrom(screenIndex(src, id)).filter((k) => !shellAt.has(k.at)),
        );
      return screens.get(id);
    },
    doors: fs.existsSync(doc) ? standIns(fs.readFileSync(doc, 'utf8')) : [],
  };
}

function map(opts, io) {
  const journeys = JSON.parse(fs.readFileSync(JOURNEYS_JSON, 'utf8'));
  const index = loadIndex();
  const app = appFacts();
  const unknown = opts.ids.filter((id) => !journeys.some((j) => j.id === id));
  if (unknown.length) {
    io.say(`${PREFIX} map: not in docs/roadmap/journeys.json: ${unknown.join(', ')}`);
    return 2;
  }
  fs.mkdirSync(FEATURES_DIR, { recursive: true });
  for (const f of fs.readdirSync(FEATURES_DIR)) if (f !== 'README.md' && f.endsWith('.md')) fs.rmSync(path.join(FEATURES_DIR, f));
  for (const j of journeys) fs.writeFileSync(path.join(FEATURES_DIR, `${j.id}.md`), featureMarkdown(j, index.get(j.id), app));
  fs.writeFileSync(path.join(FEATURES_DIR, 'index.md'), indexMarkdown(journeys, index));
  const rel = path.relative(CHECKOUT, FEATURES_DIR);
  io.say(`${PREFIX} map: ${journeys.length} feature files and index.md written in ${rel}`);
  for (const id of opts.ids) io.say(`${PREFIX} map: ${rel}/${id}.md`);
  return 0;
}

export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.error) {
    process.stdout.write(`${PREFIX} ${opts.error}\n`);
    process.exit(2);
  }
  const base = realIo();
  const io = {
    ...base,
    run: async (args, o) => {
      if (o.echo !== false) return base.run(args, o);
      const r = spawnSync(args[0], args.slice(1), { cwd: CHECKOUT, encoding: 'utf8', env: { ...process.env, ...o.env } });
      return { code: r.status ?? 1, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
    },
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(sig, async () => {
      io.say(`${PREFIX} interrupted; nothing is stopped: ${RUN} stop`);
      await base.killChild();
      process.exit(130);
    });
  const run = {
    launch: () => launch(opts, io),
    doctor: async () => ((await doctor(io)).ok ? 0 : 1),
    drive: () => drive(opts, io),
    look: () => look(opts, io),
    map: () => map(opts, io),
    evidence: () => evidence(io),
    stop: () => stop(io),
  }[opts.cmd];
  process.exit(await run());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${PREFIX} run it as \`${RUN} <command>\`, a word of the stack's own start\n`);
  process.exit(2);
}
