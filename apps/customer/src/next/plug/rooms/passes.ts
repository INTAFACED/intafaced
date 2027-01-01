/** Passes of shops that take nothing of ours: bought out of the own wallet, and shown at their till. */
import type { Pass, PassShop } from '@intafaced/personal-pay-contract';
import type { Dec, Live } from '../../plug.ts';
import type { Held } from '../more.ts';

export type { Pass, PassShop };
/** What somebody read before they held: the shop, what stands on its till, and the pass they chose for it. It costs what it is worth. */
export interface PassAsked {
  readonly shop: PassShop;
  readonly price: Dec;
  readonly face: Dec;
}
export interface PassesPart {
  readonly owner: { read(): string | null; watch(tell: () => void): () => void };
  /** None: nobody supplies any here. */
  shops(): Promise<readonly PassShop[]>;
  /** Signs exactly this pass, once. It throws only where it is certain that nothing left. */
  buy(id: string, asked: PassAsked): Promise<void>;
  /** Every pass they signed for. */
  readonly all: Live<readonly Pass[]>;
  /** Null: there is no such pass. */
  look(id: string): Promise<Pass | null>;
  /** What its till reads. From then on it stays in this page, also without a connection, until they sign out or close it. */
  code(id: string): Promise<string>;
  /** The same, if it lies here already. */
  lies(id: string): { readonly pass: Pass; readonly code: string } | null;
  /** How much of it they have paid with by now, all in all. */
  used(pass: Pass, used: Dec): Promise<Pass>;
  /** "$1.53 left on 1 shop pass." Null: nothing is. */
  readonly left: Live<string | null>;
  /** Those with something left on them, as Search finds them. */
  readonly held: Live<readonly Held[]>;
}
