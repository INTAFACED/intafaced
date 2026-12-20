import { formatAmount, MoneyError, parseAmount } from '@intafaced/ledger-client';
import type { ProviderTerms, ProviderTermsView } from '@intafaced/contracts/pay-provider-terms-procedures';
import { ProviderTermsError } from './errors.js';
import { fitsDecimals, percentUnits } from './math.js';

export interface ProviderTermsChange {
  readonly terms: ProviderTerms;
  readonly expectedVersion: number | null;
  readonly actorId: string;
  readonly reason: string;
}

export function percentText(stored: string): string {
  const [whole = '', fraction = ''] = stored.split('.');
  const int = whole.replace(/^0+(?=\d)/, '');
  const frac = fraction.replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

function amountOf(text: string): bigint {
  try {
    return parseAmount(text);
  } catch (err) {
    if (err instanceof MoneyError) throw new ProviderTermsError('pay.provider_amount_invalid', err.message);
    throw err;
  }
}

export function normalizeTerms(terms: ProviderTerms): ProviderTerms {
  return {
    providerId: terms.providerId,
    fees:
      terms.fees === null
        ? null
        : terms.fees
            .map((l) => ({
              assetCode: l.assetCode,
              decimals: l.decimals,
              percent: percentText(l.percent),
              fixed: formatAmount(amountOf(l.fixed)),
            }))
            .sort((a, b) => (a.assetCode < b.assetCode ? -1 : a.assetCode > b.assetCode ? 1 : 0)),
    rounding: terms.rounding,
    reserve:
      terms.reserve === null
        ? null
        : terms.reserve.kind === 'none'
          ? { kind: 'none' }
          : { kind: 'rolling', percent: percentText(terms.reserve.percent), holdDays: terms.reserve.holdDays, basis: terms.reserve.basis },
  };
}

export function assertTermsValid(terms: ProviderTerms): void {
  const seen = new Set<string>();
  for (const line of terms.fees ?? []) {
    if (seen.has(line.assetCode)) {
      throw new ProviderTermsError('pay.provider_fee_asset_twice', `The fee schedule lists ${line.assetCode} twice`);
    }
    seen.add(line.assetCode);
    if (!fitsDecimals(amountOf(line.fixed), line.decimals)) {
      throw new ProviderTermsError(
        'pay.provider_fee_fixed_precision',
        `The fixed fee for ${line.assetCode} has more than ${line.decimals} decimal places`,
      );
    }
  }
  if (terms.reserve?.kind === 'rolling' && percentUnits(terms.reserve.percent) === 0n) {
    throw new ProviderTermsError('pay.provider_reserve_percent_zero', 'A rolling reserve of 0% is no reserve: record it as none');
  }
}

export function canonicalTerms(terms: ProviderTerms): string {
  const t = normalizeTerms(terms);
  return JSON.stringify([
    t.providerId,
    t.fees?.map((l) => [l.assetCode, l.decimals, l.percent, l.fixed]) ?? null,
    t.rounding,
    t.reserve === null ? null : t.reserve.kind === 'none' ? ['none'] : ['rolling', t.reserve.percent, t.reserve.holdDays, t.reserve.basis],
  ]);
}

export function termsOfView(view: ProviderTermsView): ProviderTerms {
  return { providerId: view.providerId, fees: view.fees, rounding: view.rounding, reserve: view.reserve };
}

export function decideSave(before: ProviderTermsView | null, change: ProviderTermsChange): void {
  const id = change.terms.providerId;
  if (change.expectedVersion === null) {
    if (before) throw new ProviderTermsError('pay.provider_terms_exists', `Terms for ${id} exist; send their current version to edit them`);
    return;
  }
  if (!before) throw new ProviderTermsError('pay.provider_terms_not_found', `No terms are recorded for ${id}`);
  if (before.version !== change.expectedVersion) {
    throw new ProviderTermsError(
      'pay.provider_terms_version_conflict',
      `The terms for ${id} changed since you loaded them; reload and retry`,
    );
  }
  if (canonicalTerms(termsOfView(before)) === canonicalTerms(change.terms)) {
    throw new ProviderTermsError('pay.provider_terms_unchanged', `The terms for ${id} already read exactly that`);
  }
}
