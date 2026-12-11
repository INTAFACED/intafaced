import type { Resource } from '../../../../shared/resource';
import { EntityList, Loading, MoneyText, Section } from '../volt/parts';
import { MoneyFailure } from './kit-parts';
import { mc } from './copy';
import type { SettlementAssets } from './settlement-assets-api';
import type { PartnerTerms } from './partner-terms-api';
import { PartnerCurrencyNotes } from './PartnerTerms';

type Row = { assetCode: string; clearing: string; available: string };

export function AllBalances({
  held,
  enabled,
  partner,
  retry,
  test,
}: {
  held: readonly Row[];
  enabled: Resource<SettlementAssets>;
  partner?: Resource<PartnerTerms>;
  retry: () => void;
  test: boolean;
}) {
  const { t } = mc.useCopy();
  const extra = enabled.status === 'ready' ? enabled.data.assets.filter((a) => !held.some((h) => h.assetCode === a.assetCode)) : [];
  const rows = [...held, ...extra];
  return (
    <Section title={t('balAllTitle')} description={held.length === 0 && enabled.status === 'ready' ? t('balAllZeroBody') : undefined}>
      {rows.length > 0 && (
        <EntityList
          label={t('balAllTitle')}
          rows={rows}
          rowKey={(b) => b.assetCode}
          columns={[
            { header: t('colAsset'), cell: (b) => b.assetCode },
            { header: t('balAvailable'), cell: (b) => <MoneyText value={b.available} asset={b.assetCode} test={test} /> },
            { header: t('balClearing'), cell: (b) => <MoneyText value={b.clearing} asset={b.assetCode} test={test} /> },
          ]}
        />
      )}
      {partner && <PartnerCurrencyNotes terms={partner} assets={rows.map((r) => r.assetCode)} />}
      {enabled.status === 'loading' && held.length === 0 && <Loading rows={2} />}
      {enabled.status === 'failed' && <MoneyFailure result={enabled.failure} retry={retry} />}
    </Section>
  );
}
