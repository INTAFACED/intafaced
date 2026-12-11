import { formatAmount, recipes, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { postPayRecipe } from './ledger-receipt.js';

export const DISPUTE_FEE_NOTE = 'No dispute fee is configured on pay pricing. No fee is posted.';

export interface ChargebackPostInput {
  disputeId: string;
  paymentId: string;
  merchantId: string;
  merchantUserId: string;
  assetId: string;
  rail: string;
  fromClearing: Amount;
  fromMerchantBalance: Amount;
  settledPot?: 'proceeds' | 'user';
}

export interface ChargebackShortfallPostInput {
  disputeId: string;
  paymentId: string;
  merchantId: string;
  assetId: string;
  rail: string;
  amount: Amount;
}

export type ChargebackLedger = RecipePoster & Pick<LedgerClient, 'balance'>;

function chargebackWire(input: ChargebackPostInput) {
  return { ...input, fromClearing: formatAmount(input.fromClearing), fromMerchantBalance: formatAmount(input.fromMerchantBalance) };
}

function shortfallWire(input: ChargebackShortfallPostInput) {
  return { ...input, amount: formatAmount(input.amount) };
}

export async function postDisputeOpening(ledger: ChargebackLedger, input: ChargebackPostInput): Promise<{ txId: string }> {
  const tx = await postPayRecipe(ledger, { recipe: 'chargebackOpen', input: chargebackWire(input) });
  return { txId: tx.id };
}

export function disputeOpeningKey(input: ChargebackPostInput): string {
  return recipes.chargebackOpen(input).idempotencyKey;
}

export async function postDisputeShortfall(ledger: ChargebackLedger, input: ChargebackShortfallPostInput): Promise<{ txId: string }> {
  const tx = await postPayRecipe(ledger, { recipe: 'chargebackShortfall', input: shortfallWire(input) });
  return { txId: tx.id };
}

export function disputeShortfallKey(input: ChargebackShortfallPostInput): string {
  return recipes.chargebackShortfall(input).idempotencyKey;
}

export async function postDisputeWon(ledger: ChargebackLedger, input: ChargebackPostInput): Promise<{ txId: string }> {
  const tx = await postPayRecipe(ledger, { recipe: 'chargebackWon', input: chargebackWire(input) });
  return { txId: tx.id };
}

export function disputeWonKey(input: ChargebackPostInput): string {
  return recipes.chargebackWon(input).idempotencyKey;
}

export async function postDisputeShortfallRecovered(
  ledger: ChargebackLedger,
  input: ChargebackShortfallPostInput,
): Promise<{ txId: string }> {
  const tx = await postPayRecipe(ledger, { recipe: 'chargebackShortfallRecovered', input: shortfallWire(input) });
  return { txId: tx.id };
}

export function disputeShortfallRecoveredKey(input: ChargebackShortfallPostInput): string {
  return recipes.chargebackShortfallRecovered(input).idempotencyKey;
}

export function chargebackKeys(disputeId: string): {
  open: string;
  shortfall: string;
  won: string;
  recovered: string;
} {
  return {
    open: `pay.chargeback.open:${disputeId}`,
    shortfall: `pay.chargeback.shortfall:${disputeId}`,
    won: `pay.chargeback.won:${disputeId}`,
    recovered: `pay.chargeback.shortfall.recovered:${disputeId}`,
  };
}
