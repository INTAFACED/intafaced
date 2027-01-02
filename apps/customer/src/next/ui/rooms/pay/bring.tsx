/** The way to money where the wallet is empty: how much of what lies in Spending or in trading comes here, what that costs and when it is here, all of it said before anything is agreed to. */
import { canGo } from '../../../base/can-go.ts';
import { WhichNumber } from '../../columns/which-number.tsx';
import { noBetter, noLess } from '../../../base/cents.ts';
import { NOT_YET } from '../../../base/known.ts';
import { known, useLive, useNow } from '../../../base/use-live.ts';
import { useEffect, useRef, useState, type JSX } from 'react';
import { add, cmp, isDec, isZero, max, sub } from '../../../base/dec.ts';
import type { Dec, Plug } from '../../../plug.ts';
import type { Move, Way } from '../../../plug/money.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { useNumber } from '../../columns/number.ts';
import { sumIn } from '../../columns/outcome.ts';
import type { Page } from '../../columns/trail.ts';
import { SOURCES, comes, useComing } from '../../pay/acts.ts';
import { short } from '../../pay/words.ts';
import type { From } from './pay-from.tsx';

export interface Source {
  readonly from: 'spending' | 'trading';
  readonly name: string;
  readonly most: Dec;
  readonly fee: Dec;
}
/** Where dollars can come from now, the one without a fee first, all of it in whole cents: never more than lies there, and never less than it costs. Null: from nowhere, or nobody can say what it costs. */
export function sourceOf(ways: readonly Way[] | null): Source | null {
  for (const [from, name] of SOURCES) {
    const way = ways?.find((one) => one.from === from && one.to === 'wallet' && one.asset === 'USDC');
    if (way && !way.off && way.most !== null && way.fee !== null && cmp(noBetter(canGo(way) ?? '0'), noLess(way.fee)) > 0)
      return { from, name, most: noBetter(canGo(way) ?? '0'), fee: noLess(way.fee) };
  }
  return null;
}
/** What leaves so that just this much arrives: the fee goes on top, and nobody finds less in the wallet than they typed. */
export const leavesFor = (arrives: Dec, { fee }: Pick<Source, 'fee'>): Dec => add(arrives, fee);
export const lands = ({ most, fee }: Source): Dec => sub(most, fee);
const FEW = ['50', '100', '500'] as const;
const inTime = (seconds: number): string => (seconds < 90 ? `in about ${seconds} seconds` : `in about ${Math.round(seconds / 60)} minutes`);

/** What a shop's bill lacks in the wallet or in Spending, and the move from Trading that brings just that, its fee on top. */
export interface TopUp {
  /** On its way already, so nobody brings it twice. */ readonly coming: Move | undefined;
  /** It came or came back, and the bill was last read before that: what it lacks is no longer known, so nothing is offered for it. */
  readonly settling: boolean;
  /** `less`: Trading is known to have too little. `why`: it can't be moved or can't be read, in a sentence. Null: it is still being read. */
  readonly move: { readonly leaves: Dec; readonly fee: Dec } | 'less' | { readonly why: string } | null;
  /** With `less`: what would have to leave Trading, its fee in it, and what can leave. So much a loan has to bring. */
  readonly less: { readonly leaves: Dec; readonly fee: Dec; readonly has: Dec } | null;
  /** The same move with enough for the next bills too. Null: that much isn't free in Trading, or nobody can say so. */
  readonly more: More | null;
}
/** `leaves` Trading, `arrives`, and `left` of it is still there after the bill. */
export interface More {
  readonly leaves: Dec;
  readonly arrives: Dec;
  readonly left: Dec;
}
/** The fee and the minute are the same for any amount, so a small bill may bring this much at once. */
const ROUND = '50';
/** Only a bill that fits into it twice: otherwise it wouldn't last for the next one. */
const SMALL = '25';
/** A coin that is withdrawn to the wallet is a move from there too, and no dollars for a bill. */
const isOut = (m: Move, into: From): boolean =>
  m.asset === 'USDC' &&
  m.from.where === 'trading' &&
  m.to.where === into &&
  (m.state === 'moving' || m.state === 'asking' || m.state === 'needs you');
