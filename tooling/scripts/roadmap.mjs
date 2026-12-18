#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SLICES = join(ROOT, 'docs', 'roadmap', 'slices.json');
const JOURNEY_INDEX = join(ROOT, 'docs', 'roadmap', 'journeys.json');

const SLICE_ID =
  /(?<![A-Za-z0-9])(?=([A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*?-\d+[a-z]?)(?![A-Za-z0-9]))(?=([A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d+[a-z]?)(?![A-Za-z0-9]))/g;
export function sliceIdCandidates(text, { longest = false } = {}) {
  const found = [...String(text).matchAll(SLICE_ID)].map((m) => ({ at: m.index, short: m[1], long: m[2] }));
  if (!longest) return [...new Set(found.flatMap((f) => [f.short, f.long]))];
  const out = [];
  let end = -1;
  for (const f of found) {
    if (f.at < end) continue;
    out.push(f.long);
    end = f.at + f.long.length;
  }
  return [...new Set(out)];
}
const JOURNEY_HEADING = /^##\s+(J-[a-z0-9-]+-\d+):\s+(.*)$/;
const JOURNEY_FIELD = /^-\s+(Persona|Tier|Order|Deferred|Parked|Later):\s*(.*)$/;
const STEP_ROW = /^\|\s*(\d+)\s*\|/;

const isListed = (id, slices) => slices.some((s) => id === s || id.startsWith(`${s}-`));

export function parseJourneys(text, module, known = null, missing = []) {
  const journeys = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const h = JOURNEY_HEADING.exec(line);
    if (h) {
      cur = { id: h[1], title: h[2].trim(), module, persona: '', tier: '', order: 0, steps: [] };
      journeys.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('## ')) {
      cur = null;
      continue;
    }
    const f = JOURNEY_FIELD.exec(line);
    if (f) {
      if (f[1] === 'Order') cur.order = Number.parseInt(f[2], 10) || 0;
      else if (f[1] === 'Deferred') {
        if (!/^until\b/i.test(f[2].trim()))
          throw new Error(`roadmap: ${cur.id} has "Deferred: ${f[2].trim()}"; write "Deferred: until <when>"`);
        cur.deferred = true;
      } else if (f[1] === 'Parked') {
        const until = /^until\s+(.+)$/i.exec(f[2].trim());
        if (!until) throw new Error(`roadmap: ${cur.id} has "Parked: ${f[2].trim()}"; write "Parked: until <when>"`);
        cur.parked = true;
        cur.parkedUntil = until[1];
      } else if (f[1] === 'Later') {
        if (!/^custody\b/i.test(f[2].trim()))
          throw new Error(`roadmap: ${cur.id} has "Later: ${f[2].trim()}"; the only later reason is "Later: custody"`);
        cur.later = 'custody';
      } else cur[f[1].toLowerCase()] = f[2].trim();
      continue;
    }
    const row = STEP_ROW.exec(line);
    if (row) {
      const cells = line.split('|').map((c) => c.trim());
      const sliceCell = cells[4] ?? '';
      const does = cells[2] ?? '';
      const deferredParts = [...sliceCell.matchAll(/\([^()]*\)/g)].map((m) => m[0]).filter((part) => /\bDEFERRED\b/.test(part));
      const outside = sliceCell.replace(/\([^()]*\)/g, '');
      const stepDeferred = /\bDEFERRED\b/.test(outside);
      const liveCell = stepDeferred ? sliceCell : deferredParts.reduce((cell, part) => cell.replace(part, ''), sliceCell);
      const written = sliceIdCandidates(liveCell, { longest: true });
      const slices = known ? sliceIdCandidates(liveCell).filter((id) => known.has(id)) : written;
      const named = written.filter((id) => !id.startsWith('J-'));
      if (known) missing.push(...named.filter((id) => !isListed(id, slices)).map((id) => `${cur.id} #${row[1]}: ${id}`));
      if (!named.length && !/\b(?:NO-SLICE|DEFERRED)\b/.test(sliceCell)) missing.push(`${cur.id} #${row[1]}: no slice, and no NO-SLICE`);
      const step = { n: Number(row[1]), slices, noSlice: /\bNO-SLICE\b/.test(sliceCell) || !slices.length };
      if (LATER_STEP.test(does)) step.later = 'custody';
      else if (LOOKS_LATER_STEP.test(does))
        throw new Error(`roadmap: ${cur.id} #${row[1]} starts with "Later" but not "Later (OWNER 226):"`);
      if (stepDeferred) step.deferred = true;
      if (/\bPARKED\b/.test(sliceCell)) {
        if (!/\bPARKED until\s+\S/.test(sliceCell)) throw new Error(`roadmap: ${cur.id} #${row[1]} says PARKED with no "until <when>"`);
        step.parked = true;
        step.parkedUntil = /\bPARKED until\s+(.*)$/
          .exec(sliceCell)[1]
          .replace(/;\s*was\b[^)]*\)/, ')')
          .trim();
      }
      cur.steps.push(step);
    }
  }
  return journeys;
}

