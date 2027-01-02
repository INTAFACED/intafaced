/**
 * What became of one order, worked out once for every place that says it: the receipt in full and the small line after an order (`line.ts`). The answer of the
 * exchange is history; whether the trade is open and its stop stands comes from what the exchange lists since.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { answerTo } from '../../base/answer-to.ts';
import { cmp, isDec } from '../../base/dec.ts';
import { waitingSize } from '../../base/waiting-size.ts';
import { NOT_YET } from '../../base/known.ts';
import { draftExitSide } from '../../base/stop-words.ts';
import { begun } from '../../base/trail.ts';
import { sameTrail } from '../../base/trail-same.ts';
import type { Dec, Draft, Live, OrderRecord, Outcome, Plug, Position, Quote, Reviewed, Side } from '../../plug.ts';
import { useKept } from '../columns/kept.ts';
import { becameOf, madeBy, type Made } from '../columns/made.ts';
import { base, units, useFeed, val } from '../desk/core.tsx';
import { coverage, type Cover } from '../desk/protection.ts';
import { toldOf } from '../desk/told.ts';
import { cancelHeard, sentOf } from './sent.ts';

const NONE = { is: 'known', value: [], at: 0 } as const,
  /** Where the engine keeps no such list. One answer for good: a new one at every look would draw the page without end. */
  NORECORDS: NonNullable<Plug['records']> = { read: () => NONE, watch: () => () => {} };
