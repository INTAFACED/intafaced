import type { ReactNode } from 'react';
import type { Resource } from '../../../../shared/resource';
import { MoneyText } from '../volt/parts';
import { refusalText } from '../refusal';
import { mc } from './copy';
import { bpsPercent } from './model';
import type { PartnerTerms } from './partner-terms-api';

type Terms = Resource<PartnerTerms>;

function Line({ label, terms, children }: { label: string; terms: Terms; children: (t: PartnerTerms) => ReactNode }) {
  const { t } = mc.useCopy();
  return (
    <p data-testid="partner-term">
      <strong>{label}</strong>{' '}
      {terms.status === 'ready'
        ? children(terms.data)
        : terms.status === 'loading'
          ? t('partnerReading')
          :
            refusalText(terms.failure)}
    </p>
  );
}

export function PartnerReserveLine({ terms }: { terms: Terms }) {
  const { t } = mc.useCopy();
  return (
    <Line label={t('partnerReserveLabel')} terms={terms}>
      {(p) =>
        p.reserveRule.known
          ? t('balReserveRule', { pct: bpsPercent(p.reserveRule.rollingReserveBps), days: p.reserveRule.holdDays })
          : t('partnerNotKnown')
      }
    </Line>
  );
}

export function PartnerShortfallLine({ terms }: { terms: Terms }) {
  const { t } = mc.useCopy();
  return (
    <Line label={t('partnerShortfallLabel')} terms={terms}>
      {(p) =>
        !p.shortfallCover.known
          ? t('partnerNotKnown')
          : p.shortfallCover.who === 'merchant'
            ? t('partnerCoverMerchant')
            : p.shortfallCover.who === 'partner'
              ? t('partnerCoverPartner')
              : t('partnerCoverHouse')
      }
    </Line>
  );
}

export function PartnerInstantPayoutLine({ terms, test }: { terms: Terms; test: boolean }) {
  const { t } = mc.useCopy();
  return (
    <Line label={t('partnerInstantLabel')} terms={terms}>
      {(p) =>
        !p.instantPayout.known ? (
          t('partnerNotKnown')
        ) : !p.instantPayout.offered ? (
          t('partnerNotOffered')
        ) : p.instantPayout.fee.known ? (
          <>
            {t('partnerInstantFee')} <MoneyText value={p.instantPayout.fee.amount} asset={p.instantPayout.fee.assetCode} test={test} />
          </>
        ) : (
          `${t('partnerInstantFee')} ${t('partnerNotKnown')}`
        )
      }
    </Line>
  );
}

export function PartnerCurrencyNotes({ terms, assets }: { terms: Terms; assets: readonly string[] }) {
  const { t } = mc.useCopy();
  if (terms.status !== 'ready' || !terms.data.currencies.known) return null;
  const offered = new Set(terms.data.currencies.offered);
  const missing = assets.filter((a) => !offered.has(a));
  if (missing.length === 0) return null;
  return (
    <ul className="lt-hint" aria-label={t('partnerCurrenciesLabel')}>
      {missing.map((a) => (
        <li key={a} data-testid="partner-currency-not-offered">
          {a}: {t('partnerNotOffered')}
        </li>
      ))}
    </ul>
  );
}
