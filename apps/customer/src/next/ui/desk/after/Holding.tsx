// Funding as time and money: "in 23 min you pay $1.20". The rate and this week's sum stand behind it.
import { useId, useMemo, useRef, type ReactNode } from 'react';
import type { Market, Position } from '../../../plug';
import type { Activity } from '../../../plug/money';
import { cmp, isZero, neg } from '../../../base/dec';
import { boxOf, roomOf } from '../../../base/size';
import { cash, Pair, pct, tone, useFeed, useNow, usePlug, usePosition, useQuote, val } from '../core';
import { PENDING } from '../../columns/pending.ts';
import { nothing } from './memory';

const WEEK = 7 * 86_400_000,
  HOUR = 3_600_000;
export function until(at: number, now: number) {
  const s = Math.max(0, Math.ceil((at - now) / 1000));
  return s < 60 ? s + ' s' : s < 3_600 ? Math.ceil(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.ceil((s % 3600) / 60) + ' min';
}
/** A cent is the smallest word for money here: "$0.00" would say that nothing is due. */
const least = (amount: string) => (cmp(amount, '0.01') < 0 ? '<$0.01' : cash(amount));
const pays = (amount: string) =>
  cmp(amount, '0') < 0 ? 'You pay ' + least(neg(amount)) : cmp(amount, '0') > 0 ? 'You get ' + least(amount) : 'Nothing due';
/** The one clock of the desk. */
export function Until({ at }: { at: number }) {
  const now = useNow(at - Date.now() < 70_000 ? 1_000 : 10_000);
  return <>{until(at, now)}</>;
}
function useWeek(market: string) {
  const p = usePlug(),
    from = useMemo(() => Math.floor(Date.now() / HOUR) * HOUR - WEEK, []);
  return val(useFeed<Activity | null>(useMemo(() => p.money?.activity({ from, market, what: 'funding' }) ?? nothing, [p, from, market])))
    ?.sums;
}
/** In the market's head. */
export function NextFunding({ m }: { m: Market }) {
  const quote = useQuote(m.id),
    funding = val(quote)?.funding,
    pos = usePosition(m.id),
    carry = pos?.carry;
  if (!funding) return null;
  return (
    <Behind
      face={
        <>
          <small>
            Funding
            {quote.is === 'known' && (
              <>
                {' '}
                · <Until at={carry?.next ?? funding.next} />
              </>
            )}
          </small>
          <b className={carry ? tone(carry.amount) : ''}>{carry ? pays(carry.amount) : pct(funding.rate, 4)}</b>
        </>
      }
    >
      <Pair name={cmp(funding.rate, '0') < 0 ? 'Shorts pay longs' : 'Longs pay shorts'}>
        {pct(funding.rate, 4)} / {funding.everyHours}h
      </Pair>
      {pos && <HoldingCost r={pos} />}
    </Behind>
  );
}
/** A figure with more behind it: the same light panel as everywhere, opened by a press and closed by Escape. */
function Behind({ face, children }: { face: ReactNode; children: ReactNode }) {
  const id = useId(),
    panel = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        className="stat stat3 nextFunding"
        popoverTarget={id}
        onClick={(e) => {
          const r = boxOf(e.currentTarget),
            el = panel.current!;
          el.style.left = Math.max(4, Math.min(r.x - 8, roomOf(el.ownerDocument.defaultView!).w - 240)) + 'px';
          el.style.top = r.bottom + 6 + 'px';
        }}
      >
        {face}
      </button>
      <div className="floating fundingBehind" popover="auto" ref={panel} id={id}>
        {children}
      </div>
    </>
  );
}
export function HoldingCost({ r }: { r: Position }) {
  const sums = useWeek(r.market),
    week = sums?.funding;
  return (
    <>
      {r.carry && (
        <>
          <Pair
            name={
              <>
                Funding · <Until at={r.carry.next} />
              </>
            }
          >
            <span className={tone(r.carry.amount)}>{cash(r.carry.amount, true)}</span>
          </Pair>
          <Pair name="24h at this rate">
            <span className={tone(r.carry.day)}>{cash(r.carry.day, true)}</span>
          </Pair>
        </>
      )}
      {week != null && (
        <Pair name="Funding, past 7 days">
          {sums?.pending && isZero(week) ? null : <span className={tone(week)}>{cash(week, true)}</span>}
          {sums?.pending ? <small className="muted"> {PENDING}</small> : null}
        </Pair>
      )}
    </>
  );
}
