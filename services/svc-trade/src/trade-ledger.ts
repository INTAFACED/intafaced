import type { LedgerClient, MemoryLedger } from '@intafaced/ledger-client';
import { recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';

/**
 * svc-trade's ledger: the shared `LedgerClient` (reads and the `postRecipe` door on the same signed transport and
 * budget, with no raw `post`). Kept apart from `ledger-client.ts`, which installs the pre-trade credit check when
 * imported: a test that only wraps a ledger must not change which limits apply.
 */
export type TradeLedger = LedgerClient;

/**
 * An in-memory ledger given the `postRecipe` door in process (in tests): the door builds each call with the same
 * builder the server runs, then hands it to this ledger's `post`, so a test books what the door books. The ledger
 * keeps every method it had.
 */
export function tradeLedgerOver<L extends Pick<MemoryLedger, 'post'>>(ledger: L): L & RecipePoster {
  return Object.assign(ledger, recipePosterOver(ledger));
}
