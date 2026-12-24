import { useCallback, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { Button } from '@intafaced/ui/lit';
import { fmtPrice, UNKNOWN } from '../../../../data';
import { dec, str, sub } from '../../../../data/decimal';
import { displayAmount, displayCents } from '../../../../shared/money';
import { useTimeout, useWhenSet } from '../../../../shared/outside';
import type { ProtectionView, VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import { useSendReview } from '../../venue/use-send-review';
import { keysBlocked } from '../perps/desk-keys';
import { usePanelRows } from '../perps/panel-market';
import { useSummit } from '../summit/summit-context';
import { movedOrder, withAcceptedMoves } from './accepted-moves';
import { useAtMarks } from './at-mark';
import { useBalance } from './desk-view';
import { closableSize, feeBasis, lateStop, netAt, restingExits } from './exit-figures';
import { ExitLineReview, type ExitReview } from './ExitLineReview';
import { exitLinesCopy } from './exit-lines-copy';
import { lostStop } from './lost-stop';
import { showPickedStop } from './picked-stop';
import { rowStopCopy } from './row-stop-copy';
import {
  atDistance,
  beyondPrice,
  canLoseMore,
  droppedBy,
  entryStop,
  nearestFirst,
  openingStopPrice,
  stepOf,
  stepped,
  type PickedStop,
} from './row-stop';
import { signedText } from './signed';
import { distanceWhenSet } from './stop-distance';
import { useExitFacts, type ExitDraft } from './use-exit-facts';
import { useExitSend } from './use-exit-send';
import { OldExitKey } from './use-old-exit';

type Held = { readonly stop: PickedStop; readonly cameFrom: string | null };

const ROW = 'tbody tr[data-symbol]';
const CONTROL = 'a, button, input, select, textarea, label';
const GOOD_NEWS_MS = 6_000;
const NO_POSITIONS: readonly VenuePosition[] = [];
const HUNDRED = dec('100')!;

export interface RowStopReads {
  readonly positions: readonly VenuePosition[] | null;
  readonly resting: readonly VenueOrder[] | null;
  readonly fills: readonly VenueFill[] | null;
  readonly protections: readonly ProtectionView[] | null;
}

/** Moves a position's stop from its own row by keyboard: S picks it up, the arrows move it, and one review sends it. */
export function useRowStop({
  owner,
  reads: { positions, resting, fills, protections },
  perps,
  status,
  onDone,
  headAt,
}: {
  owner: string;
  reads: RowStopReads;
  perps: readonly VenueMarket[];
  status: Pick<VenueUp, 'builder'>;
  onDone: () => void;
  headAt: HTMLElement | null;
}) {
  const { t } = rowStopCopy.useCopy();
  const x = exitLinesCopy.useCopy().t;
  const shown = useBalance();
  const onDesk = useAppProduct() === 'desktop' && useSummit();
  const chart = usePanelRows();
  const by = useId();
  const table = useRef<HTMLElement | null>(null);
  const holdTable = useCallback(
    (el: HTMLElement | null) => {
      table.current = el;
      return () => showPickedStop(by, null);
    },
    [by],
  );
  const [held, setHeld] = useState<Held | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);

  const orders = resting && withAcceptedMoves(resting);
  const marketOf = (symbol: string) => perps.find((one) => one.symbol === symbol) ?? null;
  const positionOf = (symbol: string) => positions?.find((one) => one.symbol === symbol && (dec(one.size) ?? 0n) > 0n) ?? null;

  const last = held ? positionOf(held.stop.symbol) : null;
  const [position = null] = useAtMarks(last ? [last] : NO_POSITIONS);
  const market = held && marketOf(held.stop.symbol);
  const order = held && last && orders ? orderOf(held.stop, last, orders) : null;
  const picked: PickedStop | null = held && (order?.venueClientOrderId ? { ...held.stop, orderId: order.venueClientOrderId } : held.stop);
  const tick = market?.tickSize;

  const put = (next: Held | null) => {
    setHeld(next);
    showPickedStop(by, next?.stop ?? null);
  };
  const words = (symbol: string) => ({ symbol: deskName(marketOf(symbol)?.baseAsset ?? symbol) });
  const rowOf = (symbol: string) => table.current?.querySelector<HTMLElement>(`${ROW}[data-symbol="${CSS.escape(symbol)}"]`);

  const facts = useExitFacts(owner, { tickSize: tick, lotSize: market?.lotSize });
  const sent = useExitSend(owner, orders, onDone);
  const review = useSendReview<ExitDraft, ExitReview>({
    scope: `row-stop:${owner}`,
    read: facts.read,
    check: facts.check,
    send: async (reviewed) => {
      if (picked) showPickedStop(by, picked, true);
      try {
        await sent.send(reviewed);
      } finally {
        put(null);
      }
    },
    noAnswer: x('Line not read'),
  });
  const sending = review.stage === 'sending';
  const busy = review.stage !== 'idle' || review.shown !== null;

  const why = picked && !sending ? droppedBy(picked, { positions, resting: orders, fills, protections }) : null;
  useWhenSet(why, (reason) => {
    if (!picked) return;
    review.close();
    put(null);
    setSaid(t(`Dropped ${reason}`, { ...words(picked.symbol), price: displayAmount(picked.from ?? picked.to) }));
  });

  useWhenSet(held?.stop.symbol ?? null, (symbol) => rowOf(symbol)?.scrollIntoView?.({ block: 'nearest' }));

  const netOf = (at: VenuePosition, price: string | null, rests: VenueOrder | null) => {
    const size = closableSize(rests, at);
    if (price === null || size === null || fills === null) return null;
    return netAt(at, price, feeBasis(at, fills, marketOf(at.symbol) ?? undefined, status), { size, before: '0' });
  };
  const basis = position && fills ? feeBasis(position, fills, market ?? undefined, status) : null;
  const entry = position && tick ? entryStop(position, basis, tick) : null;
  const distance = position && picked ? distanceWhenSet(owner, position, picked.from) : null;
  const again = position && tick ? atDistance(position, distance, tick) : null;
  const wider = position !== null && picked !== null && canLoseMore(position, picked.from, picked.to);
  const passed = position !== null && picked !== null && beyondPrice(position, picked.to) !== false;
  const moved = picked !== null && picked.from !== picked.to;

  const moveTo = (to: string | null) => {
    if (!held || busy || to === null) return;
    setAsked(false);
    if (review.problem) review.close();
    put({ ...held, stop: { ...held.stop, to } });
  };

  function pickUp(symbol: string) {
    const at = positionOf(symbol);
    const listed = marketOf(symbol);
    clear();
    setAsked(false);
    if (!at) return;
    if (!listed) return setSaid(t('Not listed', words(symbol)));
    if (!orders) return setSaid(t('Not readable', words(symbol)));
    const stops = nearestFirst(at, restingExits(at, orders, 'stop_loss'));
    const rests = stops.find((one) => !!one.venueClientOrderId) ?? null;
    const engine = protections?.some(
      (one) => one.symbol === symbol && one.role === 'stop_loss' && one.restsOn === 'engine' && one.status === 'armed',
    );
    if (!rests && (stops.length > 0 || engine)) return setSaid(t('Set elsewhere', words(symbol)));
    const from = rests?.trigger?.price ?? null;
    const lost = rests ? null : lostStop(at, protections, fills, orders);
    const was = lost ? (lost.currentTrigger ?? lost.triggerPrice) : null;
    const to = from ?? (was !== null && beyondPrice(at, was) === false ? was : openingStopPrice(at, listed.tickSize));
    if (to === null) return setSaid(t('No price', words(symbol)));
    put({
      stop: { owner, symbol, side: at.side, orderId: rests?.venueClientOrderId ?? null, from, to },
      cameFrom: chart && chart.market !== symbol ? chart.market : null,
    });
    if (chart?.pick && chart.market !== symbol) chart.pick(symbol);
    rowOf(symbol)?.focus();
  }

  function putBack() {
    if (!held || sending) return;
    const { stop, cameFrom } = held;
    rowOf(stop.symbol)?.focus();
    review.close();
    put(null);
    if (cameFrom && chart?.pick && chart.market === stop.symbol) chart.pick(cameFrom);
  }

  function ask(allowed: boolean) {
    if (!picked || busy || !moved || passed) return;
    if (wider && !allowed) return setAsked(true);
    const { symbol, to, orderId } = picked;
    void review.open({ symbol, kind: orderId === null ? 'entry' : 'stop', to, venueClientOrderId: orderId });
  }

  function onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
    if (!onDesk || !(event.target instanceof HTMLElement)) return;
    const row = event.target.closest<HTMLElement>(ROW);
    if (!row || event.altKey || keysBlocked(event.nativeEvent, document)) return;
    const take = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const symbol = row.dataset.symbol!;
    const onRow = event.target === row;
    if (!held) {
      if (event.code === 'Escape') clear();
      if (!onRow || event.shiftKey || event.code !== 'KeyS' || !row.matches(':focus-visible, [data-selected]')) return;
      take();
      if (!event.repeat) pickUp(symbol);
      return;
    }
    if (symbol !== held.stop.symbol) {
      if (onRow && ['KeyS', 'Enter', 'Space'].includes(event.code)) take();
      return;
    }
    const act = {
      ArrowUp: () => position && tick && moveTo(stepped(position, held.stop.to, 'up', event.shiftKey, tick)),
      ArrowDown: () => position && tick && moveTo(stepped(position, held.stop.to, 'down', event.shiftKey, tick)),
      KeyS: () => moveTo(again),
      KeyE: () => entry?.ok && moveTo(entry.price),
      Escape: putBack,
      ...(onRow ? { Enter: () => ask(event.shiftKey), NumpadEnter: () => ask(event.shiftKey), Space: () => undefined } : {}),
    }[event.code];
    if (!act) return;
    take();
    if (!event.repeat) act();
  }

  function onMouseDownCapture(event: MouseEvent<HTMLElement>) {
    if (!held) return clear();
    if (!(event.target instanceof Element) || event.target.closest(CONTROL)) return;
    const row = event.target.closest<HTMLElement>(ROW);
    if (row && row.dataset.symbol !== held.stop.symbol) event.preventDefault();
  }

  const isPicked = (symbol: string) => picked?.symbol === symbol;
  const tipOf = (symbol: string) => (onDesk ? { title: t('Tip', words(symbol)), 'data-tip-keys': 'S' } : {});
  const price = (value: string) => shown(fmtPrice(value, tick ?? null));
  const money = (value: string | null) => {
    if (value === null) return UNKNOWN;
    const size = dec(value) ?? 0n;
    const whole = size >= HUNDRED || size <= -HUNDRED;
    return shown(signedText(fmtPrice(value, whole ? '1' : '0.01')));
  };

  function stopCell(): ReactNode {
    if (!picked) return null;
    return (
      <span className="pd-stop-to" data-testid="row-stop-price" data-to={picked.to}>
        {price(picked.to)}
      </span>
    );
  }

  function keysCell(): ReactNode {
    if (!picked || !position) return null;
    const of = words(picked.symbol);
    const to = netOf(position, picked.to, order);
    const both = { from: money(order && netOf(position, picked.from, order)), to: money(to) };
    return (
      <span className="pd-stop-keys">
        <span className="lt-num" data-testid="row-stop-result" data-net={to ?? ''}>
          {moved && order ? t('If hit from to', both) : t('If hit', both)}
        </span>
        <Button
          tone="secondary"
          busy={busy}
          disabled={!moved || passed}
          aria-keyshortcuts={wider ? 'Shift+Enter' : 'Enter'}
          onClick={() => ask(true)}
        >
          {t(wider ? 'Wider key' : 'Review key')}
        </Button>
        <span className="lit-sr" role="status">
          {t('Moving said', { ...of, price: displayAmount(picked.to), result: both.to })}
        </span>
      </span>
    );
  }

  function headOf({ symbol, from, to, orderId }: PickedStop): ReactNode {
    const of = words(symbol);
    const step = position && tick ? stepOf(position.markPrice, tick) : null;
    const liquidation = position?.liquidationPrice.known ? position.liquidationPrice.value : null;
    const warns = passed
      ? t('Price passed', { ...of, price: price(to) })
      : position && liquidation !== null && lateStop(position, to)
        ? t('Past liquidation', { ...of, price: price(liquidation) })
        : wider && asked
          ? t('Wider asks')
          : null;
    const key = (name: string, does: string) => (
      <span>
        <b>{name}</b> {does}
      </span>
    );
    return (
      <p className="pd-tabs-sum pd-stop-said" data-testid="row-stop-head">
        <span>
          <b>{t(orderId === null ? 'New stop of' : 'Stop of', of)}</b> {from === null || !moved ? '' : `${price(from)} → `}
          <b className="lt-num">{price(to)}</b>
        </span>
        {sending ? (
          <span role="status">{t(orderId === null ? 'Sending new' : 'Sending')}</span>
        ) : warns ? (
          <span className="pd-stop-none" role="alert">
            {warns}
          </span>
        ) : (
          <>
            {step === null ? null : key('↑ ↓', displayAmount(step))}
            {key('Shift', t('Big step'))}
            {entry?.ok ? key('E', t('Entry key')) : <span>{t(entry?.why === 'beyond' ? 'Entry beyond' : 'Entry unread')}</span>}
            {again === null || distance === null ? null : key('S', t('Distance key', { distance: displayAmount(distance) }))}
            {key('Esc', t('Undo key'))}
          </>
        )}
      </p>
    );
  }

  function noteHead(): ReactNode {
    const problem = review.shown ? null : review.problem;
    const text = problem ?? said ?? sent.note?.text;
    if (!text) return null;
    const good = !problem && !said && sent.note?.tone === 'good';
    const old = !problem && !said ? sent.note?.old : undefined;
    return (
      <p className={`lt-note ${good ? 'lt-note-good' : 'lt-note-bad'} pd-stop-said`} role="status" data-testid="row-stop-note">
        {text}
        {old ? <OldExitKey old={old} takeOff={sent.takeOldOff} /> : null}
      </p>
    );
  }
  const head = noteHead() ?? (picked && headOf(picked));
  const clear = () => {
    setSaid(null);
    if (!sent.waiting) sent.setNote(null);
  };
  useTimeout(clear, sent.note?.tone === 'good' && !held ? GOOD_NEWS_MS : null, sent.note);

  const reviewed = review.shown;
  const reviewedMarket = reviewed && marketOf(reviewed.position.symbol);
  const lose = reviewed?.order?.trigger ? loseMore(reviewed) : null;
  function loseMore({ position: at, order: rests, to }: ExitReview): string | null {
    const from = rests?.trigger?.price ?? null;
    if (!canLoseMore(at, from, to)) return null;
    const [was, now] = [dec(netOf(at, from, rests)), dec(netOf(at, to, rests))];
    if (was === null || now === null) return t('Lose more unread');
    return t('Lose more', { amount: shown(displayCents(str(sub(was, now)))), quote: marketOf(at.symbol)?.quoteAsset ?? '' });
  }
  const sheet =
    reviewed && reviewedMarket ? (
      <ExitLineReview
        owner={owner}
        review={review}
        shown={reviewed}
        market={reviewedMarket}
        figures={{ net: netOf(reviewed.position, reviewed.to, reviewed.order) }}
        warning={lose}
        byKeyboard
      />
    ) : null;

  return {
    picked,
    at: table,
    isPicked,
    tipOf,
    stopCell,
    keysCell,
    head: head && headAt ? createPortal(head, headAt) : null,
    sheet,
    table: { ref: holdTable, onKeyDownCapture, onMouseDownCapture },
  };
}

function orderOf(stop: PickedStop, position: VenuePosition, orders: readonly VenueOrder[]): VenueOrder | null {
  if (stop.orderId === null) return null;
  const stops = restingExits(position, orders, 'stop_loss');
  return stops.find((one) => one.venueClientOrderId === stop.orderId) ?? movedOrder(stop.orderId, stops);
}
