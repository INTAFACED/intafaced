/**
 * What the leader's page has read of each day, so that it doesn't ask for every day each time. The total and the days are two answers of the
 * service, and between them a day can close. A number beside another one that doesn't belong to it is worse than one more question. So a day
 * counts only beside the total that it was read with, and as long as the days don't add up to the total, both are asked again.
 */
import { D } from './service.js';

const DAY = 86_400_000;
/** So long one that can still change is not asked again: a day closed by hand, and one that didn't close clean. */
const PART = 9_000,
  OFF = 60_000;
/** A few at a time: the first look at a quiet day closes it. */
const AT_ONCE = 4,
  TRIES = 3;
const dateOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);

export function dayBook({ api, now }) {
  const kept = new Map();

  async function readDay(id, date, beside) {
    const slot = `${id} ${date}`,
      at = `/v1/desks/${id}/statement?from=${date}&to=${dateOf(Date.parse(date) / DAY + 1)}`,
      known = kept.get(slot);
    if (known?.beside === beside) {
      const isPart = Date.parse(known.view.to) % DAY !== 0;
      if ((known.view.result === 'matched' && !isPart) || now() - known.at < (isPart ? PART : OFF)) return known;
    }
    const view = await api('GET', at);
    if (view.state !== 'closed') return null;
    // When it was closed again, its first count is asked too, because that is what the bar explains.
    const first = view.versions.length > 1 ? await api('GET', `${at}&version=1`) : undefined,
      read = { view, first, beside, at: now() };
    kept.set(slot, read);
    return read;
  }

  /** The group and its closed days, the oldest first, all from the same moment. `span`: the first and the last day to look at, counted from 1970. Null: nobody wants it any more. */
  return async function read(id, span, wanted = () => true) {
    for (let tries = 1; ; tries += 1) {
      const desk = await api('GET', `/v1/desks/${id}`);
      if (!wanted()) return null;
      const { first, last } = span(desk),
        dates = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => dateOf(first + i)),
        beside = `${desk.earned.total} ${desk.earned.closedDays}`,
        found = [];
      for (let i = 0; i < dates.length; i += AT_ONCE)
        found.push(
          ...(await Promise.all(dates.slice(i, i + AT_ONCE).map(async (date) => ({ date, read: await readDay(id, date, beside) })))),
        );
      const days = found.filter((d) => d.read !== null).map(({ date, read: { view, first: before } }) => ({ date, view, first: before })),
        // Days before the span are in the total and not among these. Then nothing can be held against it.
        isAll = first <= Math.floor(Date.parse(desk.openedAt) / DAY),
        sum = days.reduce((a, d) => a + D.of(d.view.earned), 0n);
      if (!isAll || sum === D.of(desk.earned.total) || tries === TRIES) return { desk, days };
    }
  };
}
