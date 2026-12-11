#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finishLineProblems, liveJourneys } from '../scripts/roadmap.mjs';
import { diffBase } from './ci-affected.mjs';
import { linesOutsideCode } from './journey-seal.mjs';
import { countCall } from './api-count.mjs';

export const JOURNEYS_PATH = 'docs/roadmap/journeys.json';
export const SLICES_PATH = 'docs/roadmap/slices.json';

const RETIRE_LINE = /^Journey-retired:(.*)$/;
const LOOKS_RETIRE = /journey[ \t]*-[ \t]*retired[ \t]*:/i;
const OWNER_TAIL = /^(.*\S)[ \t]+\((OWNER [1-9]\d*|decision project-state#[1-9]\d*)\)$/;
const ITEM = /^(J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+)((?:[ \t]+#[1-9]\d*)*)$/;
const JOURNEY_ID = /^J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+$/;
const byKey = (a, b) => a.localeCompare(b, 'en', { numeric: true });

export function retirements(body) {
  const journeys = new Map();
  const steps = new Map();
  const problems = [];
  for (const line of linesOutsideCode(body)) {
    if (!LOOKS_RETIRE.test(line)) continue;
    const m = RETIRE_LINE.exec(line);
    const tail = m ? OWNER_TAIL.exec(m[1].trim()) : null;
    const items = tail ? tail[1].split(',').map((x) => ITEM.exec(x.trim())) : [];
    if (!tail || !items.length || items.some((x) => !x)) {
      problems.push(line.trim());
      continue;
    }
    const owner = tail[2];
    for (const [, id, nums] of items) {
      const ns = [...nums.matchAll(/#(\d+)/g)].map((x) => Number(x[1]));
      if (!ns.length) journeys.set(id, owner);
      for (const n of ns) steps.set(`${id}#${n}`, owner);
    }
  }
  return { journeys, steps, problems };
}

export function shapeProblems(journeys) {
  if (!Array.isArray(journeys)) return [`${JOURNEYS_PATH} is not a list of journeys`];
  const out = [];
  const ids = new Set();
  for (const [i, j] of journeys.entries()) {
    const id = j?.id;
    if (typeof id !== 'string' || !JOURNEY_ID.test(id)) {
      out.push(`journey ${i} has no valid id (${JSON.stringify(id)})`);
      continue;
    }
    if (ids.has(id)) out.push(`${id} is used twice`);
    ids.add(id);
    if (!Array.isArray(j.steps)) {
      out.push(`${id} has no steps list`);
      continue;
    }
    const ns = new Set();
    for (const st of j.steps) {
      if (!Number.isInteger(st?.n) || st.n < 1) out.push(`${id} has a step with no valid number (${JSON.stringify(st?.n)})`);
      else if (ns.has(st.n)) out.push(`${id} #${st.n} is used twice`);
      else ns.add(st.n);
      if (!Array.isArray(st?.slices) || st.slices.some((s) => typeof s !== 'string'))
        out.push(`${id} #${st?.n}: its slices are not a list of slice ids`);
    }
  }
  if (!out.length) out.push(...finishLineProblems(journeys));
  return out;
}

export function unknownSlices(journeys, slices) {
  const known = new Set((slices ?? []).map((s) => s?.id));
  const out = [];
  for (const j of journeys ?? [])
    for (const st of j?.steps ?? []) for (const id of st?.slices ?? []) if (!known.has(id)) out.push(`${j.id} #${st.n}: ${id}`);
  return out;
}

function present(journeys) {
  const ids = new Set();
  const keys = new Set();
  for (const j of journeys) {
    ids.add(j.id);
    for (const st of j.steps ?? []) keys.add(`${j.id}#${st.n}`);
  }
  return { ids, keys };
}
function live(journeys) {
  return present(liveJourneys(journeys));
}

export function drops(base, head) {
  const [bAll, hAll, bLive, hLive] = [present(base), present(head), live(base), live(head)];
  const journeys = [];
  for (const id of bAll.ids) {
    if (!hAll.ids.has(id)) journeys.push({ id, how: 'removed' });
    else if (bLive.ids.has(id) && !hLive.ids.has(id)) journeys.push({ id, how: 'taken out of the live count' });
  }
  const gone = new Set(journeys.map((j) => j.id));
  const steps = [];
  for (const key of bAll.keys) {
    if (gone.has(key.split('#')[0])) continue;
    if (!hAll.keys.has(key)) steps.push({ key, how: 'removed' });
    else if (bLive.keys.has(key) && !hLive.keys.has(key)) steps.push({ key, how: 'taken out of the live count' });
  }
  return { journeys: journeys.sort((a, b) => byKey(a.id, b.id)), steps: steps.sort((a, b) => byKey(a.key, b.key)) };
}

export function retireLine(d) {
  const by = new Map(d.journeys.map((j) => [j.id, []]));
  for (const { key } of d.steps) {
    const [id, n] = key.split('#');
    if (!by.has(id)) by.set(id, []);
    by.get(id).push(`#${n}`);
  }
  return `Journey-retired: ${[...by].map(([id, ns]) => [id, ...ns].join(' ')).join(', ')} (decision project-state#<n>)`;
}

export async function judge({ base, head, slices, body }) {
  const lines = [];
  const shape = shapeProblems(head);
  if (shape.length) return { ok: false, lines: shape.map((p) => `${JOURNEYS_PATH}: ${p}`) };
  for (const u of unknownSlices(head, slices)) lines.push(`${JOURNEYS_PATH} names a slice that isn't in ${SLICES_PATH}: ${u}`);
  const d = drops(base, head);
  if (d.journeys.length || d.steps.length) {
    const r = retirements(typeof body === 'function' ? await body() : body);
    if (r.problems.length)
      for (const p of r.problems)
        lines.push(
          `"${p.slice(0, 160)}" looks like a retirement but isn't one: write \`Journey-retired: J-bank-13 #2, J-bank-14 (decision project-state#3989)\` at the start of a line, outside code`,
        );
    const left = {
      journeys: d.journeys.filter((j) => !r.journeys.has(j.id)),
      steps: d.steps.filter((s) => !r.journeys.has(s.key.split('#')[0]) && !r.steps.has(s.key)),
    };
    for (const j of d.journeys)
      if (r.journeys.has(j.id)) console.log(`journey-list-guard: ${j.id} ${j.how}, retired by ${r.journeys.get(j.id)}`);
    for (const s of d.steps) {
      const owner = r.steps.get(s.key) ?? r.journeys.get(s.key.split('#')[0]);
      if (owner) console.log(`journey-list-guard: ${s.key.replace('#', ' #')} ${s.how}, retired by ${owner}`);
    }
    for (const j of left.journeys)
      lines.push(`${j.id} is on the base and this pull request ${j.how === 'removed' ? 'removes it' : 'takes it out of the live count'}`);
    for (const s of left.steps)
      lines.push(
        `${s.key.replace('#', ' #')} is on the base and this pull request ${s.how === 'removed' ? 'removes it' : 'takes it out of the live count'}`,
      );
    if (left.journeys.length || left.steps.length)
      lines.push(
        `the journey list is the finish line and only an owner decision shrinks it. To retire these on one, add this line to the body, at the start of a line and outside code, with that decision's project-state pull request (or its OWNER number, \`(OWNER <n>)\`), then re-run the Rules from main job: ${retireLine(left)}`,
      );
  }
  return { ok: lines.length === 0, lines };
}

async function bodyFromEnv() {
  const { GH_TOKEN, REPO, PR_NUMBER, PR_BODY } = process.env;
  if (!(GH_TOKEN && REPO && PR_NUMBER)) return PR_BODY ?? '';
  const res = await fetch(`https://api.github.com/repos/${REPO}/pulls/${PR_NUMBER}`, {
    headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'journey-list-guard' },
  });
  countCall(res);
  if (!res.ok) throw new Error(`reading pull request ${PR_NUMBER}'s body: ${res.status} ${await res.text()}`);
  return (await res.json()).body ?? '';
}

async function main(argv) {
  const at = argv.indexOf('--base-ref');
  const ref = at === -1 ? 'origin/main' : argv[at + 1];
  const cwd = process.cwd();
  const read = (p) => readFileSync(join(cwd, p), 'utf8');
  const baseRef = diffBase((args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), ref);
  if (baseRef === ref) console.error(`journey-list-guard: no merge base with ${ref}; judging against its tip`);
  let baseText;
  try {
    baseText = execFileSync('git', ['show', `${baseRef}:${JOURNEYS_PATH}`], { cwd, encoding: 'utf8', maxBuffer: 64 * 2 ** 20 });
  } catch {
    execFileSync('git', ['rev-parse', '--verify', `${baseRef}^{commit}`], { cwd, stdio: 'ignore' });
    baseText = '[]';
  }
  const base = JSON.parse(baseText);
  const head = JSON.parse(read(JOURNEYS_PATH));
  const slices = JSON.parse(read(SLICES_PATH));
  const v = await judge({ base, head, slices, body: bodyFromEnv });
  for (const l of v.lines) console.error(`journey-list-guard: ${l}`);
  if (v.ok)
    console.log(`journey-list-guard: ok (${head.length} journeys; the base, ${ref} at ${baseRef.slice(0, 12)}, has ${base.length})`);
  return v.ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`journey-list-guard: ${e.message}`);
      process.exit(1);
    },
  );
}
