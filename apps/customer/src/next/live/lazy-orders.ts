/**
 * Lazy proxy for `orders/engine.ts` (`createOrders`).
 *
 * Home, Phone Home, and First Visit never submit or preview an order before standing, and 99.9% of loads have no
 * unanswered order in `localStorage`. Deferring `orders/engine.ts` (~259 KB src + 18 order modules) out of `start`
 * slashes initial JS download, parse, and evaluation while keeping 100% of `holdBook` / `pressBook` recovery intact:
 * if any `if.venue.unanswered.*`, `if.venue.settled.*`, or `if.next.pressed.*` key exists in `localStorage`, the
 * real engine loads immediately at boot.
 */
import type { Draft, Guard, Hold, Known, Live, MarketId, Outcome, Preview, Refused, Reviewed, Short, Underway } from '../plug';
import type { Facts } from './orders/facts';
import type { Orders } from './orders/engine';
import { cell } from './cell';
import { derive, type Store } from './store';

const PENDING_PREFIXES = ['if.venue.unanswered.', 'if.venue.settled.', 'if.next.pressed.'] as const;

function hasPendingOrders(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && PENDING_PREFIXES.some((p) => k.startsWith(p))) return true;
    }
  } catch {
    return true;
  }
  return false;
}

const NOTHING: Short = { equity: null, free: null, marginUsed: null };
const EMPTY: Preview = {
  problems: [{ field: 'market', words: 'Reading the market.', weight: 'stops', reading: true }],
  size: null,
  value: null,
  margin: null,
  price: null,
  slippage: null,
  worst: null,
  fee: null,
  liquidation: { before: null, after: null },
  ifStop: null,
  ifTarget: null,
  before: NOTHING,
  after: NOTHING,
};

const EMPTY_LIST: Known<readonly never[]> = { is: 'known', value: [], at: 0 };

function forwardLive<T>(ready: Store<Known<Orders | null>>, pick: (o: Orders) => Live<T>, fallback: Known<T>): Live<T> {
  return derive((get) => {
    const o = get(ready);
    return 'value' in o && o.value ? get(pick(o.value)) : fallback;
  });
}

export function lazyOrders(load: () => Promise<Orders>): Orders {
  const ready = cell<Orders | null>({ is: 'known', value: null, at: 0 });
  let inst: Orders | null = null;
  let pending: Promise<Orders> | null = null;
  let started = false;
  let stopReal: (() => void) | null = null;
  let pendingFront: string | null = null;
  let pendingRulesChanged = false;
  let pendingLookAgain = false;

  const ensure = (): Promise<Orders> => {
    if (inst) return Promise.resolve(inst);
    return (pending ??= load().then(
      (made) => {
        inst = made;
        if (started) stopReal = made.start();
        if (pendingFront !== null) {
          made.front(pendingFront);
          pendingFront = null;
        }
        if (pendingRulesChanged) {
          made.rulesChanged();
          pendingRulesChanged = false;
        }
        if (pendingLookAgain) {
          made.lookAgain();
          pendingLookAgain = false;
        }
        ready.set({ is: 'known', value: made, at: Date.now() });
        return made;
      },
      (err: unknown) => {
        pending = null;
        throw err;
      },
    ));
  };

  const holds = forwardLive<readonly Hold[]>(ready, (o) => o.holds, EMPTY_LIST);
  const told = forwardLive(ready, (o) => o.told, EMPTY_LIST);
  const became = forwardLive(ready, (o) => o.became, EMPTY_LIST);
  const looks = forwardLive<number>(ready, (o) => o.looks, { is: 'known', value: 0, at: 0 });

  return {
    seen: (market: string): Facts | null => inst?.seen(market) ?? null,
    leverage: (market: string): Facts['leverage'] | null => {
      if (inst) return inst.leverage(market);
      void ensure().catch(() => undefined);
      return null;
    },
    terms: (market: string, draft: Draft): Facts['leverage'] | null => {
      if (inst) return inst.terms(market, draft);
      void ensure().catch(() => undefined);
      return null;
    },
    front(market: string) {
      if (inst) inst.front(market);
      else {
        pendingFront = market;
        void ensure().catch(() => undefined);
      }
    },
    preview(draft: Draft): Preview {
      if (inst) return inst.preview(draft);
      void ensure().catch(() => undefined);
      return EMPTY;
    },
    previewAt(draft: Draft, market: MarketId, price: string): Preview {
      if (inst) return inst.previewAt(draft, market, price);
      void ensure().catch(() => undefined);
      return EMPTY;
    },
    reads: (market: string): boolean => (inst ? inst.reads(market) : pending !== null),
    marginFor(market: MarketId) {
      if (!inst) void ensure().catch(() => undefined);
      return forwardLive(ready, (o) => o.marginFor(market), { is: 'loading' });
    },
    review: (asked: Draft): Promise<Reviewed | Refused> =>
      ensure()
        .then((o) => o.review(asked))
        .catch(() => ({ refused: 'next.failed', words: 'That went wrong. Nothing was sent.' })),
    send: (
      reviewed: Reviewed,
      first?: () => Promise<Refused | null>,
      leaves?: Parameters<Orders['send']>[2],
      underway?: Underway,
    ): Promise<Outcome> => ensure().then((o) => o.send(reviewed, first, leaves, underway)),
    holds,
    told,
    became,
    lookAgain() {
      if (inst) inst.lookAgain();
      else pendingLookAgain = true;
    },
    rulesChanged() {
      if (inst) inst.rulesChanged();
      else pendingRulesChanged = true;
    },
    looks,
    guards(market: string): Known<readonly Guard[]> {
      if (inst) return inst.guards(market);
      void ensure().catch(() => undefined);
      return { is: 'loading' };
    },
    start() {
      started = true;
      if (inst) stopReal = inst.start();
      else if (hasPendingOrders()) void ensure().catch(() => undefined);
      const onStorage = (e: StorageEvent) => {
        if (e.key && PENDING_PREFIXES.some((p) => e.key!.startsWith(p))) void ensure().catch(() => undefined);
      };
      window.addEventListener('storage', onStorage);
      return () => {
        started = false;
        window.removeEventListener('storage', onStorage);
        stopReal?.();
        stopReal = null;
      };
    },
  };
}
