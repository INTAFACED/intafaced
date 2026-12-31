// Where the time of a walk went: what the script paused on purpose, how long it waited for the network to go quiet,
// how long the app itself said it was loading, and the rest, whose cause nobody measured.

/** The replay's own pauses. Whoever changes one changes what the report takes off as scripted. */
export const OPENING_PAUSE_MS = 700;
export const STEP_PAUSE_MS = 800;
/** From here on a wait is worth a line of its own. */
export const NOTABLE_WAIT_MS = 1_800;

const PARTS = Object.freeze(['pauseMs', 'syncMs', 'appMs']);

const wholeMs = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
};

/** How long a `wait` step stands still. */
export const waitStepMs = (step) => Math.min(10, Number(step.seconds ?? 2)) * 1000;
/** How long a hold keeps the button down. */
export const holdStepMs = (step) => step.durationMs ?? 1400;

/** The pause that is written into the recording itself. Only a step that went through is known to have taken all of it. */
export function scriptedStepMs(step) {
  if (step.action === 'wait') return waitStepMs(step);
  if (step.action === 'hold_text' || step.action === 'hold_xy') return holdStepMs(step);
  return 0;
}

/** Divides a time into its known parts and the rest. The parts never add up to more than the time itself. */
export function splitTime(elapsedMs, parts = {}) {
  const elapsed = wholeMs(elapsedMs);
  let left = elapsed;
  const split = { elapsedMs: elapsed };
  for (const name of PARTS) {
    split[name] = Math.min(left, wholeMs(parts?.[name]));
    left -= split[name];
  }
  return { ...split, unknownMs: left };
}

/** Adds up times that are already divided. */
export function addTimes(times) {
  const sum = { elapsedMs: 0, pauseMs: 0, syncMs: 0, appMs: 0, unknownMs: 0 };
  for (const time of times) for (const name of Object.keys(sum)) sum[name] += wholeMs(time[name]);
  return sum;
}
