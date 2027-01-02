/** Dollars of the own wallet that earn while they wait. The service says every sum here, and a screen adds nothing up itself. */
import type { Holding, Move, Overview, SavingsPlan } from '@intafaced/savings-contract';
import type { Dec, Live, Refused } from '../../plug.ts';

export type SavingsNow = Overview;
export type { Holding, Move, SavingsPlan };
/** What can happen to savings, tried out on a pool of one's own where money is only practice. */
export type TryOut = 'month' | 'dry' | 'calm' | 'loss';

export interface SavingsPart {
  /** Who is signed in. Null: a visitor. */
  readonly owner: { read(): string | null; watch(tell: () => void): () => void };
  /** Whether a wallet is open in this tab, and what happens next is signed by it. */
  readonly wallet: { read(): string | null; watch(tell: () => void): () => void };
  /** The name of a wallet they brought, while that one is open: it signs nothing for savings. Null: none of those is. */
  readonly brought?: { read(): string | null; watch(tell: () => void): () => void };
  /** Opens the one we made, whose dollars these are. */
  openOurs?(): Promise<void>;
  /** The last answer stays when none comes, and `asOf` in it says of when it is. */
  readonly now: Live<SavingsNow>;
  /** Switches it on, or changes what stays in the wallet. Null: done. */
  on(how: { readonly keep: Dec; readonly most: Dec }): Promise<Refused | null>;
  /** So much lies free in the wallet then, and what it lacks comes out of savings. Nothing is paid by it. Null: it is there. */
  bring(need: Dec): Promise<Refused | null>;
  /** Off at once, also when the wallet then signs nothing. */
  off(): Promise<Refused | null>;
  /** Off already (`canSignStop`): the one signature that ends their approval for good. It switches nothing off. Null: it is there, or nothing is left to end. */
  end(): Promise<Refused | null>;
  /** For Home: that signature is still missing. Null: nothing is. */
  readonly waits: Live<string | null>;
  attempt(what: TryOut): Promise<Refused | null>;
}
