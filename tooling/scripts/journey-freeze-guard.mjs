/**
 * The verdict for one test from the ledger's posting switch before and after it (`true` = posting enabled):
 *   - `clean` when posting is on afterwards, or could not be read afterwards;
 *   - `inherited` when posting was already off before the test (an earlier leak, or a stack frozen on purpose);
 *   - `leaked` when posting is off afterwards and was not seen off before, including when the ledger did not answer
 *     before (restarting, still booting): a freeze nobody can place is still lifted, so the next journey starts open.
 */
export function freezeVerdict(before, after) {
  if (after !== false) return 'clean';
  if (before === false) return 'inherited';
  return 'leaked';
}

const GRACE_MS = 10_000;

export async function guardPostingFreeze({
  title,
  readPosting,
  lift,
  body,
  graceMs = GRACE_MS,
  stepMs = 1_000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const before = await readPosting();
  await body();
  let after = await readPosting();
  if (freezeVerdict(before, after) !== 'leaked') return;
  for (let waited = 0; after === false && waited < graceMs; waited += stepMs) {
    await sleep(stepMs);
    after = await readPosting();
  }
  if (after !== false) return;
  let lifted;
  try {
    lifted = `the guard lifted it: ${await lift()}`;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    lifted =
      (await readPosting()) === true
        ? `posting is open again, though the guard's own lift was refused (${why})`
        : `the guard could NOT lift it (${why}); every journey after this one runs frozen`;
  }
  const unseen = before === null ? ' (the ledger did not answer before it, so it may have been frozen already)' : '';
  throw new Error(`FREEZE LEAK: "${title}" left the platform posting freeze on${unseen}; ${lifted}`);
}

export function postingFromHealth(json) {
  return typeof json?.postingEnabled === 'boolean' ? json.postingEnabled : null;
}

const JOURNEY_FREEZE_LABEL = /^LOCAL TEST\b/;

export function leakedFreezePlan(state) {
  if (!state || typeof state.frozen !== 'boolean') return { action: 'refuse', why: 'the ledger did not report its freeze state' };
  if (!state.frozen) return { action: 'skip' };
  if (!JOURNEY_FREEZE_LABEL.test(String(state.reason ?? '')))
    return {
      action: 'refuse',
      why: `the ledger is frozen for a reason no journey gives (${JSON.stringify(state.reason)}, by ${state.actor ?? 'unknown'}): read it, do not clear it`,
    };
  if (typeof state.version !== 'string' || state.version.length === 0)
    return { action: 'refuse', why: 'the ledger did not report the freeze version an approval is bound to' };
  return { action: 'run' };
}
