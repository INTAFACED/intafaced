#!/usr/bin/env node
// Which journeys a pull request runs before it merges: the critical flows its code reaches, the journeys whose tests it
// changes, and the ones its title says it makes work. Everything else runs on main after the merge, which reverts what
// breaks (project-state#5091).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isEntry } from '../scripts/is-entry.mjs';

export const JOURNEY_DIR = 'apps/customer/tests/real-app/';
export const JOURNEY_TEST = /^apps\/customer\/tests\/real-app\/(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;
export const journeyOf = (step) => String(step).split('#')[0];
const journeyOfFile = (name) => JOURNEY_TEST.exec(JOURNEY_DIR + String(name).split('/').pop())?.[1] ?? null;

const SIGN_IN = ['J-identity-01', 'J-identity-02'];
const MONEY = ['J-wallet-01', 'J-wallet-09', 'J-wallet-24', 'J-wallet-26', 'J-portfolio-01'];
const TRADING = ['J-cex-spot-01', 'J-cex-spot-05', 'J-derivatives-01', 'J-derivatives-04', 'J-derivatives-33'];
export const CRITICAL = [...SIGN_IN, ...MONEY, ...TRADING];

const customer = (names) => `apps/customer/src/features/(?:${names})/`;
const code = (names) => `(?:services|crates)/(?:${names})/`;
const REACHES = [
  [
    CRITICAL,
    `^(?:apps/customer/(?:src/(?:app|shared|data|main)|index\\.html|vite\\.config)|${customer('session|home')}|packages/|crates/service-kit/|${code('svc-edge|svc-identity|svc-ledger|svc-ws')}|pnpm-lock\\.yaml$|docker-compose|tooling/scripts/local-)`,
  ],
  [SIGN_IN, `^${customer('account|public')}`],
  [MONEY, `^(?:${customer('money|pay|trade')}|${code('svc-pay|svc-protocol|svc-indexer|svc-trade|svc-market|trade-signer')})`],
  [
    TRADING,
    `^(?:${customer('trade|charts|coin|watchlists')}|${code('svc-trade|svc-market|svc-execution|svc-matching|svc-protocol|trade-signer')})`,
  ],
].map(([journeys, source]) => ({ journeys, reaches: new RegExp(source) }));

const NOT_RUN =
  /\.(?:md|test\.[cm]?[jt]sx?|spec\.[cm]?[jt]sx?|pw\.mjs)$|\/(?:tests?|__tests__|fixtures|stories|render-record|look-baselines)\//;

const STEPS =
  /\b(J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+)((?:(?:\s*(?:,|&|\/|\band\b)\s*|\s*)#\d{1,2}(?!\d)(?:\s*(?:[-–—]|\bto\b)\s*#?\d{1,2}(?!\d))?)+)/gi;
export function stepsIn(text) {
  const out = new Set();
  for (const [, id, numbers] of String(text ?? '').matchAll(STEPS))
    for (const [, a, b = a] of numbers.matchAll(/#(\d+)(?:\s*(?:[-–—]|\bto\b)\s*#?(\d+))?/gi))
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.add(`J-${id.toLowerCase().slice(2)}#${n}`);
  return [...out];
}

// The steps a title says it makes work, less the ones a `Left-or-replaced:` line of the body leaves.
export function claimedSteps({ title, body }) {
  if (String(title ?? '').startsWith('Revert "')) return [];
  const left = new Set([...String(body ?? '').matchAll(/^Left-or-replaced:(.*)$/gm)].flatMap((m) => stepsIn(m[1])));
  return stepsIn(title).filter((step) => !left.has(step));
}

export function pickJourneys({ files, title = '', body = '' }) {
  const out = new Set(claimedSteps({ title, body }).map(journeyOf));
  for (const f of files) {
    const own = JOURNEY_TEST.exec(f)?.[1];
    if (own) out.add(own);
    else if (!NOT_RUN.test(f)) for (const r of REACHES) if (r.reaches.test(f)) for (const j of r.journeys) out.add(j);
  }
  return [...out].sort();
}

export const journeyFiles = (journeys, root = fileURLToPath(new URL('../../', import.meta.url))) =>
  readdirSync(root + JOURNEY_DIR).filter((f) => journeys.includes(journeyOfFile(f)));

export const journeysRun = (names) => new Set([...names].map(journeyOfFile));

// `journey-pick.mjs <pull request as JSON> <changed files>`: the journey files to run, on one line.
if (isEntry(import.meta.url)) {
  const [pull, files] = process.argv.slice(2, 4).map((f) => readFileSync(f, 'utf8'));
  const { title, body } = JSON.parse(pull);
  console.log(journeyFiles(pickJourneys({ files: files.split('\n').filter(Boolean), title, body }), `${process.cwd()}/`).join(' '));
}