/** What their safe money still lacks outside Trading. Null: nobody can say. */
function useSafeLacks({ safeMoney }: Plug): Dec | null {
  const now = known(useLive(safeMoney?.status ?? NOT_YET));
  if (!safeMoney) return '0';
  if (!now || now.coming || now.unknownReason) return null;
  return now.target === null ? '0' : now.shortfall;
}
/** `landed`: what came from Trading is there now (`arrived`), or is back. `readAt`: when `lacks` was last read. `into`: what the bill is paid with. */
export function useTopUp(lacks: Dec | null, readAt: number | null, into: From, landed: (arrived: boolean) => void): TopUp {
  const moved = (amount: Dec) => ({ do: 'move', asset: 'USDC', amount, from: 'trading', to: into }) as const;
  const plug = usePlug(),
    { money } = plug,
    moves = useLive(money?.moves ?? NOT_YET),
    list = known(moves),
    coming = list?.find((one) => isOut(one, into)),
    [last, follow] = useState<{ readonly id: string; readonly goneAt: number | null } | null>(null),
    tell = useRef(landed);
  const ways = useLive(money?.ways ?? NOT_YET);
  const safe = useSafeLacks(plug);
  // What open trades need is asked below, and nobody reads it as long as nobody listens.
  useLive<unknown>(plug.spend?.trading ?? NOT_YET);
  // A preview tells nobody when what it waits for was read, so it is asked again.
  useNow();
  useEffect(() => {
    tell.current = landed;
  });
  const id = coming?.id,
    isRead = list !== null;
  useEffect(() => {
    if (id) follow((was) => (was?.id === id && was.goneAt === null ? was : { id, goneAt: null }));
    else if (isRead && last?.goneAt === null) {
      follow({ ...last, goneAt: Date.now() });
      tell.current(list.some((one) => one.id === last.id && one.state === 'arrived'));
    }
  }, [id, isRead, last, list]);
  const settling = !coming && last !== null && (last.goneAt === null || readAt === null || readAt < last.goneAt),
    none = { coming, settling, more: null, less: null };
  // One move for one bill: while one is out, neither amount is there to press.
  if (lacks === null || !money || coming || settling || ways.is === 'loading' || moves.is === 'loading') return { ...none, move: null };
  // Without that list nobody knows whether it was brought already.
  if (!isRead)
    return { ...none, move: { why: 'Your transfers can’t be read right now, so money may already be on its way. Keep this page open.' } };
  const way = money.preview(moved(lacks)).way,
    fee = noLess(way?.fee ?? '0'),
    leaves = leavesFor(noLess(lacks), { fee });
  // It can't leave for a reason that more dollars there wouldn't take away.
  if (way?.off && (way.off.closed || (way.most !== null && cmp(way.most, way.least ?? '0') > 0)))
    return { ...none, move: { why: way.off.words } };
  if (way && way.fee !== null && way.most !== null && cmp(leaves, way.most) > 0)
    return { ...none, move: 'less', less: { leaves, fee, has: max('0', noBetter(way.most)) } };
  const stop = money.preview(moved(leaves)).problems.find((one) => one.weight === 'stops');
  if (stop) return { ...none, move: stop.reading ? null : { why: stop.words } };
  const round = leavesFor(ROUND, { fee }),
    isFree =
      cmp(lacks, SMALL) <= 0 &&
      safe !== null &&
      // Every open trade still reaches its stop without it.
      !!plug.spend?.mayLeave(add(round, safe)) &&
      !money.preview(moved(round)).problems.some((one) => one.weight === 'stops');
  return {
    ...none,
    move: { leaves, fee },
    more: isFree ? { leaves: round, arrives: ROUND, left: sub(ROUND, noLess(lacks)) } : null,
  };
}
/** The form of that move, with the amount in it. */
export const topUpPage = (amount: Dec, into: From): Page => ({ k: 'shift', from: 'trading', to: into, amount });

