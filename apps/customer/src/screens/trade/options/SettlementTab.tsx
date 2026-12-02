import { EmptyState } from '@intafaced/ui/lit';
import { KeyValue } from '@intafaced/ui/lit/templates';
import type { Loadable } from '../rooms/ui';
import type { OptionsPolicy } from '../rooms/api';
import { Freshness } from '../rooms/RoomNotices';
import { asOfOf } from '../rooms/read';
import { optionsCopy } from './copy';
import { kvRows, RefusedRegion } from './shared';

export function SettlementTab({ policy }: { policy: Loadable<OptionsPolicy> }) {
  const { t } = optionsCopy.useCopy();
  if (policy.status === 'refused') return <RefusedRegion code={policy.code} />;
  const p = policy.status === 'ready' ? policy.data : null;
  return (
    <div className="lt-stack">
      <div className="flex items-center justify-between gap-3">
        <h3 className="m-0 text-md font-medium text-fg">{t('Settlement and exercise')}</h3>
        <Freshness asOf={asOfOf(policy)} />
      </div>
      <KeyValue
        rows={kvRows([
          { label: t('Settlement asset'), value: p ? (p.settlementAssetLawStamped ? t('Published') : t('Not published')) : null },
          { label: t('Settlement price source'), value: p ? (p.settlementFixingConfigured ? t('Set up') : t('Not set up')) : null },
          { label: t('Style'), value: p ? (p.europeanOnly ? t('European: exercised at expiry only') : t('Other')) : null },
          { label: t('Collateral'), value: p ? (p.fullCollateralV1 ? t('Full collateral') : t('Other')) : null },
          { label: t('Exercise and expiry runs'), value: null, hint: t('Jobs hint') },
        ])}
      />
      <p className="lt-hint">{t('Expiry price rule')}</p>
      <p className="lt-hint">{t('Result names')}</p>
      <EmptyState title={t('Exercise history not published')} body={t('Exercise history blocker')} />
    </div>
  );
}
