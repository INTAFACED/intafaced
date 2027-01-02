/** "ema(close, 20) - ema(close, 50) as EMA gap", "add EMA gap", "take off EMA gap": a line of somebody's own, on the chart (`chart/own-line.feature.ts`). */
import type { Place } from '../../base/command';
import { nameOf, ownIn, savedOwn, setsOf, withOwn } from './chart/chart-sets';
import { type Own, ownId, ownLine, ownOf, type Used } from './chart/own-studies';
import { place, type Wishes } from './wishes';

/** What only a formula has. "5 - 3" is a sum, and "high" is a word. */
const OF_CANDLES = /\b(?:open|high|low|close|volume|hl2|hlc3|ohlc4|atr|supertrend)\b/i,
  JOINED = /[-+*/<>?[(]/,
  CALL = /^(?:ta\.)?(?:sma|ema|rma|wma|rsi|stdev|highest|lowest|change|atr|supertrend|max|min|abs|crossover|crossunder) ?\(/i,
  ADDS = /^(?:(?:add|show|put|plot|draw) )+/i,
  DROPS = /^(?:remove|take off|hide|drop) /i,
  NAMED = /^(.+?) (?:as|called|named) ([^()]+)$/i,
  ON = / (?:on|to|from|off)(?: (?:the|my|this))? chart$/i;

function change(w: Wishes, title: string, next: (now: readonly Used[]) => readonly Used[], off?: string, keep?: () => void): Place {
  const at = w.chart();
  return place(
    'wish-own',
    title,
    at?.name ?? '',
    () => {
      const now = w.chart();
      w.done();
      if (!now) return;
      keep?.();
      w.store.set1(now.id, { chosen: { ...now.set, studies: next(now.set.studies) } }, title);
    },
    at ? off : 'No chart stands on this desk.',
  );
}
/** A formula as it is typed. `wrong`: also one that can't be read yet, and why. */
export function ownWish(w: Wishes, typed: string, wrong = false): Place | null {
  const said = typed.trim().replace(ON, '').replace(ADDS, ''),
    named = NAMED.exec(said),
    text = (named?.[1] ?? said).trim();
  if (!OF_CANDLES.test(text) || !JOINED.test(text)) return null;
  const line = ownLine(text);
  if ('wrong' in line) return wrong && CALL.test(text) ? change(w, `Add ${text}`, (now) => now, line.wrong) : null;
  const own: Own = { name: nameOf(named?.[2] ?? text), text },
    there = setsOf(w.sets.read()).find((one) => one.name.toLowerCase() === own.name.toLowerCase());
  return change(
    w,
    `Add ${named ? `“${own.name}”: ${text}` : text}`,
    (now) => withOwn(now, own),
    there && !ownIn(there)
      ? `“${there.name}” is a set of indicators. Give this another name.`
      : w.chart()?.set.studies.some((u) => u.id === ownId(own.name, text))
        ? 'It is already on this chart.'
        : undefined,
    // Without a name of its own it stands on the chart only.
    named ? () => w.sets.keep(savedOwn(w.sets.read(), own)) : undefined,
  );
}
/** "take off EMA gap": one that stands on the chart, saved or not. */
export function ownOff(w: Wishes, text: string): Place | null {
  if (!DROPS.test(text)) return null;
  const name = text.replace(DROPS, '').replace(ON, '').trim(),
    its = (u: Used): boolean => ownOf(u.id)?.name.toLowerCase() === name,
    one = w.chart()?.set.studies.find(its);
  return one ? change(w, `Take off ${ownOf(one.id)!.name}`, (now) => now.filter((u) => !its(u))) : null;
}
