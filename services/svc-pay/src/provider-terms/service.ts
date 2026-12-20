import { formatAmount, MoneyError, parseAmount, type Amount, type AmountString } from '@intafaced/ledger-client';
import type {
  ProviderFeeLine,
  ProviderRounding,
  ProviderTermsEvent,
  ProviderTermsList,
  ProviderTermsQuote,
  ProviderTermsQuoteInput,
  ProviderTermsSetInput,
  ProviderTermsView,
} from '@intafaced/contracts/pay-provider-terms-procedures';
import { ProviderTermsError } from './errors.js';
import { contractedFee, fitsDecimals, reserveHeld, type RollingReserve } from './math.js';
import type { ProviderTermsStore } from './store.js';
import { assertTermsValid } from './terms.js';

export const PROVIDER_TERMS_HISTORY_LIMIT = 50;

export interface ProviderFeeAnswer {
  readonly providerId: string;
  readonly termsVersion: number;
  readonly assetCode: string;
  readonly fee: AmountString;
}

export type ProviderReserveAnswer =
  | { readonly providerId: string; readonly termsVersion: number; readonly kind: 'none' }
  | {
      readonly providerId: string;
      readonly termsVersion: number;
      readonly kind: 'rolling';
      readonly held: AmountString;
      readonly holdDays: number;
      readonly basis: RollingReserve['basis'];
    };

interface Priced {
  readonly terms: ProviderTermsView;
  readonly line: ProviderFeeLine;
  readonly rounding: ProviderRounding;
  readonly amount: Amount;
  readonly fee: Amount;
}

function amountOf(value: AmountString | Amount): Amount {
  try {
    return parseAmount(value);
  } catch (err) {
    if (err instanceof MoneyError) throw new ProviderTermsError('pay.provider_amount_invalid', err.message);
    throw err;
  }
}

function asAmountString(value: Amount): AmountString {
  return formatAmount(amountOf(value));
}

export class ProviderTermsService {
  constructor(private readonly store: ProviderTermsStore) {}

  async list(): Promise<ProviderTermsList> {
    return { providers: await this.store.list() };
  }

  async history(providerId: string | undefined, limit: number = PROVIDER_TERMS_HISTORY_LIMIT): Promise<ProviderTermsEvent[]> {
    return this.store.history(providerId, limit);
  }

  async set(actorId: string, input: ProviderTermsSetInput): Promise<ProviderTermsView> {
    const terms = { providerId: input.providerId, fees: input.fees, rounding: input.rounding, reserve: input.reserve };
    assertTermsValid(terms);
    return this.store.save({ terms, expectedVersion: input.expectedVersion, actorId, reason: input.reason.trim() });
  }

  async terms(providerId: string): Promise<ProviderTermsView> {
    const terms = await this.store.get(providerId);
    if (!terms) throw new ProviderTermsError('pay.provider_terms_unset', `No terms are recorded for provider ${providerId}`);
    return terms;
  }

  async contractedFee(providerId: string, assetCode: string, amount: AmountString): Promise<ProviderFeeAnswer> {
    const priced = await this.price(providerId, assetCode, amount);
    return { providerId, termsVersion: priced.terms.version, assetCode, fee: asAmountString(priced.fee) };
  }

  async reserveHeld(providerId: string, assetCode: string, amount: AmountString): Promise<ProviderReserveAnswer> {
    const priced = await this.price(providerId, assetCode, amount);
    return this.reserveOf(priced);
  }

  async quote(input: ProviderTermsQuoteInput): Promise<ProviderTermsQuote> {
    const priced = await this.price(input.providerId, input.assetCode, input.amount);
    const reserve = this.reserveOf(priced);
    return {
      providerId: input.providerId,
      termsVersion: priced.terms.version,
      assetCode: input.assetCode,
      amount: formatAmount(priced.amount),
      fee: asAmountString(priced.fee),
      net: formatAmount(priced.amount - priced.fee),
      reserve:
        reserve.kind === 'none'
          ? { kind: 'none' }
          : { kind: 'rolling', held: reserve.held, holdDays: reserve.holdDays, basis: reserve.basis },
    };
  }

  private reserveOf(priced: Priced): ProviderReserveAnswer {
    const { terms } = priced;
    if (terms.reserve === null) {
      throw new ProviderTermsError('pay.provider_reserve_terms_unset', `The reserve terms for provider ${terms.providerId} are not set`);
    }
    if (terms.reserve.kind === 'none') return { providerId: terms.providerId, termsVersion: terms.version, kind: 'none' };
    const held = reserveHeld({
      amount: priced.amount,
      fee: priced.fee,
      reserve: terms.reserve,
      decimals: priced.line.decimals,
      rounding: priced.rounding,
    });
    return {
      providerId: terms.providerId,
      termsVersion: terms.version,
      kind: 'rolling',
      held: formatAmount(held),
      holdDays: terms.reserve.holdDays,
      basis: terms.reserve.basis,
    };
  }

  private async price(providerId: string, assetCode: string, amountText: AmountString): Promise<Priced> {
    const amount = amountOf(amountText);
    if (amount < 0n) throw new ProviderTermsError('pay.provider_amount_invalid', 'A provider charges on a non-negative amount');
    const terms = await this.terms(providerId);
    if (terms.fees === null) {
      throw new ProviderTermsError('pay.provider_fee_schedule_unset', `The fee schedule for provider ${providerId} is not set`);
    }
    const line = terms.fees.find((l) => l.assetCode === assetCode);
    if (!line) {
      throw new ProviderTermsError(
        'pay.provider_fee_asset_unset',
        `The fee schedule for provider ${providerId} has no line for ${assetCode}`,
      );
    }
    if (terms.rounding === null) {
      throw new ProviderTermsError('pay.provider_rounding_unset', `How provider ${providerId} rounds is not set`);
    }
    if (!fitsDecimals(amount, line.decimals)) {
      throw new ProviderTermsError(
        'pay.provider_amount_precision',
        `Provider ${providerId} settles ${assetCode} in ${line.decimals} decimal places; the amount has more`,
      );
    }
    return { terms, line, rounding: terms.rounding, amount, fee: contractedFee(amount, line, terms.rounding) };
  }
}
