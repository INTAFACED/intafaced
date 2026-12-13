import { formatAmount } from '@intafaced/ledger-client';
import type { MerchantPartnerTerms } from '@intafaced/contracts';
import type { RailAdapter } from './rails/rail-adapter.js';
import { MetricsError } from './metrics/errors.js';
import { testAcquirerSwitchesAllowed } from './rails/posture.js';

export function readPartnerTerms(
  rails: readonly RailAdapter[],
  merchantId: string,
  env: Record<string, string | undefined> = process.env,
  now: Date = new Date(),
): MerchantPartnerTerms {
  const acquirer = rails.find((r) => typeof r.partnerTerms === 'function');
  if (!acquirer?.partnerTerms || acquirer.mode !== 'sandbox' || !testAcquirerSwitchesAllowed(env)) {
    throw new MetricsError('pay.partner_terms_unavailable', 'pay.partner_terms_unavailable');
  }
  const t = acquirer.partnerTerms(merchantId);
  const instant: MerchantPartnerTerms['instantPayout'] = !t.instantPayout.known
    ? { known: false }
    : !t.instantPayout.offered
      ? { known: true, offered: false }
      : {
          known: true,
          offered: true,
          fee: t.instantPayout.fee.known
            ? { known: true, amount: formatAmount(t.instantPayout.fee.amount), assetCode: t.instantPayout.fee.assetId }
            : { known: false },
        };
  return {
    merchantId,
    partner: 'TEST',
    asOf: now.toISOString(),
    reserveRule: t.reserveRule.known
      ? { known: true, rollingReserveBps: t.reserveRule.rollingReserveBps, holdDays: t.reserveRule.holdDays }
      : { known: false },
    shortfallCover: t.shortfallCover.known ? { known: true, who: t.shortfallCover.who } : { known: false },
    currencies: t.currencies.known ? { known: true, offered: [...t.currencies.offered] } : { known: false },
    instantPayout: instant,
  };
}
