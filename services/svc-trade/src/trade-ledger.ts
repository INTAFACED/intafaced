import type { LedgerClient, MemoryLedger } from '@intafaced/ledger-client';
import { recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';

export type TradeLedger = LedgerClient;

export function tradeLedgerOver<L extends Pick<MemoryLedger, 'post'>>(ledger: L): L & RecipePoster {
  return Object.assign(ledger, recipePosterOver(ledger));
}
