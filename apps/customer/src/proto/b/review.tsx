/**
 * Two reviews the foundation's review host doesn't have yet: a futures order from the docked ticket, and flatten.
 * They keep the host's rules: nothing sends from a key held before the review was painted, only ⌘↵ or a click on Confirm sends,
 * Escape goes back with the draft intact, and a position that changed or vanished stops the review.
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { dec } from '../../data/decimal';
import { apply, getWorld } from '../box/store';
import { say } from '../box/ui';
import { estimate } from './Desk';
import { livePositions, markOf, useLive } from './data';
import { price, size, usd } from './fmt';
import { num } from './live';
import { Kbd } from './parts';
import { EMPTY_DRAFT, getWs, setWs, useWs } from './ws';

let reviewing: string | null = null;
const ls = new Set<() => void>();
const set = (v: string | null) => {
  reviewing = v;
  for (const l of ls) l();
};
const useReviewing = () =>
  useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => void ls.delete(l);
    },
    () => reviewing,
  );
export const reviewOpen = () => reviewing !== null || getWs().flatten;

export function openPerpReview(coin: string) {
  if (estimate(coin, getWs().draft).problem) return;
  set(coin);
}

function usePainted() {
  const at = useRef<number | null>(null);
  useLayoutEffect(() => {
    let b = 0;
    const a = requestAnimationFrame(() => {
      b = requestAnimationFrame((t) => (at.current = Math.max(t, performance.now())));
    });
    return () => {
      cancelAnimationFrame(a);
      cancelAnimationFrame(b);
    };
  }, []);
  return at;
}

function Sheet({
  title,
  danger,
  rows,
  note,
  confirm,
  onConfirm,
  onBack,
  problem,
}: {
  title: string;
  danger?: boolean;
  rows: [string, React.ReactNode][];
  note: string;
  confirm: string;
  onConfirm: () => void;
  onBack: () => void;
  problem?: string | null;
}) {
  const painted = usePainted();
  const ref = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);
  useEffect(() => {
    back.current = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onBack();
        back.current?.focus?.({ preventScroll: true });
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat || painted.current === null || e.timeStamp <= painted.current || problem) return;
        onConfirm();
      } else if (e.key === 'Enter') {
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onBack, onConfirm, painted, problem]);
  return (
    <div className="wb-rv-veil" onMouseDown={(e) => e.target === e.currentTarget && onBack()}>
      <div className="wb-rv" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} data-danger={danger || undefined}>
        <header>
          <h2>{title}</h2>
          <span className="wb-dim">Review</span>
        </header>
        <dl className="wb-rv__rows">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {problem && <p className="wb-rv__problem">{problem}</p>}
        <p className="wb-rv__note">{note}</p>
        <footer>
          <button type="button" className="wb-btn" onClick={onBack}>
            Back <Kbd>esc</Kbd>
          </button>
          <button
            type="button"
            className={danger ? 'wb-confirm wb-confirm--danger' : 'wb-confirm'}
            disabled={Boolean(problem)}
            onClick={(e) => {
              if (painted.current === null || e.timeStamp <= painted.current) return;
              onConfirm();
            }}
          >
            {confirm} <Kbd>⌘↵</Kbd>
          </button>
        </footer>
      </div>
    </div>
  );
}

function PerpReview({ coin }: { coin: string }) {
  useLive();
  const d = getWs().draft;
  const e = estimate(coin, d);
  const free = num(getWorld().cash.futures);
  return (
    <Sheet
      title={`${d.side === 'long' ? 'Long' : 'Short'} ${size(e.qty)} ${coin}`}
      rows={[
        [
          'Market',
          `${coin}-PERP · ${d.type === 'market' ? 'Market' : d.type === 'limit' ? `Limit at ${price(e.at)}` : `Stop at ${price(e.at)}`}`,
        ],
        ['Size', `${size(e.qty)} ${coin} (${usd(e.value)} USDC)`],
        ['Price now', `${price(markOf(coin))}, read just now`],
        ['Leverage', `${e.lev}× Cross, set on the venue`],
        ['Margin required', `${usd(e.margin)} USDC`],
        ['Est. liquidation', price(e.liq)],
        ['Fee, at most', Number.isFinite(e.fee) ? `${usd(Math.max(0.01, e.fee))} USDC` : 'not known'],
        ['Futures available', `${usd(free)} → ${usd(free - e.margin)} USDC`],
        ...(d.reduceOnly ? ([['Reduce only', 'Yes: it can only shrink a position']] as [string, string][]) : []),
      ]}
      problem={e.problem}
      note="Trial: the review host has no futures order yet, so confirming records a demo order and changes no position. Nothing is signed or sent to a venue."
      confirm={`Confirm ${d.side}`}
      onBack={() => set(null)}
      onConfirm={() => {
        void fetch('/__demo/order', {
          method: 'POST',
          body: JSON.stringify({ key: `trial:perp:${coin}:${d.side}:${d.size}:${getWorld().version}`, form: 'perp' }),
        }).catch(() => {});
        set(null);
        setWs({ draft: EMPTY_DRAFT, peek: null });
        say(`Demo ${d.side} of ${size(e.qty)} ${coin} recorded`, 'Nothing was signed or sent');
      }}
    />
  );
}

function FlattenReview() {
  useLive();
  const ps = livePositions();
  const shown = useRef(ps.map((p) => `${p.symbol}:${p.side}:${p.size}`).join('|'));
  const now = ps.map((p) => `${p.symbol}:${p.side}:${p.size}`).join('|');
  const changed = now !== shown.current ? 'Your positions changed while this review was open. Go back and open it again.' : null;
  const total = ps.reduce((s, p) => s + p.pnl, 0);
  return (
    <Sheet
      title={`Flatten ${ps.length} position${ps.length === 1 ? '' : 's'}`}
      danger
      rows={[
        ...ps.map((p): [string, React.ReactNode] => [
          `${p.coin} ${p.side}`,
          `${p.side === 'long' ? 'Sell' : 'Buy'} ${size(p.qty)} at market · worst ${price(p.mark * (p.side === 'long' ? 0.99 : 1.01))}`,
        ]),
        ['P&L if filled now', `${usd(total, true)} USDC`],
      ]}
      problem={ps.length === 0 ? 'You have no positions to close.' : changed}
      note="Each close can only shrink a position. Worst price allows 1% slippage. Demo: nothing is signed or sent to a venue."
      confirm="Close all"
      onBack={() => setWs({ flatten: false })}
      onConfirm={() => {
        for (const p of getWorld().positions) apply.close(p.symbol, 'all', dec((num(p.margin) + livePnl(p.symbol)).toFixed(2)) ?? 0n, 0n);
        setWs({ flatten: false });
        say(`Closed ${ps.length} positions`, 'Demo: nothing was sent');
      }}
    />
  );
}

const livePnl = (symbol: string) => livePositions().find((p) => p.symbol === symbol)?.pnl ?? 0;

export function Reviews() {
  const coin = useReviewing();
  const { flatten } = useWs();
  if (flatten) return <FlattenReview />;
  return coin ? <PerpReview coin={coin} /> : null;
}
