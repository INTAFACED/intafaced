#!/usr/bin/env node
/**
 * The page of the trader's day: which parts of it work on the version the beta serves now, each with its newest pictures.
 * Main's walks take every version through the day on GitHub's machines (tooling/walk/day.mjs); this only reads what they left there. The beta's
 * host runs it every few minutes, and it writes again only when something changed. Nothing here walks or opens a browser.
 *
 *   beta-day.mjs pass --root <the beta's folder>     writes <root>/day/index.html, one file with its pictures in it, private on this machine
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isEntry } from '../scripts/is-entry.mjs';

const REPO = 'INTAFACED/intafaced';
const KEPT = 'real-app-journeys-short-report-day-';
/** The thirteen rows and what somebody gets in each, as the owner's page of the day has them. */
const DAY = [
  ['Open', 'What they have, what needs them, what comes next'],
  ['Find', 'The few markets worth a look, out of hundreds'],
  ['Study', 'Many charts, the book and their own levels'],
  ['Size', '“Risk $100 with a stop at 48,000” becomes an order'],
  ['Enter', 'The order goes out once, exactly as read, with its stop'],
  ['Protect', 'Stops and targets, held at the exchange'],
  ['Manage', 'Half, close, or close everything, with one key or one thumb'],
  ['Walk away', '“Can I leave?” answered'],
  ['Come back', 'What happened while they were gone, to the cent'],
  ['Get paid by it', 'A win becomes money to spend, and the open trade stays covered'],
  ['Live on it', 'Pay a friend by name, ask for money and get it'],
  ['Learn', 'What they earn by, and what costs them'],
  ['Tomorrow, elsewhere', 'Their desk, lists and words on another computer'],
];

const readJson = (file, or = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return or;
  }
};
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 26 });

/** A row in one word. What isn't open yet breaks nothing, and a row nobody walked says so. */
export function stateOf(parts) {
  if (!parts?.length) return 'unwalked';
  if (parts.some((one) => one.state === 'broken')) return 'broken';
  return parts.every((one) => one.state === 'soon') ? 'soon' : 'works';
}
/** Since when each row is broken. A row nobody walked this time keeps what was known. */
export function sinceWhen(before, rows, at) {
  return Object.fromEntries(
    DAY.flatMap(([name]) => {
      const state = stateOf(rows.find((r) => r.row === name)?.parts);
      if (state === 'unwalked') return before?.[name] ? [[name, before[name]]] : [];
      return state === 'broken' ? [[name, before?.[name] ?? at]] : [];
    }),
  );
}

const safe = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const inBali = (at) =>
  new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Makassar', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** `beta` is the version the beta runs, when it isn't this one; null while it has none of it yet. */
