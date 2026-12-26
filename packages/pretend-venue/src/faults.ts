import type { World } from './world.js';

/** What can go wrong between a caller and the venue. Everything is chosen with one dice, so the same seed gives the same run. */

/** One of the venue's servers. Together their shares are 1 or less; what is left goes to one that is up to date. */
export interface Server {
  /** The part of the reads it answers, from 0 to 1. */
  readonly share: number;
  /** How far it is behind, always or between two values. */
  readonly behindMs?: number | readonly [from: number, to: number];
  /** It stands still and catches up only once in so long. */
  readonly standsMs?: number;
}

/** What happens to one request.
 *  - `lost`: it never arrives. `lost answer`: it is done, and the connection is cut.
 *  - `cut`: the answer ends in the middle. `500`, `502`: a gateway's page; an action behind a 502 is done all the same.
 *  - `429`: turned away without counting. `null`: the answer is `null`. `unknown`: an order nobody knows, an empty list.
 *  - `hangs`: no answer ever. */
const FAULTS = ['lost', 'lost answer', 'cut', '500', '502', '429', 'null', 'unknown', 'hangs'] as const;
export type Fault = (typeof FAULTS)[number];
const isFault = (name: string): name is Fault => FAULTS.some((fault) => fault === name);

export interface Mix {
  readonly servers: readonly Server[];
  /** How often each fault happens to a read, from 0 to 1. */
  readonly reads: Readonly<Partial<Record<Fault, number>>>;
  /** The same for actions: orders, cancels, approvals. */
  readonly actions: Readonly<Partial<Record<Fault, number>>>;
  /** How long an answer travels. Answers overtake each other. Only on the real clock. */
  readonly travelMs: readonly [from: number, to: number];
  /** How often an answer takes the long way, and how long that is. */
  readonly slow: { readonly often: number; readonly ms: readonly [from: number, to: number] };
  /** How much later than it happened a row shows up in its list. */
  readonly late: { readonly fillsMs: number; readonly ledgerMs: number; readonly fundingMs: number; readonly ordersMs: number };
  /** How often an entry fills only partly, and how often in several pieces. */
  readonly partial: number;
  readonly pieces: number;
  /** Whether the venue's limit of 1,200 a minute counts. */
  readonly isLimited: boolean;
}

/** Nothing goes wrong by itself. For tests that set one fault at a time. */
export const CALM: Mix = {
  servers: [],
  reads: {},
  actions: {},
  travelMs: [0, 0],
  slow: { often: 0, ms: [0, 0] },
  late: { fillsMs: 0, ledgerMs: 0, fundingMs: 0, ordersMs: 0 },
  partial: 0,
  pieces: 0,
  isLimited: false,
};
/** An ordinary day at an ordinary venue. */
export const ORDINARY: Mix = {
  servers: [{ share: 0.25, behindMs: [200, 3_000] }],
  reads: { lost: 0.003, '502': 0.002, '500': 0.001 },
  actions: { lost: 0.003, 'lost answer': 0.005, '502': 0.002 },
  travelMs: [0, 15],
  slow: { often: 0.01, ms: [100, 1_000] },
  late: { fillsMs: 300, ledgerMs: 1_000, fundingMs: 1_000, ordersMs: 100 },
  partial: 0.03,
  pieces: 0.2,
  isLimited: true,
};
/** The worst day. */
export const RARE: Mix = {
  servers: [
    { share: 0.2, behindMs: [1_000, 30_000] },
    { share: 0.15, standsMs: 180_000 },
  ],
  reads: { lost: 0.02, 'lost answer': 0.02, cut: 0.01, '500': 0.01, '502': 0.01, '429': 0.02, null: 0.01, unknown: 0.02, hangs: 0.002 },
  actions: { lost: 0.04, 'lost answer': 0.06, cut: 0.01, '500': 0.01, '502': 0.02, '429': 0.02 },
  travelMs: [0, 60],
  slow: { often: 0.05, ms: [200, 4_000] },
  late: { fillsMs: 3_000, ledgerMs: 8_000, fundingMs: 8_000, ordersMs: 1_500 },
  partial: 0.15,
  pieces: 0.4,
  isLimited: true,
};
export const MIXES = { calm: CALM, ordinary: ORDINARY, rare: RARE } as const;
export type MixName = keyof typeof MIXES;

/** What one request is about, for a test that wants to hit exactly this one. */
export interface Asked {
  /** An info type, or the kind of an action: 'entry', 'stop', 'close', 'cancel', 'approveAgent'... */
  readonly what: string;
  readonly isAction: boolean;
  /** The account it is about. */
  readonly user: string | null;
  readonly body: Record<string, unknown>;
}
/** Something a test orders for certain requests. It stands before everything the mix does, and is used up after `times` requests. */
export interface Aim {
  /** An info type or the kind of an action, as in `Asked`. Left out: any request. */
  readonly what?: string;
  readonly user?: string;
  readonly when?: (asked: Asked) => boolean;
  /** How often. Left out: once. `Infinity`: from now on. */
  readonly times?: number;
  readonly fault?: Fault;
  /** It waits so long before it is done, or before its answer goes out. */
  readonly waitBeforeMs?: number;
  readonly waitAfterMs?: number;
  /** It is answered by a server that is so far behind, or that has stood still since this moment of the venue's clock. */
  readonly behindMs?: number;
  readonly asOf?: number;
  /** Called when it is hit, before the work. */
  readonly meanwhile?: (world: World) => void;
}

/** Which fault, if any: the chances are laid side by side. */
export function pick(chances: Readonly<Partial<Record<Fault, number>>>, roll: number): Fault | null {
  let from = 0;
  for (const [fault, chance] of Object.entries(chances)) {
    from += chance;
    if (roll < from) return isFault(fault) ? fault : null;
  }
  return null;
}
export const between = ([from, to]: readonly [number, number], roll: number): number => from + Math.floor(roll * (to - from));

/**
 * External: 1,200 request weight per minute and address. The real one counts by address; here everybody comes from one address, as services
 * on one server do.
 */
export class Limit {
  weight = 1_200;
  minuteMs = 60_000;
  /** What a turned-away caller is told to wait. null: nothing; nobody could confirm that the real venue says it. */
  retryAfterSeconds: number | null = 10;
  /** The most that was ever used in one minute, and the requests turned away. */
  most = 0;
  refused = 0;
  private spent: { at: number; weight: number }[] = [];
  used(now: number): number {
    this.spent = this.spent.filter((s) => s.at > now - this.minuteMs);
    return this.spent.reduce((n, s) => n + s.weight, 0);
  }
  admits(weight: number, now: number): boolean {
    if (this.used(now) + weight > this.weight) {
      this.refused += 1;
      return false;
    }
    this.add(weight, now);
    return true;
  }
  /** Weight that is only known once the answer is there: long lists weigh more. */
  add(weight: number, now: number): void {
    if (weight <= 0) return;
    this.spent.push({ at: now, weight });
    this.most = Math.max(this.most, this.used(now));
  }
  reset(): void {
    this.spent = [];
    this.most = 0;
    this.refused = 0;
  }
}
