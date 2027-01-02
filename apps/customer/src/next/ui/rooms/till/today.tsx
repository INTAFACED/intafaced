/** What the till took today: what stays of it, and each sale as a press that opens its receipt. */
import { useMemo, type JSX } from 'react';
import { clockTime, dayIn } from '../../../../shared/time.ts';
import { add, isZero, sub } from '../../../base/dec.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import { refundIs, THERE_IN_LIST } from '../../../get-paid/words.ts';
import type { Plug } from '../../../plug.ts';
import type { Came, Morning, Undone } from '../../../plug/rooms/get-paid.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { ENGLISH, useSpeech, type Speech } from '../../../speech/speech.ts';
import { useKnown } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { Sum } from '../family.tsx';

export interface Day {
  readonly sales: readonly Came[];
  /** Money that came to a sale's code without paying for it. It isn't takings, and theirs to give back. */
  readonly strays: readonly Came[];
  /** Paid, and then taken back by the network. It counts nowhere. */
  readonly undone: readonly Undone[];
  /** Only money that is there for good. */
  readonly took: string;
  /** What of it went back, or is on its way back. */
  readonly returned: string;
  /** Some of that isn't there for good yet. */
  readonly going: boolean;
  readonly kept: string;
  /** Paid a moment ago, and in none of the figures yet. */
  readonly unsure: number;
  /** Other payments came in that aren't in this list, so nobody can say that this is all of today. */
  readonly partly: boolean;
  /** The newest read failed, so a sale can be missing here. */
  readonly old?: boolean;
  /** Only what was sold before the shop was opened. The rest of today stands in the shop's own list. */
  readonly earlier?: true;
}
export function dayOf({ came, more, since, undone = [] }: Pick<Morning, 'came' | 'more' | 'since' | 'undone'>, now: number): Day {
  const today = dayIn(now),
    here = came.filter((one) => one.kind === 'sale' && dayIn(one.at) === today),
    sales = here.filter((one) => !one.stray),
    sure = sales.filter((one) => one.final),
    sum = (of: (one: Came) => string): string => add('0', ...sure.map(of)),
    took = sum((one) => one.amount),
    returned = sum((one) => add(one.back, one.backComing));
  return {
    sales,
    strays: here.filter((one) => one.stray),
    undone: undone.filter((one) => one.kind === 'sale' && dayIn(one.at) === today),
    took,
    returned,
    going: sure.some((one) => ['going', 'arrived'].includes(refundIs(one))),
    kept: sub(took, returned),
    unsure: sales.length - sure.length,
    partly: more > 0 || dayIn(since) === today,
  };
}
const stateOf = (one: Came, { say, money }: Speech = ENGLISH): string =>
  !one.final
    ? one.waiting?.length
      ? say('refund waits for the payment')
      : say(THERE_IN_LIST)
    : refundIs(one) === 'going'
      ? say('going back')
      : refundIs(one) === 'arrived'
        ? say('{amount} in the guest’s wallet', { amount: money(cash(one.back)) })
        : isZero(one.back)
          ? one.stray
            ? say('didn’t pay for a sale, give it back')
            : say(one.wallet === null ? 'by card' : 'from a wallet')
          : isZero(one.left)
            ? say('given back')
            : say('{amount} given back', { amount: money(cash(one.back)) });

/** `null` as long as nobody can say what today brought. */
export function useToday({ sales, owner }: TillPart): Day | null {
  const morning = useLive(sales.morning),
    now = useNow();
  if (!owner.read() || !('value' in morning)) return null;
  const day = { ...dayOf(morning.value, now), old: morning.is === 'old' };
  // Nothing in the list, and others that aren't in it: then nobody knows that nothing was sold.
  return !anyIn(day) && (day.partly || day.old) ? null : day;
}
export const anyIn = (day: Day): boolean => day.sales.length + day.strays.length + day.undone.length > 0;
/** What was sold today before the shop was opened. The shop's own book begins with the shop, so these would be nowhere, and theirs to give back all the same. */
export function useEarlier({ sales, owner }: TillPart): Day | null {
  const morning = useLive(sales.morning),
    now = useNow();
  if (!owner.read() || !('value' in morning)) return null;
  const { came, more, since } = morning.value,
    day = dayOf({ came: came.filter((one) => one.till === false && !one.web && !one.stray), more, since }, now);
  return anyIn(day) ? { ...day, old: morning.is === 'old', earlier: true } : null;
}
/** What stands beside a code or a receipt. Whoever has a shop reads there what its list hasn't, and never a second "Today" with another sum. */
export function useBeside(plug: Plug, engine: TillPart, at: string): Day | null {
  const today = useToday(engine),
    earlier = useEarlier(engine),
    own = useKnown(useMemo(() => plug.kept?.<string>('till-shop', ''), [plug])) === 'own';
  return own && at !== '' ? earlier : today;
}
export function Today({ day, to }: { day: Day; to(where: string): void }): JSX.Element {
  const { sales, strays, undone, took, returned, going, kept, unsure, partly, old, earlier } = day,
    speech = useSpeech(),
    { say, money } = speech,
    many = sales.length - unsure,
    title = say(
      earlier ? (partly ? 'Newest before you opened the shop' : 'Before you opened the shop') : partly ? 'Newest today' : 'Today',
    ),
    owed = add('0', ...strays.filter((one) => one.final).map((one) => one.left)),
    lines = strays.length ? [...sales, ...strays].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) : sales;
  return (
    <section className="till-today" aria-label={earlier ? title : say('Today')}>
      <header>
        <h2>{title}</h2>
        <Sum>{money(cash(kept))}</Sum>
        <p>
          {!lines.length && !undone.length
            ? say('Nothing sold yet. Each sale stands here once it’s paid.')
            : many === 1
              ? say('1 sale')
              : say('{n} sales', { n: many })}
          {isZero(returned)
            ? ''
            : ` · ${say(going ? '{taken} taken, {returned} given back or on its way' : '{taken} taken, {returned} given back', { taken: money(cash(took)), returned: money(cash(returned)) })}`}
          {unsure ? ` · ${say('{n} more received', { n: unsure })}` : ''}
        </p>
        {earlier ? <p>{say('It’s in your wallet, and in no day of the shop’s book.')}</p> : null}
        {old ? <p role="status">{say('Couldn’t check just now. A new sale can be missing here.')}</p> : null}
        {isZero(owed) ? null : <p>{say('{amount} more came that isn’t a sale. Give it back.', { amount: money(cash(owed)) })}</p>}
      </header>
      <ul>
        {lines.map((one) => (
          <li key={one.id}>
            <button type="button" onClick={() => to('sale/' + one.code)}>
              <time>{clockTime(one.at)}</time>
              <span>
                <b>{one.for}</b>
                <small>{stateOf(one, speech)}</small>
              </span>
              <strong className={one.stray || (one.final && isZero(one.left)) ? 'dim' : one.final ? undefined : 'open'}>
                {money(cash(one.amount))}
              </strong>
            </button>
          </li>
        ))}
        {undone.map((one) => (
          <li key={one.id}>
            <button type="button" onClick={() => to('sale/' + one.code)}>
              <time>{clockTime(one.at)}</time>
              <span>
                <b>{one.for}</b>
                <small>{say('not paid, the network took it back')}</small>
              </span>
              <strong className="dim">{money(cash(one.amount))}</strong>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
