import type { Change } from './changed.js';
import type { Dice, Provider, Usdc, World } from '@intafaced/pretend-chain';
import type { Book, Deal, Ending } from './book.js';
import type { Front } from './front.js';
import type { People } from './people.js';
import type { Station } from './power.js';
import type { ServiceLine } from './service-line.js';

/** What every part of a day shares: the network and its dollars, the people, the judge's book and the dice. */
export interface Town {
  readonly seed: number;
  readonly dice: Dice;
  readonly world: World;
  readonly usdc: Usdc;
  readonly book: Book;
  readonly people: People;
  /** Where the services of this day answer, by their folder. One part of the app that asks another finds it here. */
  readonly services: ReadonlyMap<string, string>;
  /** The line to a service that others of this day ask, by its folder. */
  readonly lines: ReadonlyMap<string, ServiceLine>;
  /** What each of these services hears of the network, by its folder. */
  nodesOf(service: string): readonly Provider[];
  /** Every service has looked whole rounds at a network that stands still. What is read in there has to lie in the branch that counts now. */
  still<T>(work: () => Promise<T>): Promise<T>;
  /** A folder for this day only, for files that a service reads at its start. */
  readonly folder: string;
  /** How often this service has started, and whether it runs now. Where there are two of it: whether one of them does. */
  power(service: string): { readonly on: boolean; readonly starts: number };
  /** Every service that runs has looked at the whole network twice since now. False: it took too long. */
  rounds(): Promise<boolean>;
  /** Some blocks, and every part of the app that sends something by itself has had its turn. */
  turn(): Promise<void>;
}
export interface Act {
  /** How often it happens beside the others. */
  readonly weight: number;
  readonly does: () => Promise<unknown>;
}

/** One of our services as a part of the day: what people do with it, and what it is asked to be true. */
export interface Part {
  readonly front: Pick<Front<never>, 'faults' | 'late' | 'calls' | 'arrive'>;
  readonly acts: readonly Act[];
  /** People pay nothing by it themselves on this day: the other parts do. */
  readonly isQuiet?: boolean;
  /** Once, as soon as it runs. */
  begins(): Promise<void>;
  /** After each step: some of what it says is read, and held against the book. */
  looks(): Promise<void>;
  /** The network stands still, and every service has seen where: all that is said to have arrived is read once. */
  reads?(): Promise<void>;
  /** What is still under way. Something planned for a day that hasn't come doesn't count, and says so. */
  unsettled(): Promise<string[]>;
  /** Nothing goes wrong any more and everybody has the money: they do what somebody would who wants what they bought. */
  catchesUp?(): Promise<void>;
  /**
   * What ended something that was taken, if anything did: they stopped, the seller ended it, a freeze came between, or a month before it never came. The book
   * looks for itself whether that is so, and the part sees that whoever paid is told it is over for good. What was signed for more than it costs isn't one of
   * them: that has to leave, at the lower price.
   */
  endedBy?(deal: Deal): Ending | undefined;
  /** One of its services hands this to the network at this moment. */
  handsIn?(deal: Deal): void;
  /** All is over, and what it says now has to be all of what happened. */
  last(): Promise<void>;
  /**
   * After that, without any dice: what needs several things at one moment, and so hardly ever happens on a day. By people of their own, one after the other.
   */
  readonly scenes?: Readonly<Record<string, () => Promise<void>>>;
}
export interface PartKind {
  /** What it is called in a round, and what its payments carry. */
  readonly name: string;
  /** The folder in `services`. */
  readonly service: string;
  /** Services that it asks, if they are part of the day. They begin before it. */
  readonly asks?: readonly string[];
  /** Money goes back by it too, and a round in which none did says nothing. */
  readonly givesBack?: boolean;
  /**
   * One line of the built service that is shut outside of our own practice network, and that a day has to have open. Everything else is played as it is built.
   */
  readonly opens?: Change & { readonly name: string };
  /** What this service is started with. `node`: where it finds the network. */
  settings(town: Town, node: string): Readonly<Record<string, string>>;
  open(town: Town, stations: readonly Station[]): Part;
}
