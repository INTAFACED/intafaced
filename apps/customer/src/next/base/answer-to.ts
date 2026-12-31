import type { Told } from '../plug';

/**
 * What became of exactly this press, never of another one: a market and a time are no name, because two presses can share both. Two answers under one name
 * that say the opposite are none either.
 */
export function answerTo(press: string | undefined, told: readonly Told[] | null | undefined): Told | undefined {
  const mine = press ? (told ?? []).filter((one) => one.review === press) : [];
  return mine.every((one) => one.reached === mine[0]!.reached) ? mine[0] : undefined;
}

/** What became of all of it. Undefined while a single press still waits, or while nobody can say which ones it was. */
export function answersTo(presses: readonly string[] | undefined, told: readonly Told[] | null | undefined): readonly Told[] | undefined {
  const all = (presses ?? []).flatMap((press) => answerTo(press, told) ?? []);
  return all.length > 0 && all.length === presses!.length ? all : undefined;
}
