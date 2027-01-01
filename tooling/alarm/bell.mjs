// When an alarm rings, whom, and when it stops. No clock and no network of its own: `tick` gets what is wrong now and gives back whom to
// ring, so every rule here is played in bell.test.mjs.
const MINUTE = 60_000;
/** Nobody has answered yet: both founders' phones ring again this often. */
export const AGAIN_MS = 3 * MINUTE;
/** Nobody has answered for this long: a second person is asked too. */
export const ASK_SECOND_MS = 10 * MINUTE;
/** Nobody at all has answered for an hour: it goes on, more slowly. */
const SLOWER_MS = 60 * MINUTE;
const SLOWLY_MS = 15 * MINUTE;
/** Somebody is on it. If it is still wrong then, it rings once more. */
export const STILL_MS = 60 * MINUTE;
/** So long something has to be right again before it counts as over: what comes and goes stays one alarm. */
export const OVER_MS = MINUTE;

/**
 * `wrong`: `{ id, title, cause, step, after, parts }`, `after` being how long it has to last before anybody is woken, and `parts` what it is
 * made of, if it has several: whoever answered for one of them has not answered for the next. `book` is what was kept:
 * one entry for each alarm that is on. Gives `{ book, rings }`; each ring is `{ id, people: 'founders' | 'everybody', kind, ... }`.
 * `once`: it rings once for each of its `parts` and never asks again. `waits`: neither it nor its end wakes anybody while it is `night`.
 * The end names what rang (`told`), also when something else of the same alarm broke last. `back`: the parts that phones were told of, where
 * the last ring didn't name them all.
 */
export function tick(book, wrong, now, night = false) {
  const next = {};
  const rings = [];
  for (const one of wrong) {
    const kept = { since: now, rangAt: null, rang: 0, tries: 0, answered: null, ...book[one.id], ...one, seenAt: now };
    const partSince = Object.fromEntries((one.parts ?? []).map((part) => [part, book[one.id]?.partSince?.[part] ?? now]));
    next[one.id] = Object.assign(kept, { partSince });
    if (now - kept.since < (one.after ?? 0)) continue;
    const quiet = kept.rangAt === null ? Infinity : now - kept.rangAt;
    const age = now - (kept.firstRangAt ?? now);
    const more = (one.parts ?? []).some((part) => !kept.answered?.parts?.includes(part) && now - partSince[part] >= (one.after ?? 0));
    const before = kept.told?.parts ?? [];
    if (one.waits && night) continue;
    const due = one.once
      ? one.parts.some((part) => !before.includes(part))
      : kept.answered
        ? more || now - kept.answered.at >= STILL_MS
        : quiet >= (age >= SLOWER_MS ? SLOWLY_MS : AGAIN_MS) || (age >= ASK_SECOND_MS && !kept.secondAsked);
    if (!due) continue;
    const second = !one.once && !kept.answered && age >= ASK_SECOND_MS;
    const isNew = before.length > 0 && !one.parts?.some((part) => before.includes(part));
    const told = { title: one.title, last: one.parts ?? [], parts: [...new Set([...before, ...(one.parts ?? [])])] };
    rings.push({
      ...one,
      kind: 'alarm',
      people: second ? 'everybody' : 'founders',
      since: kept.since,
      again: one.once || isNew ? 0 : kept.rang,
    });
    // Somebody took it an hour ago and it is still there, or more has broken since: it starts anew, and has to be answered anew.
    next[one.id] = {
      ...kept,
      told,
      rangAt: now,
      rang: kept.rang + 1,
      secondAsked: second || kept.secondAsked === true,
      ...(kept.answered || !kept.firstRangAt ? { answered: null, firstRangAt: now, secondAsked: false } : {}),
    };
  }
  for (const [id, kept] of Object.entries(book)) {
    if (next[id]) continue;
    if (now - kept.seenAt < OVER_MS || (kept.waits && night && kept.rangAt !== null)) next[id] = kept;
    else if (kept.rangAt !== null)
      rings.push({
        id,
        title: kept.told?.title ?? kept.title,
        back: !kept.once && kept.told && kept.told.parts.length > kept.told.last.length ? kept.told.parts : [],
        kind: 'over',
        people: kept.secondAsked ? 'everybody' : 'founders',
        since: kept.since,
        until: kept.seenAt,
      });
  }
  return { book: next, rings };
}

/** A ring that reached no phone at all counts as not rung: the next look tries again. The ten minutes until the second person run on. */
export function unheard(book, id, before) {
  return book[id] ? { ...book, [id]: { ...book[id], rangAt: before?.rangAt ?? null, rang: before?.rang ?? 0, told: before?.told } } : book;
}

export function answer(book, id, who, now) {
  return book[id] ? { ...book, [id]: { ...book[id], answered: { who, at: now, parts: Object.keys(book[id].partSince ?? {}) } } } : book;
}
