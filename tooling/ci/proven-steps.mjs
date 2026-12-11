#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { PROVEN_PATH, readProven } from './journey-verdict.mjs';

const byStep = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const JOURNEY = /^J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+$/;

export function provenFile(count) {
  if (!count || typeof count !== 'object') return { problem: 'the count is not a JSON object' };
  if (count.problem) return { problem: `the count has a problem: ${count.problem}` };
  if (!Array.isArray(count.provenSteps)) return { problem: 'the count has no provenSteps list' };
  const steps = [...new Set(count.provenSteps.map((s) => String(s).replace(/\s+/g, '')))].sort(byStep);
  if (Number.isInteger(count.proven) && count.proven !== count.provenSteps.length)
    return { problem: `the count says ${count.proven} proven but lists ${count.provenSteps.length}` };
  let below = null;
  if (count.belowBrowser != null) {
    if (!Array.isArray(count.belowBrowser) || !count.belowBrowser.every((id) => typeof id === 'string' && JOURNEY.test(id)))
      return { problem: 'the count has a belowBrowser that is not a list of journey ids' };
    below = [...new Set(count.belowBrowser)].sort(byStep);
  }
  const body = {
    about:
      "The steps main's proof count holds proven. A pull request's journeys run is red when one of them fails, is skipped or is missing there (tooling/ci/journey-verdict.mjs judgeOwn). belowBrowser: the journeys none of whose steps the count keeps in the browser, which a pull request's run leaves out (tooling/ci/journey-touch.mjs browserKept). Written by tooling/ci/proven-steps.mjs; never edit by hand.",
    run: count.run ?? null,
    run_sha: count.run_sha ?? null,
    count: steps.length,
    steps,
    ...(below?.length ? { belowBrowser: below } : {}),
  };
  const text = `${JSON.stringify(body, null, 2)}\n`;
  const back = readProven(text);
  if (back.problem) return { problem: back.problem };
  return { text, steps, below };
}

function main() {
  const at = (name) => {
    const i = process.argv.indexOf(name);
    return i === -1 ? null : process.argv[i + 1];
  };
  const from = at('--from');
  if (!from) {
    console.error('usage: node tooling/ci/proven-steps.mjs --from <count.json> [--out <file>]');
    process.exit(2);
  }
  let count;
  try {
    count = JSON.parse(readFileSync(from, 'utf8'));
  } catch (e) {
    console.error(`proven-steps: ${from} couldn't be read: ${e.message}`);
    process.exit(1);
  }
  const got = provenFile(count);
  if (got.problem) {
    console.error(`proven-steps: nothing written: ${got.problem}`);
    process.exit(1);
  }
  const out = at('--out') ?? PROVEN_PATH;
  writeFileSync(out, got.text);
  console.log(
    `proven-steps: ${got.steps.length} step(s)${got.below ? ` and ${got.below.length} journey(s) below the browser` : ''} from run ${count.run ?? '?'} written to ${out}`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
