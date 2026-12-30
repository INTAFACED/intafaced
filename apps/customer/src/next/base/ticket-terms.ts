import { modeIn } from './free-in';
import { LOSS_LEVERAGE } from './loss';
import type { Dec, Live, Market, MarketId, Plug, Said, Setting } from '../plug';

/** What somebody picked in a market. A field that is not there was never picked. */
export type Picked = Partial<Setting>;
type All = Readonly<Record<MarketId, Picked>>;
type Kept = Live<All> & { set(next: All): void };

/** One memory for every ticket on the desk: what is picked in one stands in the other, and is there again after a look at another market. */
const stores = new WeakMap<Plug, Kept>();
function inThisPage(): Kept {
  let now = { is: 'known', value: {} as All, at: 0 } as const;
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
  const made = p.kept?.<All>('order-margins', {}) ?? inThisPage();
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
  m: Market,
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

function awaitTerms(said: Said, words: string): Said {
  return {
    ...said,
    problems: [...said.problems, { field: 'leverage', words, weight: 'stops', reading: true }],
  };
}

/** The market in the words can differ from the one on screen. No default is safe until we know whether it has an open trade. */
export function asTicket(p: Plug, said: Said, usual: Dec): Said {
  const { draft } = said;
  if (draft?.do !== 'open' && draft?.do !== 'ladder') return said;
  const markets = p.markets.read();
  if (markets.is !== 'known') return awaitTerms(said, 'Waiting for market rules.');
  const m = markets.value.find((one) => one.id === draft.market);
  if (!m) return awaitTerms(said, 'Waiting for market rules.');
  if (m.kind !== 'perp') return said;
  const positions = p.positions.read();
  if (positions.is !== 'known') return awaitTerms(said, 'Waiting for open trades.');
  // Leave additions and reductions alone. Supplying terms here would request a change to the trade.
  if (positions.value.some((one) => one.market === m.id)) return said;
  if (draft.leverage === undefined && (m.maxLeverage === null || m.unread?.includes('maxLeverage')))
    return awaitTerms(said, 'Waiting for market rules.');
  const saved = marginStore(p).read();
  if (saved.is !== 'known') return awaitTerms(said, 'Waiting for trade settings.');
  const picked = readMargin(saved.value?.[m.id]);
  const current = draft.marginMode || m.isolatedOnly || picked.marginMode ? undefined : p.setting?.(m.id).read();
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
