/**
 * All open trades together: what they still lose if every stop fills, what they make if every target does, and the way out of all of them at once.
 * On the Mac and the phone it is the last line under the trades. Each house gives it its own measures.
 */
import type { JSX } from 'react';
import { answerTo } from '../../base/answer-to.ts';
import { inDollars, rateOf } from '../../base/aside.ts';
import { allAtStops, atStops } from '../../base/at-stops.ts';
import { noBetter } from '../../base/cents.ts';
import { add, cmp } from '../../base/dec.ts';
import { stopRisk } from '../../base/held-now.ts';
import { filteredAnswers, still } from '../../base/known.ts';
import type { Account, Danger, Dec, Draft, Known, Live, MarketId, Outcome, Position, Told } from '../../plug.ts';
import { usePart } from '../../base/use-live.ts';
import { useKnown, usePlug } from './kit.tsx';
import { cash, tone } from './figure.ts';
import { At } from './times.tsx';
import { known } from './trail.ts';

export interface AllEnd {
  /** From the price of now, the fees of leaving paid, in dollars: each trade in the cents of its own row under "Upcoming". Null: nothing to add up. */
  sum: Dec | null;
  /** Said under it: whether it counts every trade, and if not, how many of them stay open there. */
  words: string;
}
type Dangers = Known<readonly Danger[]> | undefined;
const one = (n: number): string => (n === 1 ? 'one' : `${n}`);
const at = (many: number, noun: string, rest: readonly (string | false)[]): string => {
  const not = rest.filter(Boolean);
  return not.length
    ? `at ${many === 1 ? `one ${noun}` : `${many} ${noun === 'stop loss' ? 'stop losses' : 'take profits'}`}, ${not.join(', ')}`
    : `at every ${noun}`;
};
const staysOpen = (n: number): string | false => n > 0 && `${one(n)} ${n === 1 ? 'stays' : 'stay'} open`;
/** The same sum as the desk and "how much can I lose" in Search: `base/at-stops.ts` says what each trade makes there, and whether that can be counted on. */
function atAllStops(all: readonly Position[], dangers: Dangers, account: Account | null): AllEnd {
  if (all.some((p) => p.guardsRead !== 'known')) return { sum: null, words: 'Stop losses not known' };
  // One that closes only a part, or that comes after the liquidation, ends no trade.
  const risks = all.map((p) => stopRisk(p, dangers).is),
    whole = all.filter((_, i) => risks[i] === 'whole'),
    unsure = risks.filter((is) => is === 'unsafe').length;
  if (!whole.length)
    return {
      sum: null,
      words: unsure
        ? `${unsure === 1 ? 'Stop loss' : 'Stop losses'} not confirmed`
        : all.some((p) => p.fired)
          ? 'No stop loss to count on'
          : 'No stop loss',
    };
  const sum = allAtStops(whole.map((p) => atStops(p, dangers, rateOf(account, p))));
  if (sum === null) return { sum, words: 'Stop losses not known' };
  return {
    sum,
    words: at(whole.length, 'stop loss', [unsure > 0 && `${one(unsure)} not confirmed`, staysOpen(all.length - whole.length - unsure)]),
  };
}
function atAllTargets(all: readonly Position[], account: Account | null): AllEnd {
  const whole = all.filter((p) => p.target && p.target.covers === undefined),
    made = whole.flatMap((p) => (p.target!.ahead == null ? [] : (inDollars(p, p.target!.ahead, account) ?? [])));
  if (all.some((p) => p.guardsRead !== 'known') || made.length < whole.length) return { sum: null, words: 'Take profits not known' };
  if (!whole.length) return { sum: null, words: all.some((p) => p.targetFired) ? 'Take profit still filling' : 'No take profit' };
  return { sum: add('0', ...made.map(noBetter)), words: at(whole.length, 'take profit', [staysOpen(all.length - whole.length)]) };
}
export const allEnds = (all: readonly Position[], dangers?: Dangers, account: Account | null = null): readonly [AllEnd, AllEnd] => [
  atAllStops(all, dangers, account),
  atAllTargets(all, account),
];

