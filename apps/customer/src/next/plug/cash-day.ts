import type { Dec, Time } from '../plug.ts';

/** The spendable dollars of one UTC day. Each side is read independently of the movements. */
export interface CashLine {
  readonly id: string;
  readonly at: Time;
  readonly words: string;
  readonly amount: Dec;
}
/** A day whose midnight nobody can read any more. Its moves are known, its total and what savings earned aren't, so neither is here. */
export interface CashMoves {
  readonly day: string;
  /** Last block covered by the wallet and savings reading. */
  readonly through: Time;
  readonly opening: 'unread';
  /** Savings held something today, and what they earned is unknown. */
  readonly interestUnread?: true;
  readonly changes: readonly CashLine[];
  /** Already taken out when reserved. */
  readonly fromAside: readonly CashLine[];
}
export interface CashDay {
  readonly day: string;
  /** Last block covered by the wallet and savings reading. */
  readonly through: Time;
  /** Everything there was together, rounded down to the cent once, as "You can spend" is. */
  readonly openingCash: Dec;
  readonly closingCash: Dec;
  /** Positive savings earnings below a whole cent. */
  readonly underCent?: true;
  readonly changes: readonly CashLine[];
  /** Already taken out when reserved. Never subtract again. */
  readonly fromAside: readonly CashLine[];
  /** What closes the day in each place, exactly as it was read. Rounded one by one, fractions that make a whole cent together would be lost. */
  readonly walletCash: Dec;
  readonly savingsCash: Dec;
  readonly spendingCash: Dec;
}