export const useSource = (plug: Plug): Source | null => sourceOf(useKnown(plug.money?.ways));
/** `needs`: what is missing for the payment it stands under, so that much stands in the form at first. */
export function Bring({ goes, needs }: { goes(page: Page): void; needs?: Dec }): JSX.Element | null {
  const plug = usePlug(),
    coming = useComing(),
    source = useSource(plug);
  if (coming)
    return (
      <div className="py-bring">
        <p role="status">{comes(coming)}</p>
        <button type="button" className="press quiet" onClick={() => goes({ k: 'move', id: coming.id })}>
          View transfer
        </button>
      </div>
    );
  return source && plug.money ? (
    <Much
      key={`${source.from} ${needs ?? ''}`}
      source={source}
      preview={plug.money.preview}
      goes={goes}
      needs={needs ? noLess(needs) : null}
    />
  ) : null;
}
function Much({
  source,
  preview,
  goes,
  needs,
}: {
  source: Source;
  preview: NonNullable<Plug['money']>['preview'];
  goes(page: Page): void;
  needs: Dec | null;
}): JSX.Element {
  const whole = lands(source),
    few = FEW.filter((one) => cmp(one, whole) < 0),
    [text, type] = useState<string>(needs && cmp(needs, whole) <= 0 ? needs : few.includes('100') ? '100' : (few[0] ?? whole)),
    field = useNumber(text, type, { group: true, counts: 'dollars' }),
    arrives = isDec(text) && !isZero(text) ? text : null,
    draft =
      arrives === null
        ? null
        : ({ do: 'move', asset: 'USDC', amount: leavesFor(arrives, source), from: source.from, to: 'wallet' } as const),
    seen = draft ? preview(draft) : null,
    stops = seen?.problems.find((one) => one.weight === 'stops')?.words ?? null,
    isFree = isZero(source.fee);
  return (
    <div className="py-bring">
      <h3>
        {source.name} · {cash(source.most)} available
      </h3>
      <div className="py-sum">
        <label>
          <em>$</em>
          <input
            inputMode="decimal"
            autoComplete="off"
            aria-label="Amount to receive in your wallet"
            placeholder="0"
            value={field.value}
            onChange={field.onChange}
            onBlur={field.left}
          />
        </label>
        <WhichNumber value={text} pick={type} unit="$" />
        <div className="chips" role="group" aria-label="Quick amounts">
          {few.map((one) => (
            <button key={one} type="button" aria-pressed={text === one} onClick={() => type(one)}>
              {short(one)}
            </button>
          ))}
          <button type="button" aria-pressed={text === whole} onClick={() => type(whole)}>
            All
          </button>
        </div>
      </div>
      {draft && seen ? (
        <p className={stops ? 'rk-warn' : 'rk-note'} aria-live="polite">
          {stops ??
            `You receive ${cash(arrives)}${seen.takes === null ? '' : ` ${inTime(seen.takes)}`}. ${
              isFree ? 'No fee.' : `${cash(draft.amount)} leaves ${source.name}, including a ${sumIn('USDC', source.fee)} fee.`
            }${seen.risk?.after ? ' Less margin for open positions. Review the change before confirming.' : ''}`}
        </p>
      ) : (
        <p className="rk-note">Enter the amount to receive.</p>
      )}
      <button
        type="button"
        className="press"
        disabled={!draft || !!stops}
        onClick={() => {
          if (draft) goes({ k: 'suremoney', draft });
        }}
      >
        {arrives ? `Review ${short(arrives)} transfer` : 'Review transfer'}
      </button>
    </div>
  );
}