export function pageOf({ sha, at, rows, since, beta = sha, picture }) {
  const line = ([name, gets]) => {
    const row = rows.find((r) => r.row === name);
    const state = stateOf(row?.parts);
    const says = {
      works: '✓ Works',
      broken: `✕ Broken since ${since[name] ? inBali(since[name]) : 'now'}`,
      soon: 'Not open yet',
      unwalked: 'Not walked yet',
    }[state];
    const of = (kind) => row?.parts.filter((one) => one.state === kind) ?? [];
    const list = (title, parts) =>
      parts.length
        ? `<p class="${title ? 'less' : ''}">${title}${parts.map((one) => `<span title="${safe(one.why)}">${safe(one.what)}</span>`).join(' · ')}</p>`
        : '';
    const shots = (row?.pictures ?? [])
      .map((file) => [file, picture(file)])
      .filter(([, src]) => src)
      .map(
        ([file, src]) =>
          `<button type="button" class="${path.basename(file).startsWith('phone') ? 'phone' : 'laptop'}"><img alt="${safe(name)} on the ${path.basename(file).startsWith('phone') ? 'phone' : 'laptop'}" src="${src}"></button>`,
      );
    return `<li class="${state}"><div><h2>${safe(name)}</h2><p>${safe(gets)}</p><strong>${says}</strong>
${list('', of('broken'))}${state === 'soon' ? '' : list('Not open yet: ', of('soon'))}</div><div class="shots">${shots.join('')}</div></li>`;
  };
  const states = DAY.map(([name]) => [name, stateOf(rows.find((r) => r.row === name)?.parts)]);
  const those = (state) => states.filter(([, is]) => is === state).map(([name]) => name);
  const rest = [
    [those('soon').length, 'not open yet'],
    [those('unwalked').length, 'not walked yet'],
  ].flatMap(([n, words]) => (n ? [`${n} ${words}`] : []));
  const first = `${those('broken').length ? `Broken now: ${those('broken').join(', ')}. ` : ''}${[`${those('works').length} of ${DAY.length} work`, ...rest].join(', ')}.`;
  const version = safe(sha.slice(0, 7));
  const which = beta === sha ? `The beta’s version ${version}` : beta ? `Version ${version}` : `The next version, ${version}`;
  const moved = beta && beta !== sha ? ` The beta now runs ${safe(beta.slice(0, 7))}, and its walk isn’t finished.` : '';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="300">
<title>One trader’s day</title><style>
:root{color-scheme:dark light}
body{margin:0 auto;padding:32px 20px 80px;max-width:1080px;font:16px/1.45 system-ui,sans-serif;background:light-dark(#fafafa,#0b0c0e);color:light-dark(#15171a,#eceef1)}
h1{font-size:30px;margin:0 0 4px}header p{margin:0;color:light-dark(#555,#a2a8b0)}header .first{font-size:20px;color:inherit;margin:12px 0 4px}
ol{list-style:none;margin:28px 0 0;padding:0}li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:24px;align-items:center;padding:20px 0;border-top:1px solid light-dark(#dcdfe3,#23262b)}
h2{font-size:20px;margin:0}li p{margin:2px 0;color:light-dark(#555,#a2a8b0)}li strong{display:block;margin-top:8px}
.works strong{color:light-dark(#0a7a3d,#4ade80)}.broken strong,.broken strong+p{color:light-dark(#b3261e,#ff8a80)}.soon strong,.unwalked strong{color:light-dark(#666,#9aa0a8)}.less{font-size:14px}
.shots{display:flex;gap:10px;align-items:center}.shots button{padding:0;border:1px solid light-dark(#dcdfe3,#2b2f35);border-radius:8px;overflow:hidden;background:none;cursor:zoom-in}
.shots img{display:block;height:150px}dialog{border:0;padding:0;background:none;max-width:96vw;max-height:96vh}dialog img{display:block;max-width:96vw;max-height:96vh}dialog::backdrop{background:#000c}
@media(max-width:720px){li{grid-template-columns:1fr;gap:12px}.shots img{height:auto;max-height:180px;max-width:100%}.shots .laptop{flex:3}.shots .phone{flex:1}}
</style><header><h1>One trader’s day</h1><p class="first">${safe(first)}</p>
<p>${which}, walked ${inBali(at)} on a laptop and a phone, with play money.${moved}</p></header>
<ol>${DAY.map(line).join('\n')}</ol><dialog><img alt=""></dialog>
<script>const d=document.querySelector('dialog');document.querySelectorAll('.shots button').forEach(b=>b.onclick=()=>{d.firstChild.src=b.firstChild.src;d.showModal()});d.onclick=()=>d.close()</script></html>`;
}

/** What the walk of this version left, or null while it isn't finished. */
function walked(sha, into) {
  const runs = JSON.parse(
    gh('api', `repos/${REPO}/actions/workflows/real-app-journeys.yml/runs?branch=main&head_sha=${sha}&per_page=5`),
  ).workflow_runs;
  const run = runs.sort((a, b) => b.run_number - a.run_number)[0];
  if (!run) return null;
  const jobs = gh(
    'api',
    '--paginate',
    `repos/${REPO}/actions/runs/${run.id}/jobs?per_page=30`,
    '--jq',
    '.jobs[] | select(.name | test("^(The day|Short walk) [(]")) | .status',
  )
    .split('\n')
    .filter(Boolean);
  if (jobs.some((status) => status !== 'completed') || (!jobs.length && run.status !== 'completed')) return null;
  fs.rmSync(into, { recursive: true, force: true });
  fs.mkdirSync(into, { recursive: true, mode: 0o700 });
  try {
    if (jobs.length) gh('run', 'download', String(run.id), '--repo', REPO, '--pattern', `${KEPT}*`, '--dir', into);
  } catch (e) {
    // A machine that never stood up left nothing, and then its rows weren't walked. Anything else is asked again at the next pass.
    if (!/no artifact matches/i.test(String(e.stderr))) throw e;
  }
  const parts = fs.readdirSync(into).map((dir) => ({ dir, ...readJson(path.join(into, dir, 'rows.json'), { rows: [] }) }));
  const rows = parts.flatMap(({ dir, rows: some }) =>
    some.map((r) => ({ ...r, pictures: r.pictures.map((file) => path.join(dir, file)) })),
  );
  return { sha, at: run.updated_at, rows };
}

export function pass(root) {
  const dir = path.join(root, 'day');
  const kept = path.join(dir, 'day.json');
  const shots = path.join(dir, 'pictures');
  const { state, sha } = readJson(path.join(root, 'status.json'), {});
  if (state !== 'up' || !sha) return 'the beta is not up, so the page stays';
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let day = readJson(kept);
  if (day?.sha !== sha) {
    const fresh = walked(sha, path.join(dir, 'next'));
    if (!fresh && !day) return 'the first walk is not finished';
    if (fresh) {
      fs.rmSync(shots, { recursive: true, force: true });
      fs.renameSync(path.join(dir, 'next'), shots);
      day = { ...fresh, since: sinceWhen(day?.since, fresh.rows, fresh.at) };
      fs.writeFileSync(kept, JSON.stringify(day), { mode: 0o600 });
    }
  }
  const picture = (file) => {
    const at = path.join(shots, file);
    return fs.existsSync(at) ? `data:image/webp;base64,${fs.readFileSync(at).toString('base64')}` : null;
  };
  const page = path.join(dir, 'index.html');
  const html = pageOf({ ...day, beta: sha, picture });
  if (fs.existsSync(page) && fs.readFileSync(page, 'utf8') === html) return 'nothing changed';
  fs.writeFileSync(`${page}.new`, html, { mode: 0o600 });
  fs.renameSync(`${page}.new`, page);
  return `wrote the page for ${day.sha.slice(0, 9)}`;
}

if (isEntry(import.meta.url)) {
  const at = process.argv.indexOf('--root');
  if (process.argv[2] !== 'pass' || at < 0) throw new Error('usage: beta-day.mjs pass --root <folder>');
  console.log(`day: ${pass(path.resolve(process.argv[at + 1]))}`);
}
