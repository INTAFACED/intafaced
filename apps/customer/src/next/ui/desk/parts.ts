/**
 * Where three hands meet. `boxes/` decides where things stand and how they move, `chart/` draws the chart, and everything else
 * belongs to the desk's designer: the look, the bars, what stands in every other box, the ticket, the review. They know each
 * other only through this file. Add to it and say so in the commit; never rename.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { moved } from '../../base/at-price';
import { add } from '../../base/dec';
import type { Steps } from './doing';
import type { Dec, Draft, Live, MarketId, Order, Position, Preview } from '../../plug';

/** Boxes with the same number change market together. 0 stands alone. */
export type Link = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** What a box gives to what stands in it. */
export interface BoxProps<S = unknown> {
  /** The same for as long as the box lives, also after a reload. */
  id: string;
  /** Tells it apart from a box of the same name that stands in a window of its own. Absent: its `id` does. */
  seat?: string;
  /** The market this box shows, already worked out through its link. A box that follows no market ignores it. */
  market: MarketId;
  /** Another market, here and in every box of the same link. */
  show(market: MarketId): void;
  /** Whole pixels, without the head. Lay out for what you get, never for the window. */
  w: number;
  h: number;
  /** What the person chose in this box. It is kept, moved, copied and undone together with the layout. */
  chosen: S;
  choose(next: S): void;
  /** What was done on this chart, for its own Undo. */
  steps?: Steps;
}

/** One kind of box. `parts/index.ts` lists them all; the menu that adds a box and ⌘K read that list. */
export interface Part<S = unknown> {
  kind: string; // "chart", "book", "trades", "ticket", "positions", "orders", "watchlist", "account"
  name: string; // "Order book"
  /** It shows one market: then its head carries the market and the link. */
  market: boolean;
  /** The smallest it still works at, and the size it likes. */
  least: { w: number; h: number };
  likes: { w: number; h: number };
  first: S;
  /** Written as methods, so that one list holds boxes with different settings. */
  view(props: BoxProps<S>): ReactNode;
  /** What stands in the head beside the name: tabs, intervals. */
  head?(props: BoxProps<S>): ReactNode;
}

/** What the ticket holds at this moment. The chart draws it and can drag it. */
export interface Held {
  draft: Extract<Draft, { do: 'open' | 'ladder' }>;
  preview: Preview;
  /** `from` and `to`: the ends of the price band of a ladder, which has no one price. */
  move(what: 'price' | 'stop' | 'target' | 'from' | 'to', to: Dec): void;
}
/** Where the trade in the ticket starts: at its limit, or for several orders at their average once all of them filled. Null: not known, or the market. */
export const entryOf = ({ draft, preview }: Held): Dec | null => (draft.do === 'ladder' ? preview.average : draft.price) ?? null;
/**
 * What all of it would make at another price, before fees, having started at `from`. Several orders are counted one by one, each from its own price:
 * their average has a rounded last digit, and times the whole size that can be a cent. Null: how big it is isn't known.
 */
export const madeAt = ({ draft, preview }: Held, from: Dec, to: Dec): Dec | null =>
  draft.do === 'ladder' && preview.rungs
    ? add(...preview.rungs.map((one) => moved(draft.side, one.size, one.price, to)))
    : preview.size
      ? moved(draft.side, preview.size, from, to)
      : null;

/** The one pair of hands of the desk. */
export interface Hands {
  /** Somebody pressed a price in a chart, a book or the tape: the ticket takes it. `side` when the press said so. */
  press(market: MarketId, price: Dec, side?: 'long' | 'short', /** It becomes the price a stop entry waits for. */ breaks?: boolean): void;
  /** The ticket of this market waits for its stop: the next plain press on a price names it. */
  picks?(market: MarketId): boolean;
  /** The one review. Nothing is sent past it. */
  review(draft: Draft): void;
  /** Opens a position or an order to be changed. */
  open(what: Position | Order): void;
  /** Opens ⌘K with these words. */
  find?(words: string): void;
  held: Live<Held | null>;
}
export const HandsContext = createContext<Hands>(null!);
export const useHands = () => useContext(HandsContext);

/** What the frame adds to the head of a box. `Named` in `look/` draws it, so a head only says its own name. */
export interface Frame {
  /** The tabs of this place, instead of the name, when several boxes share it. */
  tabs: ReactNode;
  /** Its link and its market, when the desk holds more than one. */
  mark: ReactNode;
  menu: ReactNode;
}
export const FrameContext = createContext<Frame | null>(null);
export const useFrame = () => useContext(FrameContext);
/** What `chosen` of a chart may already hold when a set-up or ⌘K opens it. */
export interface ChartChosen {
  step?: import('../../plug').Step;
}
