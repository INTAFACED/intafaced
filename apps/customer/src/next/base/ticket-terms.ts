import { add, mul, sub, toStep } from './dec';
import { keptOnce } from './kept';
import { still } from './known';
import { modeIn } from './free-in';
import { LOSS_LEVERAGE } from './loss';
import type { Dec, Live, Market, MarketId, Plug, Said, Setting, Who } from '../plug';

export const defaults = {
  kind: 'market' as 'market' | 'limit',
  leverage: LOSS_LEVERAGE,
  sizes: [10, 25, 50, 100],
  sounds: false,
};

const initial = still({ is: 'known', value: defaults, at: 0 });
/** The names the browser keeps them under: what the ticket is set to, and what was picked in each market. */
export const OPTIONS = 'desk:order-preferences';
export const PICKED = 'order-margins';
export const ticketOptions = (p: Plug) => (p.kept ? keptOnce(p, OPTIONS, () => p.kept!(OPTIONS, defaults)) : initial);

/** Before sign-in or connection, review explains how to get access. No account defaults are inferred. */
export function needsAccount(who: Who | null | undefined): string | null {
  if (who?.as === 'visitor') return who.blocked ?? 'Sign in to trade.';
  if (who?.next?.wallet) return who.blocked ?? 'Open your wallet to trade.';
  return null;
}

/** The untouched ticket starts two percent away. A tighter protection can shorten that distance. */
export const STOP_DISTANCE = '0.02';
export function ticketStop(m: Market, entry: Dec, side: 'long' | 'short', distance = STOP_DISTANCE) {
  const price = mul(entry, side === 'long' ? sub('1', distance) : add('1', distance), 'half-up');
  return toStep(price, m.priceStep(price), 'half-up');
}

/** What somebody picked in a market. A field that is not there was never picked. */
export type Picked = Partial<Setting>;
export type Picks = Readonly<Record<MarketId, Picked>>;
type Kept = Live<Picks> & { set(next: Picks): void };

/** One memory for every ticket on the desk: what is picked in one stands in the other, and is there again after a look at another market. */
const stores = new WeakMap<Plug, Kept>();
function inThisPage(): Kept {
  let now = { is: 'known', value: {} as Picks, at: 0 } as const;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch(run) {
      watchers.add(run);
      return () => void watchers.delete(run);
    },
    set(value) {
      now = { ...now, value };
      for (const run of watchers) run();
    },
  };
}
export function marginStore(p: Plug): Kept {
  const known = stores.get(p);
  if (known) return known;
  const made = p.kept?.<Picks>(PICKED, {}) ?? inThisPage();
  stores.set(p, made);
  return made;
}
const whole = (v: Dec | undefined): v is Dec => typeof v === 'string' && /^[1-9]\d{0,3}$/.test(v);

export const readMargin = (one: Picked | undefined) => {
  const mode = one?.marginMode;
  return {
    leverage: whole(one?.leverage) ? one.leverage : null,
    marginMode: mode === 'cross' || mode === 'isolated' ? mode : null,
  };
};

/** The exchange's leverage is not a default for a new trade. A position already open keeps its own terms.
 * An explicit request stays intact for the order checks, even when it exceeds the market limit. */
export function ticketTerms(
  m: Pick<Market, 'isolatedOnly' | 'maxLeverage'>,
  open: Setting | undefined,
  picked: ReturnType<typeof readMargin>,
  usual: Dec,
  set: Setting | null,
  explicit: Picked = {},
) {
  const fallback = whole(usual) ? usual : LOSS_LEVERAGE;
  return {
    leverage: explicit.leverage ?? open?.leverage ?? String(Math.min(Number(picked.leverage ?? fallback), m.maxLeverage ?? 1)),
    marginMode: explicit.marginMode ?? modeIn(m, open?.marginMode, picked.marginMode ?? set?.marginMode) ?? null,
  };
}

/** The leverage and the margin of a new trade that names none: those on the ticket, never what the exchange happens to be set to. */
export const usualTerms = (
  m: Pick<Market, 'id' | 'isolatedOnly' | 'maxLeverage'>,
  picked: Picks | undefined,
  usual: Dec | undefined,
  set: Setting | null,
) => ticketTerms(m, undefined, readMargin(picked?.[m.id]), usual ?? LOSS_LEVERAGE, set);

function awaitTerms(said: Said, words: string): Said {
  return {
    ...said,
    problems: [...said.problems, { field: 'leverage', words, weight: 'stops', reading: true }],
  };
}

/** The market in the words can differ from the one on screen. No default is safe until we know whether it has an open trade. */
export function asTicket(p: Plug, said: Said, usual: Dec | Live<typeof defaults>): Said {
  const { draft } = said;
  if (draft?.do !== 'open' && draft?.do !== 'ladder') return said;
  const markets = p.markets.read();
  if (markets.is !== 'known') return awaitTerms(said, 'Waiting for market rules.');
  const m = markets.value.find((one) => one.id === draft.market);
  if (!m) return awaitTerms(said, 'Waiting for market rules.');
  if (m.kind !== 'perp') return said;
  const positions = p.positions.read();
  if (positions.is === 'unknown') return awaitTerms(said, 'Your open trades can’t be read right now.');
  if (positions.is === 'old') return awaitTerms(said, 'Your open trades aren’t up to date.');
  if (positions.is !== 'known') return awaitTerms(said, 'Waiting for open trades.');
  // Leave additions and reductions alone. Supplying terms here would request a change to the trade.
  if (positions.value.some((one) => one.market === m.id)) return said;
  if (draft.leverage === undefined && (m.maxLeverage === null || m.unread?.includes('maxLeverage')))
    return awaitTerms(said, 'Waiting for market rules.');
  const saved = marginStore(p).read();
  if (saved.is !== 'known') return awaitTerms(said, 'Waiting for trade settings.');
  const picked = readMargin(saved.value?.[m.id]);
  const current = draft.marginMode || m.isolatedOnly || picked.marginMode ? undefined : p.setting?.(m.id).read();
  // Home and phone listen for the whole setting, so a late answer updates the same suggestion.
  if (typeof usual !== 'string') {
    const options = usual.read();
    if (options.is !== 'known') return awaitTerms(said, 'Waiting for trade settings.');
    if (current && current.is !== 'known') return awaitTerms(said, 'Waiting for margin mode.');
    usual = options.value?.leverage;
  }
  const { leverage, marginMode } = ticketTerms(m, undefined, picked, usual, current?.is === 'known' ? current.value : null, draft);
  return { ...said, draft: { ...draft, leverage, ...(marginMode ? { marginMode } : {}) } };
}

export function pickIn(
  store: Kept,
  market: MarketId,
  { leverage, marginMode }: { leverage?: Dec; marginMode?: Setting['marginMode'] | null },
) {
  const snapshot = store.read();
  if (snapshot.is !== 'known') return;
  const all = snapshot.value,
    { marginMode: was, ...rest } = all[market] ?? {},
    mode = marginMode === undefined ? was : marginMode;
  store.set({ ...all, [market]: { ...rest, ...(leverage ? { leverage } : {}), ...(mode ? { marginMode: mode } : {}) } });
}
