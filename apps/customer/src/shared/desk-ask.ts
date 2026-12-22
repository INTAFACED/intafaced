export type PositionStep =
  { do: 'close'; percent: number } | { do: 'stop'; at: 'entry' | string } | { do: 'target'; at: string } | { do: 'flip' };

export type DeskAsk =
  | {
      kind: 'order';
      symbol: string;
      side: 'buy' | 'sell';
      size?: string;
      value?: string;
      price?: string;
      risk?: string;
      stop?: string;
      target?: string;
      leverage?: number;
    }
  | { kind: 'steps'; symbol: string; side?: 'long' | 'short'; steps: readonly PositionStep[] }
  | { kind: 'close-all'; keep: readonly string[]; only?: 'longs' | 'shorts' | 'winners' | 'losers' }
  | { kind: 'close'; symbol: string; side?: 'long' | 'short'; percent: number }
  | { kind: 'stop'; symbol: string; side: 'long' | 'short'; price?: string }
  | { kind: 'cancel'; name: string; ids: readonly string[] }
  | { kind: 'cancel'; symbol: string }
  | { kind: 'alert'; symbol: string; price?: string; crosses?: 'above' | 'below' };

const KEPT_FOR_A_DESK_STILL_OPENING_MS = 20_000;

let waiting: { ask: DeskAsk; until: number } | null = null;
const listeners = new Set<() => void>();

const tell = () => {
  for (const listener of listeners) listener();
};

export function askDesk(ask: DeskAsk, now = Date.now()): { deskIsOpen: boolean } {
  const deskIsOpen = listeners.size > 0;
  waiting = { ask, until: now + KEPT_FOR_A_DESK_STILL_OPENING_MS };
  tell();
  return { deskIsOpen };
}

export function takeDeskAsk(now = Date.now()): DeskAsk | null {
  const taken = waiting;
  waiting = null;
  if (taken) tell();
  return taken && now <= taken.until ? taken.ask : null;
}

export const deskAskWaiting = (): DeskAsk | null => waiting?.ask ?? null;

export function subscribeDeskAsk(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
