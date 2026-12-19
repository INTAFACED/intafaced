/** Direction B's workspaces: each screen is a saved place of live panels, switched by ⌥ and a number. */
import { useSyncExternalStore } from 'react';

export type Space = { id: string; name: string; path: string; icon: 'home' | 'desk' | 'list' | 'coin' };
export type Preset = 'trade' | 'chart-focus' | 'two-charts';
export type Draft = {
  side: 'long' | 'short';
  type: 'market' | 'limit' | 'stop';
  size: string;
  unit: 'coin' | 'usdc';
  price: string;
  reduceOnly: boolean;
  tpsl: boolean;
  tp: string;
  sl: string;
  at: number;
};

export const DEFAULT_SPACES: Space[] = [
  { id: 'morning', name: 'Morning check', path: '/home', icon: 'home' },
  { id: 'trade', name: 'Trade', path: '/trade/futures', icon: 'desk' },
  { id: 'markets', name: 'Markets', path: '/trade', icon: 'list' },
  { id: 'btc', name: 'Bitcoin', path: '/coin/BTC', icon: 'coin' },
];

export const EMPTY_DRAFT: Draft = {
  side: 'long',
  type: 'market',
  size: '',
  unit: 'coin',
  price: '',
  reduceOnly: false,
  tpsl: false,
  tp: '',
  sl: '',
  at: 0,
};
/** A draft is only a draft: it empties after five minutes and is never brought back as a review. */
export const DRAFT_MS = 5 * 60_000;

type State = {
  spaces: Space[];
  preset: Preset;
  /** The market the order ticket is linked to. */
  linked: string;
  /** A market shown on the chart for a look while an order is being written; never linked to the ticket. */
  peek: string | null;
  draft: Draft;
  flatten: boolean;
  appearance: boolean;
  layouts: boolean;
};

const KEY = 'intafaced.proto.b.spaces.v1';
const loadSpaces = (): Space[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Space[] | null;
    return Array.isArray(raw) && raw.length ? raw : DEFAULT_SPACES;
  } catch {
    return DEFAULT_SPACES;
  }
};

let state: State = {
  spaces: loadSpaces(),
  preset: 'trade',
  linked: 'BTC',
  peek: null,
  draft: EMPTY_DRAFT,
  flatten: false,
  appearance: false,
  layouts: false,
};
const listeners = new Set<() => void>();
export const getWs = () => state;
export const useWs = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
  );
export function setWs(next: Partial<State>) {
  state = { ...state, ...next };
  if (next.spaces)
    try {
      localStorage.setItem(KEY, JSON.stringify(next.spaces));
    } catch {}
  for (const l of listeners) l();
}

export const draftLive = (d: Draft) => d.at > 0 && performance.now() - d.at < DRAFT_MS && (d.size !== '' || d.price !== '');
export function editDraft(next: Partial<Draft>) {
  setWs({ draft: { ...state.draft, ...next, at: performance.now() } });
}

export function spaceOf(path: string): Space | undefined {
  return state.spaces.find((s) => s.path === path) ?? state.spaces.find((s) => path.startsWith(s.path) && s.path !== '/trade');
}

export function keepSpace(name: string, path: string) {
  if (state.spaces.some((s) => s.path === path)) return;
  const icon: Space['icon'] = path.startsWith('/coin/') ? 'coin' : path === '/trade' ? 'list' : path === '/home' ? 'home' : 'desk';
  setWs({ spaces: [...state.spaces, { id: `${path}:${state.spaces.length}`, name, path, icon }].slice(0, 9) });
}
export function dropSpace(id: string) {
  setWs({ spaces: state.spaces.filter((s) => s.id !== id) });
}

setInterval(() => {
  if (state.draft.at > 0 && performance.now() - state.draft.at > DRAFT_MS) setWs({ draft: EMPTY_DRAFT, peek: null });
}, 10_000);
