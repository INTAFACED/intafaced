/**
 * Read-only belief probe for the beta rewind recorder.
 *
 * Build-time gated on `import.meta.env.VITE_MONEY !== 'real'` so real-money builds
 * dead-code-eliminate the probe completely, and runtime gated on both the hidden
 * `[data-money-mode="test"]` marker and the write-only beta registration hook keyed
 * by `Symbol.for('intafaced.beta.rewind.belief')`.
 *
 * Strictly allowlisted non-secret Plug state only: never reads `plug.person`,
 * `plug.told`, `plug.money`, handles, emails, user IDs, wallet addresses, tokens,
 * query secrets, URL hashes, or DOM text, and never renders or exposes state to the page.
 */
import type { Known, Live, Plug } from '../plug';

export type RewindBeliefProduct = 'phone' | 'desk' | 'home';

export interface RewindBeliefAccount {
  readonly equity: string | null;
  readonly cash: string | null;
  readonly free: string | null;
}

export interface RewindBeliefPosition {
  readonly symbol: string;
  readonly side: string;
  readonly size: string;
  readonly entry: string;
  readonly mark: string;
  readonly unrealisedPnl: string;
}

export interface RewindBeliefQuote {
  readonly symbol: string;
  readonly mark: string | null;
  readonly bid: string | null;
  readonly ask: string | null;
}

export interface RewindBeliefSnapshot {
  readonly route: string;
  readonly product: RewindBeliefProduct;
  readonly mode: string;
  readonly signedIn: boolean;
  readonly account: RewindBeliefAccount;
  readonly positions: readonly RewindBeliefPosition[];
  readonly ordersCount: number;
  readonly openOrderIds: readonly string[];
  readonly holdsCount: number;
  readonly copyAt: string;
  readonly market: string | null;
  readonly quote: RewindBeliefQuote | null;
}

export type RewindBeliefReader = () => RewindBeliefSnapshot | null;
export type RewindBeliefHook = (reader: RewindBeliefReader) => void;

const MARKET_SYMBOL_RE = /^[A-Z0-9_-]{1,24}$/i;
const MAX_POSITIONS = 20;
const MAX_ORDERS = 20;

function safeReadCell<T>(cell: Live<T> | null | undefined): Known<T> | null {
  if (!cell || typeof cell.read !== 'function') return null;
  try {
    return cell.read();
  } catch {
    return null;
  }
}

function knownValue<T>(cell: Known<T> | null): T | null {
  if (!cell || (cell.is !== 'known' && cell.is !== 'old')) return null;
  return cell.value;
}

function knownList<T>(cell: Known<readonly T[]> | null): readonly T[] {
  const value = knownValue(cell);
  return Array.isArray(value) ? value : [];
}

function toDec(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function activeMarket(search: string, positions: readonly RewindBeliefPosition[]): string | null {
  if (search) {
    try {
      const raw = new URLSearchParams(search).get('symbol')?.trim();
      if (raw && MARKET_SYMBOL_RE.test(raw)) return raw;
    } catch {
      // ignore malformed query strings
    }
  }
  const first = positions[0]?.symbol;
  return first && first.length > 0 ? first : null;
}

function readBelief(plug: Plug): RewindBeliefSnapshot | null {
  try {
    if (typeof document === 'undefined' || document.querySelector('[data-money-mode="test"]') === null) return null;

    const rawPathname = typeof location !== 'undefined' && typeof location.pathname === 'string' ? location.pathname : '';
    const route = rawPathname.split(/[?#]/, 1)[0] ?? '';
    const product: RewindBeliefProduct = document.documentElement?.hasAttribute('data-phone')
      ? 'phone'
      : route.startsWith('/desk') || route.startsWith('/trade')
        ? 'desk'
        : 'home';

    const mode = typeof plug.mode === 'string' ? plug.mode : 'unknown';

    const who = knownValue(safeReadCell(plug.who));
    const signedIn = who !== null && who.as !== 'visitor';

    const rawAccount = knownValue(safeReadCell(plug.account));
    const account: RewindBeliefAccount =
      rawAccount === null
        ? { equity: null, cash: null, free: null }
        : {
            equity: rawAccount.unread?.includes('equity') ? null : toDec(rawAccount.equity),
            cash: rawAccount.unread?.includes('withdrawable') ? null : toDec(rawAccount.withdrawable),
            free: toDec(rawAccount.free),
          };

    const rawPositions = knownList(safeReadCell(plug.positions));
    const positions: RewindBeliefPosition[] = rawPositions.slice(0, MAX_POSITIONS).map((one) => ({
      symbol: typeof one.market === 'string' ? one.market : '',
      side: typeof one.side === 'string' ? one.side : '',
      size: toDec(one.size) ?? '',
      entry: toDec(one.entry) ?? '',
      mark: toDec(one.mark) ?? '',
      unrealisedPnl: toDec(one.profit) ?? '',
    }));

    const rawOrders = knownList(safeReadCell(plug.orders));
    const ordersCount = rawOrders.length;
    const openOrderIds: string[] = rawOrders
      .slice(0, MAX_ORDERS)
      .map((one) => (typeof one.id === 'string' ? one.id : ''))
      .filter((id) => id.length > 0);

    const rawHolds = knownList(safeReadCell(plug.holds));
    const holdsCount = rawHolds.length;

    let copyAt = 'none';
    try {
      const copyPart = plug.copy;
      if (copyPart) {
        const copyCell = safeReadCell(copyPart.now);
        if (copyCell) {
          copyAt =
            copyCell.is === 'known' || copyCell.is === 'old'
              ? typeof copyCell.value.at === 'string'
                ? copyCell.value.at
                : 'none'
              : copyCell.is;
        }
      }
    } catch {
      copyAt = 'none';
    }

    const rawSearch = typeof location !== 'undefined' && typeof location.search === 'string' ? location.search : '';
    const market = activeMarket(rawSearch, positions);

    let quote: RewindBeliefQuote | null = null;
    if (market !== null) {
      try {
        const rawQuote = knownValue(safeReadCell(plug.quote(market)));
        if (rawQuote !== null) {
          const mark = toDec(rawQuote.mark);
          const bid = toDec(rawQuote.bid);
          const ask = toDec(rawQuote.ask);
          if (mark !== null || bid !== null || ask !== null) {
            quote = { symbol: market, mark, bid, ask };
          }
        }
      } catch {
        quote = null;
      }
    }

    return {
      route,
      product,
      mode,
      signedIn,
      account,
      positions,
      ordersCount,
      openOrderIds,
      holdsCount,
      copyAt,
      market,
      quote,
    };
  } catch {
    return null;
  }
}

function attachLive(plug: Plug): void {
  if (typeof document === 'undefined' || document.querySelector('[data-money-mode="test"]') === null) return;
  const hook: unknown = Reflect.get(globalThis, Symbol.for('intafaced.beta.rewind.belief'));
  if (typeof hook !== 'function') return;
  try {
    (hook as RewindBeliefHook)(() => readBelief(plug));
  } catch {
    // never throw into app boot
  }
}

/**
 * Registers a synchronous read-only belief reader with the beta front when running
 * in a non-real-money build with both the hidden mode marker and beta hook present.
 */
export function attachRewindBelief(plug: Plug): void {
  if (import.meta.env.VITE_MONEY === 'real') return;
  attachLive(plug);
}
