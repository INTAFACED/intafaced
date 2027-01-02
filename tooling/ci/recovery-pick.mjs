#!/usr/bin/env node
// Whether what came to main can change the interrupted day (tooling/walk/interrupted.mjs): a payment whose answer got lost, an assistant that
// drafts one and is sent away, and the stop that has to be the same one afterwards. Only then does real-app-journeys.yml walk it again, because
// it takes a machine nine minutes. What can't be told counts as touched.
//
//   GITHUB_REPOSITORY=… gh api "repos/…/compare/<before>...<after>" | recovery-pick.mjs     prints the path that says so, or "no"
import { readFileSync } from 'node:fs';
import { isEntry } from '../scripts/is-entry.mjs';

const all = (dir, names) => names.split(' ').map((name) => dir + name);
const next = (dir, names) => all(`apps/customer/src/next/${dir}`, names);
/** A file, or the beginning of several. */
export const PATHS = [
  // The walk itself, what its rows stand on, and how it is started.
  ...all('tooling/walk/', 'interrupted.mjs day.mjs kit.mjs reckon.mjs settled.mjs machine.mjs steps.mjs invited.mjs day/after.mjs'),
  'tooling/ci/recovery-pick.mjs',
  '.github/workflows/real-app-journeys.yml',
  // A payment to a person, and how it is settled when its answer is lost.
  ...all('services/svc-personal-pay/', 'drizzle/'),
  ...all(
    'services/svc-personal-pay/src/',
    'payments.ts outcomes.ts promises.ts people.ts routes.ts rows.ts spends.ts turns.ts watch.ts network.ts',
  ),
  ...all('packages/personal-pay-contract/src/', 'procedures.ts schemas.ts spends.ts'),
  ...next('live/moves/sending/', 'book.ts by-us.ts hands-in.ts index.ts own.ts pay.ts person.ts rows.ts send.ts'),
  ...next('', 'live/pay/ ui/rooms/pay/prepared.ts'),
  // An assistant: what it may draft, the yes to it, its receipt and its end.
  ...all('services/svc-identity/src/', 'agents/assistant- auth/end-access.ts'),
  'packages/contracts/src/identity-assistant-procedures.ts',
  ...next('', 'live/rooms/your-ai/ ui/rooms/your-ai/ plug/rooms/ai.ts base/assistant-'),
  // The stop, as the exchange holds it and as it is read again on another device.
  ...next('live/orders/', 'engine.ts ends.ts guards.ts keep.ts rules.ts still-trades.ts unsent.ts'),
  ...next('base/', 'cover.ts held.ts'),
  ...all('packages/venue-contracts/src/', 'cover.ts entry-exits.ts'),
  ...all(
    'services/svc-trade/src/venue/',
    'entry-exits.ts entry-exit-store.ts protections.ts protection-store.ts may-still-land.ts same-order.ts',
  ),
];
// None of them runs in the app.
const QUIET = /\.(test|testkit|feature)\.tsx?$|\.(css|md)$|(^|\/)words\.ts$/;
const COMPARE_FILES_MAX = 300; // GitHub lists no more files of a comparison

/** The first of `files` that can change the interrupted day, null when none can. `files`: GitHub's own of a comparison. */
export function touched(files) {
  if (!Array.isArray(files) || files.length >= COMPARE_FILES_MAX) return 'what changed could not be read whole';
  return (
    files.flatMap((f) => [f.filename, f.previous_filename ?? '']).find((p) => !QUIET.test(p) && PATHS.some((at) => p.startsWith(at))) ??
    null
  );
}

if (isEntry(import.meta.url)) console.log(touched(JSON.parse(readFileSync(0, 'utf8')).files) ?? 'no');