const listed = () => new Set(JSON.parse(readFileSync(SLICES, 'utf8')).map((s) => s.id));

export function buildJourneys(ozDir, { known = listed(), missing = null } = {}) {
  const modulesDir = join(ozDir, 'modules');
  const out = [];
  const lacks = [];
  for (const module of readdirSync(modulesDir).sort()) {
    const file = join(modulesDir, module, 'acceptance', 'journeys.md');
    if (existsSync(file)) out.push(...parseJourneys(readFileSync(file, 'utf8'), module, known, lacks));
  }
  if (missing) missing.push(...lacks);
  else if (lacks.length) throw new Error(`roadmap: ${lackLine(lacks)}`);
  const seen = new Set();
  for (const j of out) {
    if (seen.has(j.id)) throw new Error(`roadmap: journey id ${j.id} is used twice`);
    seen.add(j.id);
  }
  const problems = finishLineProblems(out);
  if (problems.length) throw new Error(`roadmap: ${problems.join('; ')}`);
  return out;
}

export const LATER_REASONS = ['custody'];
export const isLater = (j) => LATER_REASONS.includes(j.later);
export const LATER_STEP = /^Later \(OWNER 226\):/;
export const isLaterStep = (st) => LATER_REASONS.includes(st.later);
const LOOKS_LATER_STEP = /^\W*later\s*[(:]/i;
export const launchSteps = (j) => (isLater(j) ? j.steps : j.steps.filter((st) => !isLaterStep(st)));
export const isLaterJourney = (j) => isLater(j) || (j.steps.length > 0 && j.steps.every(isLaterStep));

export function finishLineProblems(journeys) {
  const out = [];
  for (const j of journeys) {
    for (const st of j?.steps ?? [])
      if (st?.later !== undefined && !LATER_REASONS.includes(st.later))
        out.push(`${j.id} #${st.n} is later for ${JSON.stringify(st.later)}; the only later reason is "custody"`);
    const live = (j?.steps ?? []).filter(isLiveStep);
    if (j?.later === undefined && j?.order === 1 && live.length && live.every(isLaterStep))
      out.push(`${j.id} is at Order 1 with every live step later; Order 1 is the launch wedge, so give it Order 2 or 3`);
    if (j?.later === undefined) continue;
    if (!LATER_REASONS.includes(j.later)) out.push(`${j.id} is later for ${JSON.stringify(j.later)}; the only later reason is "custody"`);
    else if (j.order === 1) out.push(`${j.id} is later (custody) at Order 1; Order 1 is the launch wedge, so give it Order 2 or 3`);
  }
  return out;
}

export function finishLine(journeys, passed = null) {
  const live = liveJourneys(journeys);
  const launch = live.filter((j) => !isLaterJourney(j));
  const users = new Map();
  for (const j of launch)
    for (const id of new Set(launchSteps(j).flatMap((st) => st.slices))) {
      if (!users.has(id)) users.set(id, new Set());
      users.get(id).add(j.id);
    }
  const unblocks = (j) => {
    const others = new Set();
    for (const id of new Set(launchSteps(j).flatMap((st) => st.slices))) for (const o of users.get(id) ?? []) if (o !== j.id) others.add(o);
    return others.size;
  };
  const open = (j) => (isLaterJourney(j) ? j.steps : launchSteps(j)).filter((st) => !passed?.has(`${j.id}#${st.n}`)).length;
  const operator = (j) => (String(j.persona).startsWith('operator') ? 1 : 0);
  return live
    .map((j) => ({ j, later: isLaterJourney(j), unblocks: unblocks(j), open: open(j) }))
    .sort(
      (a, b) =>
        a.later - b.later ||
        (a.j.order || 9) - (b.j.order || 9) ||
        operator(a.j) - operator(b.j) ||
        b.unblocks - a.unblocks ||
        a.open - b.open ||
        a.j.id.localeCompare(b.j.id),
    )
    .map((e, i) => ({ ...e, rank: i + 1 }));
}

export function finishLineLines(entries, passed) {
  const lines = [];
  let section = null;
  for (const e of entries) {
    const head = e.later ? 'Later (custody, OWNER 226): built when the custodial layer is switched on' : `Launch, Order ${e.j.order}`;
    if (head !== section) {
      if (section) lines.push('');
      lines.push(`## ${head}`);
      section = head;
    }
    const own = e.later ? e.j.steps.length : launchSteps(e.j).length;
    const laterSteps = e.j.steps.length - own;
    const tail = laterSteps ? ` (+${laterSteps} later)` : '';
    const steps = passed ? `${e.open} of ${own} steps not passing${tail}` : `${own} steps${tail}`;
    lines.push(`${e.rank}. ${e.j.id} ${e.j.title} (${steps}; shares slices with ${e.unblocks} launch journeys; ${e.j.persona})`);
  }
  return lines;
}

export const isLiveJourney = (j) => !j.deferred && !j.parked;
export const isLiveStep = (st) => !st.deferred && !st.parked;
export function liveJourneys(journeys) {
  return journeys
    .filter(isLiveJourney)
    .map((j) => ({ ...j, steps: j.steps.filter(isLiveStep) }))
    .filter((j) => j.steps.length);
}

export function parkedJourneys(journeys) {
  const liveIds = new Set(liveJourneys(journeys).map((j) => j.id));
  const whole = journeys.filter((j) => !j.deferred && !liveIds.has(j.id) && (j.parked || j.steps.some((st) => !st.deferred && st.parked)));
  const steps = journeys
    .filter((j) => liveIds.has(j.id))
    .flatMap((j) => j.steps.filter((st) => !st.deferred && st.parked).map((st) => ({ j, st })));
  const stepCount = whole.reduce((c, j) => c + j.steps.filter((st) => !st.deferred).length, 0) + steps.length;
  return { whole, steps, stepCount };
}

/** External: Playwright's JSON report marks a skipped spec `ok`. */
export function passedSteps(report) {
  const seen = new Set();
  const failed = new Set();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const m = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/.exec(spec.title ?? '');
      if (!m) continue;
      const key = `${m[1]}#${Number(m[2])}`;
      seen.add(key);
      const tests = spec.tests ?? [];
      if (!tests.length || !tests.every((t) => t.status === 'expected')) failed.add(key);
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  return new Set([...seen].filter((key) => !failed.has(key)));
}

export function progress(now, allJourneys, passed = null) {
  const journeys = liveJourneys(allJourneys);
  const parked = parkedJourneys(allJourneys);
  const steps = (list) => list.reduce((c, j) => c + j.steps.length, 0);
  const deferredJourneys = allJourneys.length - journeys.length - parked.whole.length;
  const deferredSteps = steps(allJourneys) - steps(journeys) - parked.stepCount;
  const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const passing = journeys.filter((j) => j.steps.every((st) => passed?.has(`${j.id}#${st.n}`)));
  const stepsPassing = journeys.reduce((c, j) => c + j.steps.filter((st) => passed?.has(`${j.id}#${st.n}`)).length, 0);
  const first = (list) => list.filter((j) => j.order === 1).length;
  const lines = [
    `# Roadmap progress (${now.slice(0, 16).replace('T', ' ')} UTC)`,
    '',
    'Generated by `node tooling/scripts/roadmap.mjs --progress`. A journey counts once its browser test passes on the real stack built from main.',
    '',
    passed
      ? `- Passing in the real app on main: ${passing.length} of ${journeys.length} journeys (${stepsPassing} of ${steps(journeys)} steps). Order 1: ${first(passing)} of ${first(journeys)}.`
      : `- Passing in the real app on main: not measured (no report from the real-app run was given). ${journeys.length} journeys, ${steps(journeys)} steps.`,
    ...(deferredSteps
      ? [
          `- Deferred (launch prep, or set aside by an owner decision) and not counted: ${n(deferredJourneys, 'journey')} and ${n(deferredSteps, 'step')}.`,
        ]
      : []),
    ...(parked.stepCount
      ? [
          `- Parked by the owner (OWNER 183) and not counted: ${n(parked.whole.length, 'whole journey')} and ${n(parked.stepCount, 'step')}.`,
        ]
      : []),
  ];
  return `${lines.join('\n')}\n`;
}

const lackLine = (lacks) =>
  `${relative(ROOT, SLICES)} lacks what ${lacks.length} step(s) of the words name (${lacks.slice(0, 12).join('; ')}${lacks.length > 12 ? '; ...' : ''}); ` +
  'add each as { "id", "touches" }, its touches being the services, packages and screens the step changes';

export function listDrift(ozDir, { journeysFile = JOURNEY_INDEX, known } = {}) {
  const missing = [];
  const fresh = buildJourneys(ozDir, { known, missing });
  const had = existsSync(journeysFile) ? JSON.parse(readFileSync(journeysFile, 'utf8')) : [];
  const byId = (list) => new Map(list.map((x) => [x.id, JSON.stringify(x)]));
  const [was, now] = [byId(had), byId(fresh)];
  const journeys = [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id)).sort();
  return { journeys, missing, behind: missing.length > 0 || JSON.stringify(had) !== JSON.stringify(fresh) };
}

