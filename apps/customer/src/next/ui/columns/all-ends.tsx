/**
 * All open trades together: what they still lose if every stop fills, what they make if every target does, and the way out of all of them at once.
 * On the Mac and the phone it is the last line under the trades. Each house gives it its own measures.
 */
import type { JSX } from 'react';
import { answerTo } from '../../base/answer-to.ts';
import { add, cmp } from '../../base/dec.ts';
import { filteredAnswers } from '../../base/known.ts';
import type { Dec, Draft, MarketId, Outcome, Position, Told } from '../../plug.ts';
import { usePart } from '../../base/use-live.ts';
import { cash, tone, useKnown, usePlug } from './kit.tsx';
import { At } from './times.tsx';
import { known } from './trail.ts';

export interface AllEnd {
  /** From the price of now, the fees of leaving paid: the same figure as each of them has under "Comes next". Null: nothing to add up. */
  sum: Dec | null;
  /** Said under it: whether it counts every trade, and if not, how many of them stay open there. */
  words: string;
}
const endOf = (all: readonly Position[], what: 'stop' | 'target'): AllEnd => {
  // One that closes only a part, or that comes after the liquidation, ends no trade.
  const whole = all.flatMap((p) => (p[what] && p[what].covers === undefined ? [p[what]] : [])),
    figures = whole.map((x) => x.ahead ?? null),
    stay = all.length - whole.length;
  const hasShort = all.some((p) => p.side === 'short');
  const noun = what === 'stop' ? (hasShort ? 'auto-close' : 'auto-sell') : 'target';
  const capPlural = what === 'stop' ? (hasShort ? 'Auto-closes' : 'Auto-sells') : 'Targets';
  if (all.some((p) => p.guardsRead !== 'known') || figures.some((x) => x === null)) return { sum: null, words: `${capPlural} not known` };
  if (!whole.length) return { sum: null, words: what === 'stop' && all.some((p) => p.fired) ? `No ${noun} to count on` : `No ${noun}` };
  return {
    sum: (figures as Dec[]).reduce((a, b) => add(a, b)),
    words: stay
      ? `at ${whole.length === 1 ? `one ${noun}` : `${whole.length} ${noun}s`}, ${stay === 1 ? 'one stays' : `${stay} stay`} open`
      : `at every ${noun}`,
  };
};
export const allEnds = (all: readonly Position[]): readonly [AllEnd, AllEnd] => [endOf(all, 'stop'), endOf(all, 'target')];

export function AllEnds({ close }: { close(draft: Draft): void }): JSX.Element | null {
  const plug = usePlug();
  usePart(plug.positions, (all) => [all.length, ...allEnds(all).map((x) => (x.sum === null ? '' : cash(x.sum, true)) + x.words)].join('|'));
  const all = known(plug.positions.read()) ?? [];
  // One trade says all of this in its own row.
  if (all.length < 2) return null;
  return (
    <div className="together">
      {allEnds(all).map(({ sum, words }) => (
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
