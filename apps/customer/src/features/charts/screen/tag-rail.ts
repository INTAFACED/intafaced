import { createContext, useContext, type PointerEvent as ReactPointerEvent } from 'react';

export type GripKind = 'stop' | 'target' | 'entry';
type GripHandler = (event: ReactPointerEvent<HTMLElement>) => void;
export interface GripHandlers {
  onPointerDown: GripHandler;
  onPointerMove: GripHandler;
  onPointerUp: GripHandler;
  onPointerCancel: GripHandler;
  onLostPointerCapture: GripHandler;
}

export interface DraftTag {
  kind: GripKind;
  price: string;
  y: number | null;
  sending: boolean;
}

export interface ExitTags {
  grips: Partial<Record<GripKind, { price: string; hands: GripHandlers }>>;
  draft: DraftTag | null;
}

export interface GuestTag {
  element: HTMLElement;
  price: string;
  words: string;
  shownPrice: string;
  held: boolean;
}

export interface TagBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface TagRail {
  exits: ExitTags | null;
  quoteLeft: ((y: number) => number | null) | null;
  boxes: (() => readonly TagBox[]) | null;
  readonly guests: ReadonlyMap<string, GuestTag>;
  holdExits(exits: ExitTags): () => void;
  holdGuest(id: string, guest: GuestTag): () => void;
  subscribe(changed: () => void): () => void;
  said(): string;
}

export function createTagRail(): TagRail {
  const guests = new Map<string, GuestTag>();
  const listeners = new Set<() => void>();
  let said = '';
  const saidNow = () => {
    const { grips = {}, draft = null } = rail.exits ?? {};
    const held = Object.entries(grips).map(([kind, grip]) => `${kind}@${grip.price}`);
    const visiting = [...guests].map(([id, one]) => `${id}@${one.price}${one.held ? '!' : ''}${one.words}`);
    return [held.join(), draft ? Object.values(draft).join(':') : '', visiting.join()].join('|');
  };
  const settle = () => {
    const now = saidNow();
    if (now === said) return;
    said = now;
    listeners.forEach((run) => run());
  };
  const rail: TagRail = {
    exits: null,
    quoteLeft: null,
    boxes: null,
    guests,
    holdExits: (exits) => {
      rail.exits = exits;
      queueMicrotask(settle);
      return () =>
        queueMicrotask(() => {
          if (rail.exits === exits) rail.exits = null;
          settle();
        });
    },
    holdGuest: (id, guest) => {
      guests.set(id, guest);
      queueMicrotask(settle);
      return () =>
        queueMicrotask(() => {
          if (guests.get(id) === guest) guests.delete(id);
          settle();
        });
    },
    subscribe: (run) => {
      listeners.add(run);
      return () => void listeners.delete(run);
    },
    said: () => said,
  };
  return rail;
}

export const TagRailContext = createContext<TagRail | null>(null);
export const useTagRail = () => useContext(TagRailContext);
