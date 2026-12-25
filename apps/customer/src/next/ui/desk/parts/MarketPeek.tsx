import { useChange } from '../change';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MarketId } from '../../../plug';
import { boxOf, roomOf } from '../../../base/size';
import { Spark, useBars } from '../chart';
import { called, compact, Pair, pct, price, State, tone, useMarket, usePlug, useQuote, val } from '../core';

const EMPTY_READY: ReadonlySet<string> = new Set();

/** Prime the active chart before filling the visible watchlist. A saved
 * series can already be drawn without asking the exchange for it again. */
export function useChartPriority(market: MarketId, own: readonly MarketId[], extra: readonly MarketId[]) {
  const p = usePlug(),
    primary = own.join('|'),
    secondary = extra.join('|');
  const [ready, show] = useState<ReadonlySet<string>>(EMPTY_READY);
  useEffect(() => {
    // Nothing in the watchlist needs individual candles: don't subscribe to active 1h/1d candles or extra quotes.
    if (!primary && !secondary) {
      show((prev) => (prev.size ? EMPTY_READY : prev));
      return;
    }
    const active = p.candles(market, '1h'),
      day = p.candles(market, '1d'),
      quote = p.quote(market);
    let stage = false,
      closed = false,
      timer = 0;
    const clean: (() => void)[] = [];
    const seen = new Set([market]);
    const missing = (id: string) => (val(p.candles(id, '1h').read())?.length ?? 0) < 2;
    const mine = primary.split('|').filter((id) => id && id !== market);
    const list = mine.filter(missing),
      rest = [...mine.filter((id) => !missing(id)), ...secondary.split('|').filter(Boolean)];
    let retries = 0;
    function more() {
      if (closed) return;
      // Snapshot requests enter the front of the feed's queue. Give missing
      // personal series time to arrive before requesting unrelated top movers.
      if (!list.length && retries++ < 30 && mine.some(missing)) {
        timer = window.setTimeout(more, 400);
        return;
      }
      for (const id of (list.length ? list : rest).splice(0, 2)) {
        if (seen.has(id)) continue;
        seen.add(id);
        clean.push(p.candles(id, '1h').watch(() => {}));
      }
      show(new Set(seen));
      if (list.length || rest.length) timer = window.setTimeout(more, list.length ? 420 : 1200);
    }
    function start() {
      if (stage) return;
      stage = true;
      window.clearTimeout(timer);
      more();
    }
    // The market connection puts new history requests at the front. Don't
    // let an opening socket spend its first requests on the bottom of a list.
    function check() {
      if (stage || closed) return;
      if (active.read().is === 'known' && day.read().is === 'known') {
        start();
        return;
      }
      if (!timer && quote.read().is === 'known') timer = window.setTimeout(start, 8000);
    }
    clean.push(active.watch(check), day.watch(check), quote.watch(check));
    check();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      clean.forEach((fn) => fn());
    };
  }, [p, market, primary, secondary]);
  return ready;
}

export function useMarketPeek() {
  const [peek, set] = useState<{ id: MarketId; x: number; y: number; root: Element } | null>(null);
  const timer = useRef(0);
  function hide() {
    window.clearTimeout(timer.current);
    set(null);
  }
  function reveal(id: MarketId, row: HTMLElement, delay = 220) {
    hide();
    if (row.closest('dialog')) return;
    const r = boxOf(row),
      root = row.closest('.summit'),
      room = roomOf(row.ownerDocument.defaultView!);
    if (!root) return;
    timer.current = window.setTimeout(
      () =>
        set({
          id,
          root,
          x: Math.max(4, r.right + 310 > room.w ? r.left - 302 : r.right + 6),
          y: Math.max(8, Math.min(room.h - 194, r.y - 74)),
        }),
      delay,
    );
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') hide();
    }
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', hide);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', hide);
    };
  }, []);
  return { peek, hide, reveal };
}

/** Drawn on the desk itself, not in the list's box: every box is a layer of
 * its own, and the chart beside it would be painted over the card. */
export function MarketPeek({ id, x, y, root }: { id: MarketId; x: number; y: number; root: Element }) {
  const m = useMarket(id),
    s = useQuote(id),
    q = val(s),
    [daily] = useBars(id, '1h');
  const change = useChange(m, q);
  const bars = val(daily)?.slice(-25);
  if (!m) return null;
  return createPortal(
    <div role="tooltip" className="marketPeek" style={{ top: y, left: x }}>
      <Pair name={<b>{called(id)}</b>}>
        <b>{price(q?.mark, m)}</b>{' '}
        <span className={tone(change.value, 'percent')}>
          {pct(change.value)}
          {change.stock && <small> {change.label} NY</small>}
        </span>
      </Pair>
      <div className="peekCurve">{bars?.length ? <Spark points={bars} fill marker /> : <State of={daily} />}</div>
      {q?.low24h && q.high24h && (
        <Pair name="24h range">
          {price(q.low24h, m)} – {price(q.high24h, m)}
        </Pair>
      )}
      <Pair name="24h volume">
        <span data-open>{compact(q?.volume24h)}</span> <State of={s} />
      </Pair>
    </div>,
    root,
  );
}
