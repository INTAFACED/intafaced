import { createContext, useContext, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { ChartHost } from './chart-host';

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

export interface OrderTags {
  grips: ReadonlyMap<string, string>;
  hands: (id: string) => GripHandlers;
  draft: { id: string; price: string; y: number | null; sending: boolean } | null;
  press: (ids: readonly string[], event: ReactMouseEvent<HTMLElement>) => void;
  drop: (id: string) => void;
  start: { words: (price: string) => string; at: (price: string) => void } | null;
}

export interface RailPlace {
  host: ChartHost;
  last: () => string | undefined;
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
  orders: OrderTags | null;
  place: RailPlace | null;
  quoteLeft: ((y: number) => number | null) | null;
  boxes: (() => readonly TagBox[]) | null;
  readonly guests: ReadonlyMap<string, GuestTag>;
  holdExits(exits: ExitTags): () => void;
  holdOrders(orders: OrderTags): () => void;
  holdPlace(place: RailPlace): () => void;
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
    const { grips: moves = new Map<string, string>(), draft: moved = null } = rail.orders ?? {};
    const said = [draft, moved].map((one) => (one ? Object.values(one).join(':') : ''));
    const resting = rail.orders ? `${rail.orders.start !== null}${[...moves].map((one) => one.join('@')).join()}` : '';
    return [held.join(), ...said, visiting.join(), resting, rail.place?.host.symbol ?? ''].join('|');
  };
  const settle = () => {
    const now = saidNow();
    if (now === said) return;
    said = now;
    listeners.forEach((run) => run());
  };
  const leaving = (held: () => boolean, leave: () => void) => () =>
    queueMicrotask(() => {
      if (held()) leave();
      settle();
    });
  const rail: TagRail = {
    exits: null,
    orders: null,
    place: null,
    quoteLeft: null,
    boxes: null,
    guests,
    holdExits: (exits) => {
      rail.exits = exits;
      queueMicrotask(settle);
      return leaving(
        () => rail.exits === exits,
        () => void (rail.exits = null),
      );
    },
    holdOrders: (orders) => {
      rail.orders = orders;
      queueMicrotask(settle);
      return leaving(
        () => rail.orders === orders,
        () => void (rail.orders = null),
      );
    },
    holdPlace: (place) => {
      rail.place = place;
      queueMicrotask(settle);
      return leaving(
        () => rail.place === place,
        () => void (rail.place = null),
      );
    },
    holdGuest: (id, guest) => {
      guests.set(id, guest);
      queueMicrotask(settle);
      return leaving(
        () => guests.get(id) === guest,
        () => void guests.delete(id),
      );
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
