import { Stats, type Stat } from '@intafaced/ui/app';
import { num } from '../../../data/figures';
import { shareOf } from '../positions/risk-math';
import type { AsOf, VenueAccountSummary } from '../venue-api';
import { Amount, Percent } from '../screen/records/figures';
import { RecordsUnowned } from '../screen/records/RecordsUnowned';
import { recordsCopy } from '../screen/records/records-copy';
import type { PartnerFree } from './move-route';
import { accountRecordsCopy } from './account-records-copy';
import { tradingAccountCopy } from './trading-account-copy';

/** External: The trading account's figures at a glance, as the venue and the spending partner report them; what neither gives says so. */
export function AccountStrip({ summary, spending }: { summary: AsOf<VenueAccountSummary> | null; spending: PartnerFree | null }) {
  const { t } = accountRecordsCopy.useCopy();
  const s = summary?.value ?? null;
  const asset = s?.asset ?? '';
  const share = shareOf(s?.usedMargin ?? null, s?.equity ?? null);
  const items: Stat[] = [
    { key: 'equity', label: t('equity'), value: <Amount value={s?.equity} asset={asset} /> },
    { key: 'free', label: t('free'), value: <Amount value={s?.free} asset={asset} /> },
    {
      key: 'used',
      label: t('used'),
      value: <Amount value={s?.usedMargin} asset={asset} />,
      sub: share === null ? undefined : t('usedSub', { share: num.share(share) }),
    },
    {
      key: 'ratio',
      label: t('ratio'),
      value: <Percent value={s?.marginRatio.known ? s.marginRatio.value : null} />,
      sub: t('ratioSub'),
    },
    { key: 'withdrawable', label: t('withdrawable'), value: <Amount value={s?.withdrawable} asset={asset} /> },
    {
      key: 'spending',
      label: t('spending'),
      value: <Amount value={spending?.free} />,
      sub: spending ? t('spendingSub', { partner: spending.partner }) : undefined,
    },
  ];
  return (
    <section className="rec-strip" aria-label={t('strip')}>
      <Stats items={items} label={t('strip')} />
    </section>
  );
}

export function AccountWaiting() {
  const { t } = tradingAccountCopy.useCopy();
  const r = accountRecordsCopy.useCopy().t;
  const c = recordsCopy.useCopy().t;
  return (
    <RecordsUnowned
      label={r('strip')}
      stats={[r('equity'), r('free'), r('used'), r('ratio'), r('withdrawable'), r('spending')]}
      columns={[c('cAsset'), c('cFree'), c('cLocked'), c('cTotal')]}
      lead={t('connectFirst')}
      panes={[
        { title: r('valueTitle'), columns: [r('valueStart'), r('valueNow'), r('valueChange'), r('valueResult')] },
        { title: r('posTitle'), columns: [c('cMarket'), c('cSide'), r('posMargin'), r('posUnrealised')] },
        { title: r('costTitle'), columns: [r('costFunding'), r('costFees'), r('costBuilder'), r('costRealised')] },
      ]}
    >
      <p className="rec-lead" data-testid="liquidation-line">
        {t('liquidationLine')}
      </p>
    </RecordsUnowned>
  );
}
