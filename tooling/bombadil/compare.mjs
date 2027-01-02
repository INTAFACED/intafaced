// The same example on both versions. What a change's games met and played again is a short list of presses (shorten.mjs). Before it counts as the change's
// own, main plays those presses on the same machine, from the same beginning. Two random games prove nothing about each other: the second may miss what the
// first one met, or meet something else that the same rule forbids.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** One fault keeps one name without what was typed, the amounts, prices, file names, order names and wallets that change each time. */
export const plain = (words) =>
  words
    .replace(/\(https?:[^)]*\)|https?:\S+/g, '')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\([a-z0-9]{8,}/g, '(…')
    .replace(/\b0x\d*[a-f][\da-f]*/gi, '0x…')
    .replace(/\d[\d.,]*/g, '#')
    .replace(/\s+/g, ' ');

/** A press as both versions know it: the same button with another number on it is the same press. */
const press = (action) => {
  if (typeof action === 'string') return action;
  const [[kind, it]] = Object.entries(action);
  if (kind === 'Click' || kind === 'DoubleClick' || kind === 'Hover') {
    const { accessible_name: name, text_content: text, tag } = it.fingerprint;
    return `${kind} ${tag} ${plain(name ?? text ?? '')}`;
  }
  // It holds whatever button stands there then (again.ts).
  return kind === 'MouseDrag' ? kind : JSON.stringify(action);
};
/** Whether all of `list` was pressed, in its order. What again.ts pressed in between, to open the door or to ask once more, doesn't matter. */
export function madeAll(list, made) {
  let at = 0;
  const wanted = list.map(press);
  // Playing it again may have asked twice where once was enough this time.
  const once = wanted.filter((one, i) => one !== wanted[i - 1]);
  for (const one of made.map(press)) if (one === once[at]) at++;
  return at === once.length;
}

/**
 * What one game on main says about an example. `names`: what was wrong there, each in plain words; empty when the rule held. `made`: what was pressed until
 * then. `ended`: it came to the end of the list and waited, and no clock cut it off.
 */
export function oneGame({ list, names }, run) {
  if (run.failed) return 'failed';
  const whole = madeAll(list, run.made);
  if (!run.names.length) return whole && run.ended ? 'held' : 'astray';
  if (!names.every((one) => run.names.includes(one))) return 'other';
  return whole ? 'same' : 'astray';
}
/** All the games of one example together. Only `same` ever frees a change: whatever isn't known stays red. */
export const verdict = (games) => ['same', 'other', 'held', 'astray', 'failed'].find((one) => games.includes(one)) ?? 'no time';

/**
 * Plays each example up to `most` times, the first of all before the second of any. `replay(example)` plays one once, and `left()` says whether there is time.
 * A game that fails is an answer too, and never one that frees anybody.
 */
export async function replays(examples, replay, left, most = 3) {
  const all = examples.map((example) => ({ rule: example.rule, games: [], whys: [] }));
  for (let round = 0; round < most; round++)
    for (const [i, example] of examples.entries()) {
      if (all[i].games.includes('same') || !left()) continue;
      const run = await replay(example).catch((e) => ({ failed: String(e?.message ?? e) }));
      all[i].games.push(oneGame(example, run));
      if (run.failed) all[i].whys.push(run.failed);
    }
  return all.map((one) => ({ ...one, verdict: verdict(one.games) }));
}

const FILE = 'compared.json';
/** The examples that a change's hunt left in its folder, only of what counts there. */
export function examplesIn(folder, counts) {
  const file = path.join(folder, 'faults.json');
  if (!existsSync(file)) return [];
  return JSON.parse(readFileSync(file, 'utf8')).faults.flatMap((one) => (counts(one) && one.example ? [one.example] : []));
}
export function keep(folder, all) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, FILE), JSON.stringify(all));
}