const valid = (x: string): boolean => isDec(x) && cmp(x, '0') > 0;
type Accepted = Extract<Outcome, { result: 'accepted' }>;
/** What an exit is called while nobody has read what became of it. */
export const UNREAD = /^(Unknown|Check|Unconfirmed|Waiting)/;
/** So long an answer may be there before the account was read again. Whoever is still waiting then is told to look. */
export const READ_AGAIN_MS = 5000;
export type Part = NonNullable<Extract<Outcome, { result: 'accepted' }>['parts']>[number];
/** What an order did that leaves a position on its own side. */
const ENTERS: ReadonlySet<OrderRecord['did']> = new Set(['opened', 'added', 'turned']);
/** This position is the one the order filled into. One from before everything that was read has no beginning, and an order that added to it proves it. */
const startedBy = (pos: Position, fill: OrderRecord): boolean => (pos.openedAt === null ? fill.did === 'added' : pos.openedAt <= fill.at);
/** A changed stop is there once it is read at the price that was asked for, over the whole position. One at another price says nothing about it. */
function exitStands(d: Draft, asked: Dec | null | undefined, pos: Position, status: Cover, before: Side | undefined): boolean {
  if (d.do === 'protect' && d.stop === 'keep') return status.full || !!status.all;
  if (d.do !== 'protect' && (d.do !== 'flip' || !before || pos.side === before)) return false;
  // One that follows the price has moved on already, perhaps. It is there once it follows by what was asked for.
  if (d.do === 'protect' && d.trail) return status.full && sameTrail(pos.stop?.trail, d.trail);
  return status.full && !!status.trigger && !!asked && cmp(status.trigger, asked) === 0;
}
export interface Asked {
  readonly out: Outcome;
  readonly sealed: Reviewed;
  /** When it was sent. */ readonly since: number;
  /** When its answer came. Absent: just now. */ readonly heard?: number | undefined;
  /** Position side held before this order was sent, used before the post-order position is read (especially for flip and protect). */
  readonly beforeSide?: Side | undefined;
  readonly accountUnread?: boolean;
  /** Whose order it is, where that is known. */ readonly scope?: string | undefined;
}
export function useJudged(p: Plug, { out: answer, sealed, since, heard, beforeSide, accountUnread = false, scope }: Asked) {
  const positions = useFeed(accountUnread ? NOT_YET : p.positions),
    orders = useFeed(accountUnread ? NOT_YET : p.orders),
    holds = useFeed(p.holds);
  const d = begun(sealed.draft, sealed.preview),
    market = 'market' in d ? d.market : null;
  const told = val(useFeed(toldOf(p)));
  /** What became of a part that had no answer, by the name of its own press. */
  const endOf = (r: Part) => (r.state === 'unanswered' && !accountUnread ? answerTo(r.press, told) : undefined);
  const listed = useFeed(p.markets);
  const coinStop = d.do === 'protect' && val(listed)?.some((m) => m.id === market && m.kind === 'spot');
  // An execution is history. Its position and exits still need a current read.
  const [later, advance] = useState<Made['record']>(null);
  const [stood, stands] = useState<'open' | 'gone' | null>(null);
  /** When the account was first read without the part that filled. */ const [none, sees] = useState<number | null>(null);
  const over = stood === 'gone';
  // A resting limit can fill after the acknowledgement. Only its own execution record can advance the receipt.
  // A position alone might be from another order, and an attached exit has its own fills.
  const records = useFeed(accountUnread ? NOT_YET : (p.records ?? NORECORDS));
  const made = madeBy(val(records) ?? null, answer);
  const record = made.record;
  let closedByExit = false;
  if (
    !over &&
    answer.result === 'accepted' &&
    d.do === 'open' &&
    records.is === 'known' &&
    records.at >= since &&
    record &&
    record.market === d.market &&
    record.side === (d.side === 'long' ? 'buy' : 'sell') &&
    !record.asked?.closesOnly &&
    record.did &&
    sealed.preview.size &&
    cmp(record.size, sealed.preview.size) <= 0
  ) {
    // The whole trade can fit between position reads. While the entry can still fill, even a close can be followed by another opening.
    closedByExit =
      (record.did === 'opened' || record.did === 'added') &&
      record.state !== 'waits' &&
      cmp(record.size, sealed.preview.size) === 0 &&
      records.value.some(
        (exit) =>
          exit.did === 'closed' &&
          exit.market === record.market &&
          exit.side !== record.side &&
          exit.asked?.closesOnly &&
          exit.asked.trigger &&
          exit.at >= record.at &&
          answer.orders.some((id) => id.toLowerCase() === exit.id.toLowerCase()),
      );
    // The first look for the stop can fail. The order's own fill then dates the read that has to show it: an older one can lack what was added.
    const unseen = !later && !answer.protected && ENTERS.has(record.did) && cmp(record.size, answer.filled) === 0;
    if (closedByExit || unseen || (d.kind === 'limit' && cmp(record.size, later?.size ?? answer.filled) > 0)) advance(record);
  }
  const fresh = positions.is === 'known' && positions.at >= since && (!later || positions.at >= later.at);
  const pos = fresh && !over ? positions.value.find((r) => r.market === market) : null;
  // A partial fill can be stopped out and the rest open a new position. Only follow a disappearance after the full entry.
  const complete =
    d.do !== 'open' ||
    d.kind !== 'limit' ||
    (answer.result === 'accepted' && sealed.preview.size && cmp(later?.size ?? answer.filled, sealed.preview.size) === 0);
  // After a close one look without the position proves nothing: it may be listed again. What is left of it has its own evidence, in `Rest`.
  if (closedByExit || (fresh && !pos && stood === 'open' && d.do !== 'close')) stands('gone');
  // A reversal closes one position on its way: only the one on the other side is its own.
  else if (complete && pos && stood === null && !(d.do === 'flip' && pos.side === beforeSide)) stands('open');
  const staleSide = val(positions)?.find((r) => r.market === market)?.side;
  const receiptSide = coinStop
    ? ('coin' as const)
    : pos
      ? pos.side
      : draftExitSide(d, beforeSide ?? (fresh ? undefined : staleSide), false);
  const status = pos && (!later || (d.do === 'open' && pos.side === d.side)) ? coverage(pos) : null;
  const accepted = answer.result === 'accepted',
    /** The stop this order itself brings. What waits has no other one: the stop of the open trade is gone once it fired, and the order still fills. */
    ownStop =
      accepted && (d.do === 'open' || d.do === 'ladder' || d.do === 'protect')
        ? valid(d.stop)
          ? d.stop
          : sealed.preview.cover?.taken
            ? sealed.preview.cover.stop
            : null
        : null,
    /** The stop that has to stand on the open trade afterwards: its own, or the one that was there before. */
    asked =
      ownStop ??
      (accepted && (d.do === 'open' || d.do === 'ladder' || d.do === 'protect' || d.do === 'flip') ? sealed.preview.exits?.stop : null);
  const out =
    later && answer.result === 'accepted' && d.do === 'open'
      ? {
          ...answer,
          filled: later.size,
          price: later.price,
          protected: !!pos && pos.side === d.side && startedBy(pos, later) && !!(status?.full || status?.all),
        }
      : answer.result === 'accepted' && !answer.protected && pos && status && exitStands(d, asked, pos, status, beforeSide)
        ? { ...answer, protected: true }
        : answer;
  const watch = out.result === 'accepted' && out.protected && (status?.full || status?.all) ? market : null;
  const quote = useFeed(useMemo<Live<Quote>>(() => (watch ? p.quote(watch) : NOT_YET), [p, watch]));
  // The answer is there before the account was read again. For a moment that is no alarm: nothing is said about the stop until it was read.
  const [early, waits] = useState(() => heard === undefined || Date.now() - heard < READ_AGAIN_MS);
  useEffect(() => {
    const t = setTimeout(() => waits(false), heard === undefined ? READ_AGAIN_MS : Math.max(0, heard + READ_AGAIN_MS - Date.now()));
    return () => clearTimeout(t);
  }, [heard]);
  const covers = !!(status?.full || status?.all);
  /** The account as it stood when the answer came. An entry and its stop can be two orders, and this may have been read between them. */
  const before = useKept([answer], () => (positions.is === 'known' ? positions.at : 0)),
    between =
      early &&
      since > 0 &&
      out.result === 'accepted' &&
      out.protected &&
      !!status?.none &&
      positions.is === 'known' &&
      positions.at <= before;
  const reads = early && (!status || between || UNREAD.test(status.status) || (covers && out.result === 'accepted' && !out.protected));
  const all = {
    d,
    market,
    listed,
    coinStop,
    records,
    made,
    endOf,
    positions,
    orders,
    over,
    fresh,
    pos,
    receiptSide,
    status,
    ownStop,
    asked,
    early,
    covers,
    between,
    reads,
  };
  // Their own cancel leaves the list of what was sent after a few seconds, and what it did stays true.
  const sent = useSyncExternalStore(sentOf(p).watch, sentOf(p).read).all,
    [cancelAt, cancels] = useState<number | null>(null),
    cancelNow = out.result === 'accepted' ? cancelHeard(sent, { orders: out.orders, market, since, scope }) : null;
  if (cancelAt === null && cancelNow !== null) cancels(cancelNow);
  /** An order that waited leaves the list before anybody hears why: its fill, or the answer to a cancel, can come a moment later. */
  const [place, moves] = useState<'never' | 'waits' | 'left' | 'over'>('never');
  useEffect(() => {
    if (place !== 'left') return;
    const t = setTimeout(() => moves('over'), READ_AGAIN_MS);
    return () => clearTimeout(t);
  }, [place]);
  if (out.result !== 'accepted') return { ...all, is: 'no' as const, out };
  const filled = cmp(out.filled, '0') > 0,
    requested = sealed.preview.size;
  const partial = filled && (d.do === 'open' || d.do === 'close') && requested && cmp(out.filled, requested) < 0;
  const rest =
    orders.is === 'known' &&
    orders.at >= since &&
    orders.value.find(
      (o) =>
        out.orders.includes(o.id) &&
        o.market === market &&
        !o.waitsFor &&
        o.role !== 'stop' &&
        o.role !== 'target' &&
        cmp(waitingSize(o), '0') > 0,
    );
  if (rest && place !== 'waits') moves('waits');
  else if (!rest && place === 'waits' && orders.is === 'known') moves('left');
  const looks = early || place === 'left';
  /**
   * An order that filled nothing and is cancelled. `own`: they did it themselves, and the exchange says that nothing filled before. `reads`: they did, and it
   * hasn't said that yet. `ended`: the exchange lists it as cancelled, and this page knows of no cancel of theirs.
   */
  const end = made.record?.state,
    // What the exchange lists as waiting is waiting, whatever was sent here.
    cancelled =
      filled || rest
        ? null
        : end === 'cancelled'
          ? cancelAt !== null && !made.record?.why
            ? ('own' as const)
            : ('ended' as const)
          : cancelAt === null || (end && end !== 'waits')
            ? null
            : !p.records || (records.is === 'known' && records.at >= cancelAt + READ_AGAIN_MS)
              ? ('own' as const)
              : ('reads' as const);
  const waitingStop =
    rest && orders.is === 'known' && orders.value.some((o) => o.market === rest.market && o.role === 'stop' && o.waitsFor === rest.id);
  /**
   * What filled is closed again, and the rest still waits with its stop behind it. Or a reversal closed the old position and nothing is open now. Never
   * kept: a new position can still show. The first look at the account may have left before the fill, or between the two orders of a reversal, so one look
   * without a position says nothing yet: a later one has to say the same.
   */
  const empty = fresh && !pos && (d.do === 'flip' || (partial && d.do === 'open' && !!rest && !!waitingStop)) ? positions.at : null;
  if (empty === null ? none !== null : none === null || empty < none) sees(empty);
  const twice = !reads && empty !== null && none !== null && empty > none;
  const ended = twice && d.do === 'open',
    /** Nothing is open after the reversal, so there is no stop to speak of. */ nothing = twice && d.do === 'flip';
  /** What the close did. A position that isn't in the list, or still is, may have been read before it. */
  const became = filled ? becameOf(d, out, made.record, undefined) : null;
  /** Something of the trade went and the rest is still there, or nobody knows that yet: then the receipt is about both. */
  const less = d.do === 'close' && filled && !!market && became !== 'closed';
  const waiting = d.do === 'open' && !filled,
    failed = out.parts?.some((r) => r.state !== 'done');
  const flat =
    fresh &&
    positions.value.length === 0 &&
    orders.is === 'known' &&
    orders.at >= since &&
    !orders.value.length &&
    holds.is === 'known' &&
    !holds.value.length;
  const title = failed
    ? 'Check each result'
    : cancelled === 'own' || cancelled === 'ended'
      ? 'Order cancelled'
      : partial
        ? 'Partially filled'
        : d.do === 'open'
          ? filled
            ? 'Order filled'
            : rest
              ? d.when
                ? 'Stop entry placed · Waiting for trigger'
                : 'Order placed · Waiting to fill'
              : looks
                ? 'Checking fill…'
                : 'Can’t confirm the fill yet. Check open orders.'
          : d.do === 'close'
            ? filled
              ? became === 'closed'
                ? 'Position closed'
                : became === 'smaller'
                  ? 'Position reduced'
                  : 'Close filled'
              : 'Close order accepted'
            : d.do === 'close all'
              ? flat
                ? 'No open positions or orders'
                : 'Check remaining positions'
              : d.do === 'protect'
                ? coinStop
                  ? d.stop === 'none'
                    ? 'Stop removal accepted'
                    : 'Stop change accepted'
                  : (fresh && pos) || reads
                    ? 'Exit change accepted'
                    : 'Check exits'
                : d.do === 'cancel'
                  ? 'Cancellation accepted'
                  : d.do === 'withdraw'
                    ? 'Withdrawal accepted'
                    : d.do === 'flip'
                      ? pos
                        ? (pos.side === 'long' ? 'Long ' : 'Short ') + units(pos.size) + ' ' + base(pos.market) + ' open'
                        : reads
                          ? 'Change accepted'
                          : 'Check positions'
                      : 'Change accepted';
  // A mark at a trigger can arrive before the account reflects the fill.
  const live = quote.is === 'known' && quote.at >= since ? quote.value.mark : null;
  const reached = (trigger: string) =>
    !!pos && [pos.mark, live].some((mark) => !!mark && cmp(mark, trigger) * (pos.side === 'long' ? 1 : -1) <= 0);
  const checking = status?.trigger
    ? reached(status.trigger)
    : status?.all && pos?.guards?.some((g) => g.kind === 'stop' && g.state === 'armed' && reached(g.trigger));
  const checked = out.protected && status?.full,
    parted = out.protected && status?.all;
  const missing =
    (((d.do === 'open' || d.do === 'ladder') && filled) || (d.do === 'protect' && !coinStop) || d.do === 'flip') &&
    !checked &&
    !parted &&
    sealed.preview.effect !== 'closes';
  return {
    ...all,
    is: 'yes' as const,
    out: out as Accepted,
    filled,
    requested,
    partial,
    rest,
    looks,
    cancelled,
    waitingStop,
    ended,
    nothing,
    became,
    less,
    waiting,
    failed,
    flat,
    title,
    checking,
    checked,
    parted,
    missing,
  };
}
export type Judged = ReturnType<typeof useJudged>;
/** A cancel took a stop along that nobody meant to lose: the trade whose stop it was, and what was said about it. */
export function bareAfter(j: Judged, brought: readonly { market: string; stop: string }[]) {
  const { positions, fresh, d } = j;
  if (j.is === 'no' || d.do !== 'cancel' || !fresh || positions.is !== 'known') return null;
  return (
    brought.flatMap((b) => {
      const mine = positions.value.find((r) => r.market === b.market),
        part = j.out.parts?.find((r) => r.market === b.market && r.state !== 'done'),
        cov = mine ? coverage(mine) : null;
      return part && mine && cov && (cov.none || cov.status.startsWith('Lost ')) ? [{ mine, stop: b.stop, words: part.words }] : [];
    })[0] ?? null
  );
}
