import type {
  CheckoutMethodConnection,
  CheckoutMethodId,
  CheckoutMethodNotice,
  CheckoutMethodOffer,
  CheckoutMethodRule,
} from '@intafaced/contracts';
import { CHECKOUT_METHODS } from '@intafaced/contracts/merchant-checkout-methods';
import { FIAT_CURRENCIES } from '@intafaced/config';
import { parseAmount } from '@intafaced/ledger-client';
import { assertRailMayAcceptPublicPayment, PUBLIC_CHECKOUT_CAPABILITIES, type ValueMovementPolicy } from '../rails/posture.js';
import type { RailRegistry } from '../rails/registry.js';
import type { RailRoutingProfile } from '../routing/decide.js';

interface CatalogueEntry {
  readonly currencies: 'crypto' | 'fiat';
  readonly notice: CheckoutMethodNotice;
}

export const METHOD_CATALOGUE: Readonly<Record<CheckoutMethodId, CatalogueEntry>> = {
  crypto: { currencies: 'crypto', notice: 'rail.crypto' },
  card: { currencies: 'fiat', notice: 'rail.card' },
  bank_debit: { currencies: 'fiat', notice: 'rail.bank' },
  pay_later: { currencies: 'fiat', notice: 'rail.card' },
  bank_transfer: { currencies: 'fiat', notice: 'rail.bank' },
};

const FIAT = new Set(FIAT_CURRENCIES.map((c) => c.code.toUpperCase()));

export interface MethodRail {
  readonly countries: readonly string[];
}

export type MethodRails = ReadonlyMap<string, MethodRail>;

export function methodRailsOf(input: {
  readonly checkoutRails: readonly { readonly railId: string; readonly method: string }[];
  readonly profiles: readonly RailRoutingProfile[];
  readonly rails: RailRegistry;
  readonly policy: ValueMovementPolicy;
  readonly onlyRails?: readonly string[];
}): MethodRails {
  const out = new Map<string, { countries: string[] }>();
  for (const entry of input.checkoutRails) {
    const railId = entry.railId;
    const method = entry.method.trim().toLowerCase();
    if (input.onlyRails && !input.onlyRails.includes(railId)) continue;
    if (!input.rails.has(railId)) continue;
    const adapter = input.rails.get(railId);
    if (adapter.mode === 'absent' || !PUBLIC_CHECKOUT_CAPABILITIES.every((c) => adapter.capabilities.includes(c))) continue;
    try {
      assertRailMayAcceptPublicPayment(adapter, input.policy);
    } catch {
      continue;
    }
    const profile = input.profiles.find((p) => p.railId === railId);
    if (!profile?.methods?.some((m) => m.trim().toLowerCase() === method)) continue;
    const taken = out.get(method) ?? { countries: [] };
    for (const raw of profile.countries ?? []) {
      const country = raw.trim().toUpperCase();
      if (country && !taken.countries.includes(country)) taken.countries.push(country);
    }
    out.set(method, taken);
  }
  return out;
}

export function connectionOf(method: CheckoutMethodId, rails: MethodRails): CheckoutMethodConnection {
  return rails.has(method) ? { state: 'connected' } : { state: 'not_connected', notice: METHOD_CATALOGUE[method].notice };
}

export function defaultRules(rails: MethodRails): CheckoutMethodRule[] {
  return CHECKOUT_METHODS.map((method) => ({
    method,
    enabled: rails.has(method),
    ruleAsset: null,
    minAmount: null,
    maxAmount: null,
  }));
}

export interface OfferRequest {
  readonly country: string;
  readonly currency: string;
  readonly amount?: string;
}

export function offerFor(rules: readonly CheckoutMethodRule[], rails: MethodRails, request: OfferRequest): CheckoutMethodOffer {
  const currency = request.currency.trim().toUpperCase();
  const country = request.country.trim().toUpperCase();
  const isFiat = FIAT.has(currency);
  const amount = request.amount === undefined ? undefined : parseAmount(request.amount);
  const offered: CheckoutMethodOffer['offered'][number][] = [];
  const leftOut: CheckoutMethodOffer['leftOut'][number][] = [];
  for (const rule of rules) {
    const entry = METHOD_CATALOGUE[rule.method];
    const rail = rails.get(rule.method);
    const inRule = rule.ruleAsset !== null && rule.ruleAsset === currency && amount !== undefined;
    const reason = !rule.enabled
      ? 'off'
      : (entry.currencies === 'fiat') !== isFiat
        ? 'currency'
        : rail && !rail.countries.includes('*') && !rail.countries.includes(country)
          ? 'country'
          : inRule && rule.minAmount !== null && amount < parseAmount(rule.minAmount)
            ? 'below_min'
            : inRule && rule.maxAmount !== null && amount > parseAmount(rule.maxAmount)
              ? 'above_max'
              : null;
    if (reason) leftOut.push({ method: rule.method, reason });
    else offered.push({ method: rule.method, connection: connectionOf(rule.method, rails) });
  }
  return { offered, leftOut };
}

export function payableMethods(offer: CheckoutMethodOffer): CheckoutMethodId[] {
  return offer.offered.filter((o) => o.connection.state === 'connected').map((o) => o.method);
}