const NONE: Live<null> = still({ is: 'unknown', why: '' });
export function AllEnds({
  close,
  leave,
}: {
  close(draft: Draft): void;
  /** "Walk away", where the check behind it is there. */ leave?(): void;
}): JSX.Element | null {
  const plug = usePlug(),
    now = () => {
      const all = known(plug.positions.read()) ?? [];
      return { all, ends: allEnds(all, plug.dangers?.read(), known(plug.account.read()) ?? null) };
    },
    drawn = (): string => {
      const { all, ends } = now();
      return [all.length, ...ends.map((x) => (x.sum === null ? '' : cash(x.sum, true)) + x.words)].join('|');
    };
  // What the stops cost also hangs on the risk reader and on what each dollar is worth. It draws again only for another line.
  usePart(plug.positions, drawn);
  usePart(plug.dangers ?? (NONE as never), drawn);
  usePart(plug.account, drawn);
  const { all, ends } = now();
  const away =
    leave && plug.walkAway && plug.mode !== 'watching' && all.length ? (
      <button type="button" className="press quiet" onClick={leave}>
        Walk away
      </button>
    ) : null;
  // One trade says all of this in its own row.
  if (all.length < 2)
    return away ? (
      <div className="together">
        <span className="sum" />
        {away}
      </div>
    ) : null;
  return (
    <div className="together">
      {ends.map(({ sum, words }) => (
        <span key={words} className="sum">
          {sum === null ? null : (
            <b>
              {/* Another moment has other stops, and nobody kept them. */}
              <At of={() => ['–', 'old']}>
                <span className={tone(sum)}>{cash(sum, true)}</span>
              </At>
            </b>
          )}
          <small>{words}</small>
        </span>
      ))}
      {away}
      {plug.mode === 'watching' ? null : (
        <button type="button" className="press quiet" onClick={() => close({ do: 'close all' })}>
          Close all
        </button>
      )}
    </div>
  );
}

/**
 * What is still open of what a "close everything" was to close, as a new one for only those. It gets a review of its own. One whose answer was
 * lost is in it once the engine knows that it never got there, and never before: until then it may be closing. Null: nothing is left to try.
 */
export function leftOpen(
  draft: Draft,
  out: Outcome,
  open: readonly Position[] | null,
  told: readonly Pick<Told, 'market' | 'reached'>[],
  waits: boolean,
): Extract<Draft, { do: 'close all' }> | null {
  if (draft.do !== 'close all' || out.result === 'refused' || !open) return null;
  // Without a single answer nobody says which of them were lost, so every answer has to be here first.
  if (out.result === 'unanswered' && waits) return null;
  const partial = draft.share !== undefined && cmp(draft.share, '1') < 0,
    parts = out.result === 'accepted' ? (out.parts ?? []) : [],
    stayed = (id: MarketId): boolean => {
      if (parts.some((x) => x.market === id && x.state === 'done')) return false;
      // A partial close that already filled some of its size cannot safely reapply the original share without over-closing.
      if (partial && parts.some((x) => x.market === id && x.filled !== undefined)) return false;
      const later = told.filter((x) => x.market === id),
        legParts = parts.filter((x) => x.market === id);
      if (later.length) return later.every((x) => !x.reached);
      if (partial) return legParts.length > 0 && legParts.every((x) => x.state === 'refused');
      return legParts.every((x) => x.state === 'refused');
    },
    only = open
      .map((p) => p.market)
      .filter((id) => (draft.only ? draft.only.includes(id) : !draft.except?.includes(id)))
      .filter(stayed);
  return only.length ? { do: 'close all', only, ...(draft.share ? { share: draft.share } : {}) } : null;
}
/** Only an answer to one of its own presses counts: "it never arrived" of another one would offer a second close of what this one may be closing. */
export function useLeftOpen(draft: Draft, out: Outcome): ReturnType<typeof leftOpen> {
  const plug = usePlug(),
    answers = useKnown(draft.do === 'close all' ? filteredAnswers(plug) : undefined),
    presses =
      out.result === 'unanswered' ? (out.presses ?? []) : out.result === 'accepted' ? (out.parts ?? []).flatMap((x) => x.press ?? []) : [],
    told = presses.flatMap((press) => answerTo(press, answers) ?? []);
  return leftOpen(draft, out, useKnown(plug.positions), told, !presses.length || told.length < presses.length);
}