export function driftLine({ journeys, missing }) {
  const shown = `${journeys.slice(0, 12).join(', ')}${journeys.length > 12 ? ', ...' : ''}`;
  const differs = journeys.length ? `${relative(ROOT, JOURNEY_INDEX)}: ${journeys.length} differ (${shown})` : 'only the order differs';
  return (
    'roadmap: the journey list is behind the words; ' +
    (missing.length ? `${lackLine(missing)}; then ` : '') +
    `run node tooling/scripts/roadmap.mjs --index <operation-zero dir> and commit docs/roadmap (${missing.length && !journeys.length ? 'the list itself follows' : differs})`
  );
}

async function main(argv) {
  const flag = (name) => {
    const i = argv.indexOf(name);
    return i === -1 ? undefined : (argv[i + 1] ?? '');
  };
  const ozDir = flag('--index');
  if (ozDir !== undefined) {
    if (!ozDir || !existsSync(join(ozDir, 'modules'))) {
      console.error('roadmap: --index needs the Operation Zero folder (it has modules/<module>/acceptance/journeys.md)');
      return 1;
    }
    const journeys = buildJourneys(ozDir);
    const prettier = await import('prettier');
    const config = (await prettier.resolveConfig(JOURNEY_INDEX)) ?? {};
    writeFileSync(JOURNEY_INDEX, await prettier.format(JSON.stringify(journeys), { ...config, parser: 'json' }));
    console.log(`roadmap: ${journeys.length} journeys written to ${relative(ROOT, JOURNEY_INDEX)}`);
    return 0;
  }
  const checkDir = flag('--check');
  if (checkDir !== undefined) {
    if (!checkDir || !existsSync(join(checkDir, 'modules'))) {
      console.error('roadmap: --check needs the Operation Zero folder (it has modules/<module>/acceptance/journeys.md)');
      return 1;
    }
    const drift = listDrift(checkDir);
    if (drift.behind) {
      console.error(driftLine(drift));
      return 1;
    }
    console.log('roadmap: docs/roadmap/journeys.json follows the words, and slices.json holds every slice they name');
    return 0;
  }
  const journeys = existsSync(JOURNEY_INDEX) ? JSON.parse(readFileSync(JOURNEY_INDEX, 'utf8')) : [];
  const passedIn = (file) => (file ? passedSteps(JSON.parse(readFileSync(file, 'utf8'))) : null);
  if (argv.includes('--progress')) {
    console.log(progress(new Date().toISOString(), journeys, passedIn(flag('--results'))));
    return 0;
  }
  if (argv.includes('--finish-line')) {
    const problems = finishLineProblems(journeys);
    if (problems.length) {
      console.error(`roadmap: the finish line's order is wrong: ${problems.join('; ')}`);
      return 1;
    }
    const passed = passedIn(flag('--results'));
    console.log(finishLineLines(finishLine(journeys, passed), passed).join('\n'));
    return 0;
  }
  console.error('roadmap: give --index, --check, --progress or --finish-line');
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main(process.argv.slice(2)));
