import { parseAmount } from '@intafaced/ledger-client';

export type OmsArbPlanLegsInput = {
  readonly symbol: string;
  readonly amount: string;
  readonly buyVenueId: string;
  readonly sellVenueId: string;
  readonly inventory: { readonly prePositionedByVenue: Readonly<Record<string, boolean>> };
};

type OmsArbPlanLegRefuseReason = 'same_venue' | 'inventory_missing' | 'invalid_amount';

type OmsArbLeg = {
  readonly side: 'buy' | 'sell';
  readonly venueId: string;
  readonly symbol: string;
  readonly amount: string;
};

type OmsArbPlanLegsAccepted = {
  readonly ok: true;
  readonly atomic: false;
  readonly symbol: string;
  readonly amount: string;
  readonly legs: readonly [OmsArbLeg, OmsArbLeg];
};

type OmsArbPlanLegsRefusal = {
  readonly ok: false;
  readonly reason: OmsArbPlanLegRefuseReason;
  readonly detail: string;
};

export type OmsArbPlanLegsResult = OmsArbPlanLegsAccepted | OmsArbPlanLegsRefusal;

export function planOmsArbAtomicLegs(input: OmsArbPlanLegsInput): OmsArbPlanLegsResult {
  let amount;
  try {
    amount = parseAmount(input.amount);
  } catch {
    return { ok: false, reason: 'invalid_amount', detail: 'amount is not a decimal string' };
  }
  if (amount <= 0n) {
    return { ok: false, reason: 'invalid_amount', detail: 'amount must be positive' };
  }

  if (input.buyVenueId === input.sellVenueId) {
    return { ok: false, reason: 'same_venue', detail: 'buy and sell venue must differ' };
  }

  const buyReady = input.inventory.prePositionedByVenue[input.buyVenueId] === true;
  const sellReady = input.inventory.prePositionedByVenue[input.sellVenueId] === true;
  if (!buyReady || !sellReady) {
    return {
      ok: false,
      reason: 'inventory_missing',
      detail: 'both venues must be pre-positioned for cross-venue arb legs — refuse bridge fantasy',
    };
  }

  return {
    ok: true,
    atomic: false,
    symbol: input.symbol,
    amount: input.amount,
    legs: [
      { side: 'buy', venueId: input.buyVenueId, symbol: input.symbol, amount: input.amount },
      { side: 'sell', venueId: input.sellVenueId, symbol: input.symbol, amount: input.amount },
    ],
  };
}
