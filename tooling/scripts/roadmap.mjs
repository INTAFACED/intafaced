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

const MOVES_MONEY = new RegExp(
  [
    String.raw`\b(?:deposit|withdraw|transfer|refund|repay|borrow|lend|payout|disburse|liquidat|redeem|swap|stak|unstak|escrow|payroll|reversal|delegat(?:e|es|ed|ing|ion)\b[^|]*\b(?:stake|INT|token|validator))\w*\b`,
    String.raw`\b(?:withdrew|deduct(?:s|ed|ions?)?|ruling posts|flatten\w*|top(?:s|ped|ping)? ?-?up|cash(?:es|ed)? out|partial(?:ly)? fill\w*)\b`,
    String.raw`\bpa(?:y|ys|id|ying)\b`,
    String.raw`\bpayments?\b`,
    String.raw`\b(?:invest|captur|commit|contribut|accru|distribut|reimburs)(?:s|es|ed|e|ing)?\b[^|]*?(?:\d|\b(?:USD[CT]?|TEST|funds?|amounts?|rebate|fees?|rewards?)\b)`,
    String.raw`\b(?:send|sends|sent|sending|move|moves|moved|moving|claims?|claimed|locks?|locked|holds?|held|releases?|released|reverses?|reversed|converts?|converted|charges?|charged|credits?|credited|debits?|debited|posts?|posted|settles?|settled|mints?|minted|burns?|burned|bridges?|bridged|pulls?|pulled|collects?|collected)\b[^|]*?\b(?:USDC|USDT|BTC|ETH|EUR|USD|TEST|SOL|INTA?|money|funds?|balances?|coins?|tokens?|collateral|margin|amounts?|fees?|ledger|wallet|stake|rewards?|commission|cards?|journal|transaction)\b`,
    String.raw`\b(?:places?|placed|placing|submits?|submitted|confirms?|confirmed|signs?|signed|cancels?|cancell?ed|cancelling|amends?|amended|edits?|replaces?|fills?|filled|rests?|resting|triggers?|triggered|executes?|executed|terminates?|terminated)\b[^|]*?\b(?:orders?|positions?|legs?|trades?|stop|take-profit|bids?|offers?|iceberg|quotes?)\b`,
    String.raw`\borders?\b[^|]*?\b(?:placed|submitted|cancell?ed|amended|filled|fills|rests?|rejected|triggers?|once)\b`,
    String.raw`\b(?:buys?|bought|buying|sells?|sold|selling|iceberg|TWAP|child orders?)\b`,
    String.raw`\b(?:opens?|closes?|closed|reduces?|flattens?|reverses?)\b[^|]*?\b(?:positions?|long|short|perp)\b`,
    String.raw`\b(?:confirms?|signs?|approves?)\b[^|]*\|[^|]*\b(?:once|balance|ledger)\b`,
    String.raw`\bone (?:charge|send|claim|order|trade)\b`,
    String.raw`\b(?:plac(?:es?|ed|ing)|spen(?:ds?|t|ding)|converts?|converted)\b`,
    String.raw`\b(?:adds?|removes?|raises?|provides?)\b[^|]{0,25}\b(?:margin|collateral|liquidity|size)\b`,
    String.raw`\b(?:one|two|each|no|second|the) (?:credit|debit|fill|capture|sweep|rebate)s?\b`,
    String.raw`\b(?:chase|scale|bracket|block|opening|reducing|market|limit|stop) (?:orders?|fill)\b`,
    String.raw`\breconcil\w*\b|\bnets? to zero\b|\bnetting\b|\bto the cent\b`,
  ].join('|'),
  'i',
);
const FINISHES = /\b(?:confirm(?:s|ed|ing)?|signs?(?! (?:in|out|up|that)\b)|captures?|releases?|terminates?|allocates?|renews?|sweeps?)\b/i;
export function markMoney(journey, words) {
  for (const st of journey.steps) st.money = MOVES_MONEY.test(words.get(st).join(' | '));
  if (journey.steps.some((st) => st.money)) for (const st of journey.steps) st.money ||= FINISHES.test(words.get(st)[0]);
}

const isListed = (id, slices) => slices.some((s) => id === s || id.startsWith(`${s}-`));

export function parseJourneys(text, module, known = null, missing = []) {
  const journeys = [];
  const words = new Map();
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
      words.set(step, [does, cells[3] ?? '']);
      cur.steps.push(step);
    }
  }
  for (const j of journeys) markMoney(j, words);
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
export const LATER_STEP = /^Later \(OWNER 226\):/;
export const isLaterStep = (st) => LATER_REASONS.includes(st.later);
const LOOKS_LATER_STEP = /^\W*later\s*[(:]/i;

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

function progress(allJourneys, passed, now) {
  const journeys = liveJourneys(allJourneys);
  const parked = parkedJourneys(allJourneys);
  const steps = (list) => list.reduce((c, j) => c + j.steps.length, 0);
  const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const passes = (j, st) => Boolean(passed?.has(`${j.id}#${st.n}`));
  const deferredJourneys = allJourneys.length - journeys.length - parked.whole.length;
  const deferredSteps = steps(allJourneys) - steps(journeys) - parked.stepCount;
  const passing = journeys.filter((j) => j.steps.every((st) => passes(j, st)));
  const passedCount = journeys.reduce((c, j) => c + j.steps.filter((st) => passes(j, st)).length, 0);
  const first = (list) => list.filter((j) => j.order === 1).length;
  const lines = [
    `# Roadmap progress (${now.slice(0, 16).replace('T', ' ')} UTC)`,
    '',
    'Generated by `node tooling/scripts/roadmap.mjs --progress`. A journey counts once its browser test passes on the real stack built from main.',
    '',
    '## Journeys (the scoreboard)',
    '',
    passed
      ? `- Passing in the real app on main: ${passing.length} of ${journeys.length} journeys (${passedCount} of ${steps(journeys)} steps). Order 1: ${first(passing)} of ${first(journeys)}.`
      : `- Passing in the real app on main: not measured (no report from the real-app run was given). ${journeys.length} journeys, ${steps(journeys)} steps.`,
  ];
  if (deferredSteps)
    lines.push(
      `- Deferred (launch prep, or set aside by an owner decision) and not counted: ${n(deferredJourneys, 'journey')} and ${n(deferredSteps, 'step')}.`,
    );
  if (parked.stepCount)
    lines.push(
      `- Parked by the owner (OWNER 183) and not counted: ${n(parked.whole.length, 'whole journey')} and ${n(parked.stepCount, 'step')}.`,
    );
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
  if (argv.includes('--progress')) {
    const journeys = JSON.parse(readFileSync(JOURNEY_INDEX, 'utf8'));
    const results = flag('--results');
    const passed = results ? passedSteps(JSON.parse(readFileSync(results, 'utf8'))) : null;
    console.log(progress(journeys, passed, new Date().toISOString()));
    return 0;
  }
  console.error('roadmap: give --index, --check or --progress');
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main(process.argv.slice(2)));
