#!/usr/bin/env node
// The launch list (docs/roadmap/journeys.json) shrinks only by the owner's decision: a journey or step that leaves it, or a
// step newly marked `waits`, needs a line in the pull request's body that names the decision. So does a journey that leaves
// order 1, because the launch no longer waits for it, and one newly marked `after: "launch"`: only the launch's count leaves it
// out, and its walks run and are judged as before (project-state decision PR #5610). A step that stops being about money
// needs a reason there.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOURNEYS_PATH, moneySteps } from './journey-verdict.mjs';
import { diffBase } from './ci-affected.mjs';
import { githubFetch } from './github-fetch.mjs';

const RETIRE_LINE = /^Journey-retired:(.*)$/;
const LOOKS_RETIRE = /journey[ \t]*-[ \t]*retired[ \t]*:/i;
const OWNER_TAIL = /^(.*\S)[ \t]+\((OWNER [1-9]\d*|decision project-state#[1-9]\d*)\)$/;
const ITEM = /^(J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+)((?:[ \t]+#[1-9]\d*)*)$/;
const JOURNEY_ID = /^J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+$/;
const byKey = (a, b) => a.localeCompare(b, 'en', { numeric: true });

// The body's lines that are not in a code block or a comment.
export function linesOutsideCode(body) {
  const out = [];
  let fence = null;
  for (const line of String(body ?? '')
    .replace(/\r/g, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, (c) => c.replace(/[^\n]/g, ''))
    .split('\n')) {
    const f = /^(`{3,}|~{3,})(.*)$/.exec(line.trimStart());
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
    } else if (f && !(f[1][0] === '`' && f[2].includes('`'))) fence = f[1];
    else out.push(line);
  }
  return out;
}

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

export function unmarks(body) {
  const said = new Map();
  for (const line of linesOutsideCode(body)) {
    const [, list, why] = /^Money-unmarked:\s*([^(]+)\((.*\S.*)\)\s*$/.exec(line) ?? [];
    for (const [, id, nums] of (list ?? '').split(',').map((x) => ITEM.exec(x.trim()) ?? [])) {
      if (!id) continue;
      const ns = [...nums.matchAll(/#(\d+)/g)].map((x) => `${id}#${Number(x[1])}`);
      for (const key of ns.length ? ns : [id]) said.set(key, why.trim());
    }
  }
  return said;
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
    if (j.after !== undefined && j.after !== 'launch') out.push(`${id} comes after ${JSON.stringify(j.after)}: only "launch" is read`);
    if (!Array.isArray(j.steps)) {
      out.push(`${id} has no steps list`);
      continue;
    }
    const ns = new Set();
    for (const st of j.steps) {
      if (!Number.isInteger(st?.n) || st.n < 1) out.push(`${id} has a step with no valid number (${JSON.stringify(st?.n)})`);
      else if (ns.has(st.n)) out.push(`${id} #${st.n} is used twice`);
      else ns.add(st.n);
      if (st?.waits !== undefined && !(typeof st.waits === 'string' && st.waits.trim())) out.push(`${id} #${st.n} waits for nothing named`);
    }
  }
  return out;
}

export function drops(base, head) {
  const now = new Map(head.map((j) => [j.id, new Map(j.steps.map((st) => [st.n, st]))]));
  const order = new Map(head.map((j) => [j.id, j.order]));
  const later = new Set(head.filter((j) => j.after).map((j) => j.id));
  const journeys = [];
  const steps = [];
  const waited = new Set();
  for (const j of base) {
    const kept = now.get(j.id);
    if (!kept) journeys.push({ id: j.id, how: 'removed' });
    else if (j.order === 1 && order.get(j.id) !== 1) journeys.push({ id: j.id, how: 'moved out of order 1' });
    else if (!j.after && later.has(j.id)) journeys.push({ id: j.id, how: 'marked as after the launch' });
    for (const st of j.steps ?? []) {
      if (st.waits) waited.add(`${j.id}#${st.n}`);
      if (kept && !kept.has(st.n)) steps.push({ key: `${j.id}#${st.n}`, how: 'removed' });
    }
  }
  // An entry that is new to the list and waits at once would excuse a walk that already runs.
  for (const [id, own] of now)
    for (const st of own.values())
      if (st.waits && !waited.has(`${id}#${st.n}`)) steps.push({ key: `${id}#${st.n}`, how: 'marked as waiting' });
  return { journeys: journeys.sort((x, y) => byKey(x.id, y.id)), steps: steps.sort((x, y) => byKey(x.key, y.key)) };
}

export function unprotected(was, now) {
  const [a, b] = [moneySteps(was), moneySteps(now)];
  return Object.keys(a)
    .filter((key) => a[key] && b[key] === false)
    .sort(byKey);
}

const DOES = {
  removed: 'is on the base and this pull request removes it',
  'marked as waiting': 'is marked as waiting by this pull request, so it does not have to pass',
  'marked as after the launch': 'is marked as after the launch by this pull request, so the launch no longer counts its steps',
  'moved out of order 1': "leaves order 1 by this pull request, so its walks would run with customers' money held",
};
const listed = (journeys, keys) => {
  const by = new Map(journeys.map((id) => [id, []]));
  for (const key of keys) {
    const [id, n] = key.split('#');
    if (!by.has(id)) by.set(id, []);
    by.get(id).push(`#${n}`);
  }
  return [...by].map(([id, ns]) => [id, ...ns].join(' ')).join(', ');
};

export function retireLine(d) {
  const list = listed(
    d.journeys.map((j) => j.id),
    d.steps.map((s) => s.key),
  );
  return `Journey-retired: ${list} (decision project-state#<n>)`;
}

export async function judge({ base, head, body }) {
  const lines = [];
  const shape = shapeProblems(head);
  if (shape.length) return { ok: false, lines: shape.map((p) => `${JOURNEYS_PATH}: ${p}`) };
  const d = drops(base, head);
  const unmarked = unprotected(base, head);
  const text = d.journeys.length || d.steps.length || unmarked.length ? await (typeof body === 'function' ? body() : body) : '';
  if (unmarked.length) {
    const said = unmarks(text);
    const why = (key) => said.get(key) ?? said.get(key.split('#')[0]);
    for (const key of unmarked) if (why(key)) console.log(`journey-list-guard: ${key.replace('#', ' #')} no longer money: ${why(key)}`);
    const silent = unmarked.filter((key) => !why(key));
    for (const key of silent) lines.push(`${key.replace('#', ' #')} is a money step on the base and this pull request stops that`);
    if (silent.length)
      lines.push(
        `if that is not meant, set its money field back to true. If it is, say why in the body, at the start of a line and outside code (no owner decision is needed), then re-run the Rules from main job: Money-unmarked: ${listed([], silent)} (<why these steps move no money>)`,
      );
  }
  if (d.journeys.length || d.steps.length) {
    const r = retirements(text);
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
    for (const j of left.journeys) lines.push(`${j.id} ${DOES[j.how]}`);
    for (const s of left.steps) lines.push(`${s.key.replace('#', ' #')} ${DOES[s.how]}`);
    if (left.journeys.length || left.steps.length)
      lines.push(
        `the launch list shrinks only by an owner decision. To do this on one, add this line to the body, at the start of a line and outside code, with that decision's project-state pull request (or its OWNER number, \`(OWNER <n>)\`), then re-run the Rules from main job: ${retireLine(left)}`,
      );
  }
  return { ok: lines.length === 0, lines };
}

async function bodyFromEnv() {
  const { GH_TOKEN, REPO, PR_NUMBER, PR_BODY } = process.env;
  if (!(GH_TOKEN && REPO && PR_NUMBER)) return PR_BODY ?? '';
  const res = await githubFetch(`/repos/${REPO}/pulls/${PR_NUMBER}`, {
    headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'journey-list-guard' },
  });
  if (!res.ok) throw new Error(`reading pull request ${PR_NUMBER}'s body: ${res.status} ${await res.text()}`);
  return (await res.json()).body ?? '';
}

async function main(argv) {
  const at = argv.indexOf('--base-ref');
  const ref = at === -1 ? 'origin/main' : argv[at + 1];
  const cwd = process.cwd();
  const baseRef = diffBase((args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), ref);
  if (baseRef === ref) console.error(`journey-list-guard: no merge base with ${ref}; judging against its tip`);
  // Main always has the list: one that can't be read there fails, and never counts as a list with nothing on it.
  const base = JSON.parse(execFileSync('git', ['show', `${baseRef}:${JOURNEYS_PATH}`], { cwd, encoding: 'utf8', maxBuffer: 64 * 2 ** 20 }));
  const head = JSON.parse(readFileSync(join(cwd, JOURNEYS_PATH), 'utf8'));
  const v = await judge({ base, head, body: bodyFromEnv });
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
