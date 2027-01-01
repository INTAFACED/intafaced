import type { Dec, Time } from '../plug.ts';

/** The spendable dollars of one UTC day. Each side is read independently of the movements. */
export interface CashLine {
  readonly id: string;
  readonly at: Time;
  readonly words: string;
  readonly amount: Dec;
}
export interface CashDay {
  readonly day: string;
  /** Last block covered by the wallet and savings reading. */
  readonly through: Time;
  readonly openingCash: Dec;
  readonly closingCash: Dec;
  /** Positive savings earnings below a whole cent. */
  readonly underCent?: true;
  readonly changes: readonly CashLine[];
  /** Already taken out when reserved. Never subtract again. */
  readonly fromAside: readonly CashLine[];
  readonly walletCash: Dec;
  readonly savingsCash: Dec;
  readonly spendingCash: Dec;
}
