import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import { useKept } from '../../../../shared/kept';
import { useResource } from '../../../../shared/resource';
import { keyOf } from '../../../../shared/resource-key';
import type { LeadEarnings, RoomApi } from './api';
import { roomCopy } from './copy';
import { bpsText } from './desk';
import type { Failure } from './guard';
import { RANKINGS } from './LeaderDirectory';
import { EmptyState, KeyValue, PageSection, Table, type TableColumn } from './kit';
import { useLive } from './live';
import { InfoNote, RefusalNote } from './parts';
import { LeadAccount } from './LeadAccount';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

type FeeRow = LeadEarnings['items'][number];

export function LeadDesk({ api }: { api: RoomApi }) {
  const { timeZone } = usePreferences();
  const { t } = roomCopy.useCopy();
  const earnings = useLive((signal) => api.leadEarnings(signal), 'copy-lead-earnings', 30_000);
  const level = useLive((signal) => api.leadLevel(signal), 'copy-lead-level', 60_000);
  const [percent, setPercent] = useState('');
  const [ratio, setRatio] = useState('');
  const [shareRefusal, setShareRefusal] = useState<Failure | null>(null);
  const [ratioRefusal, setRatioRefusal] = useState<Failure | null>(null);

  const askShare = async () => {
    setShareRefusal(null);
    const result = await api.setProfitShare();
    if (!result.ok) setShareRefusal(result);
    earnings.reload();
  };
  const askRatio = async () => {
    setRatioRefusal(null);
    const result = await api.setMaxRatio();
    if (!result.ok) setRatioRefusal(result);
  };

  const columns: TableColumn<FeeRow>[] = [
    { id: 'fill', header: t('Fill'), value: (r) => `Fill ${r.venueFillId ?? r.fillId.slice(0, 8)}` },
    { id: 'asset', header: t('Asset'), value: (r) => r.assetId },
    { id: 'fee', header: t('Our fee on the fill'), numeric: true, value: (r) => r.feeOnFill, cell: (r) => displayAmount(r.feeOnFill) },
    { id: 'share', header: t('Share of the fee'), value: (r) => bpsText(String(r.appliedShareBps)) ?? '' },
    { id: 'amount', header: t('Fee share'), numeric: true, value: (r) => r.amount, cell: (r) => `${displayAmount(r.amount)} ${r.assetId}` },
    { id: 'owed', header: t('Recorded'), value: () => t('Owed by INTAFACED') },
    { id: 'at', header: t('Time'), value: (r) => stamp(r.at, timeZone) },
  ];
  const data = earnings.data;
  const earned = data
    ? data.totals.length > 0
      ? data.totals.map((x) => `${displayAmount(x.amount)} ${x.assetId}`).join(', ')
      : t('None recorded')
    : null;

  return (
    <>
      <LeadAccount api={api} />
      <PageSection title={t('Your earnings')} headingLevel={2}>
        {earnings.status === 'error' && earnings.failure ? <RefusalNote failure={earnings.failure} retry={earnings.reload} /> : null}
        <InfoNote>{data?.profitShare ?? t('Leaders are paid a share of the trading fee only, never a share of profit.')}</InfoNote>
        <KeyValue
          items={[
            { label: t('Fee share earned'), value: earned },
            {
              label: t('Leader’s share of the fee'),
              value: data ? (data.leaderShareBps === null ? t('Not approved') : (bpsText(data.leaderShareBps) ?? t('Not approved'))) : null,
            },
            { label: t('Profit share'), value: t('Not offered') },
          ]}
        />
        <Table
          label={t('Fee share history')}
          columns={columns}
          rows={data?.items ?? []}
          getRowId={(r) => `${r.followId}:${r.fillId}`}
          status={earnings.status}
          onRetry={earnings.reload}
          scroll
          emptyState={
            <EmptyState
              title={t('No fee share recorded')}
              reason={t('A row appears here for each copied fill whose trading fee you share.')}
            />
          }
        />
        <form
          className="lt-actions"
          onSubmit={(event) => {
            event.preventDefault();
            void askShare();
          }}
        >
          <DecimalInput label={t('Profit share, %')} value={percent} onValueChange={setPercent} precision={18} autoComplete="off" />
          <Button type="submit">{t('Set a profit share')}</Button>
        </form>
        {shareRefusal ? <RefusalNote failure={shareRefusal} /> : null}
      </PageSection>
      <PageSection title={t('Your level')} headingLevel={2}>
        {level.status === 'error' && level.failure ? <RefusalNote failure={level.failure} retry={level.reload} /> : null}
        <KeyValue
          items={[
            {
              label: t('Level'),
              value: level.data ? (level.data.level ?? t('Not set: the platform has not published level thresholds')) : null,
            },
            { label: t('Listing'), value: level.data ? (level.data.leaderRef ?? t('You are not a listed leader')) : null },
          ]}
        />
        <p className="lt-muted">{t('Maximum ratio: not set by the platform')}</p>
        <form
          className="lt-actions"
          onSubmit={(event) => {
            event.preventDefault();
            void askRatio();
          }}
        >
          <DecimalInput label={t('Maximum ratio')} value={ratio} onValueChange={setRatio} precision={18} autoComplete="off" />
          <Button type="submit">{t('Set a maximum ratio')}</Button>
        </form>
        {ratioRefusal ? <RefusalNote failure={ratioRefusal} /> : null}
      </PageSection>
    </>
  );
}

export function Leaderboard({ api }: { api: RoomApi }) {
  const { t } = roomCopy.useCopy();
  return (
    <PageSection title={t('Leaderboard')} headingLevel={2}>
      <EmptyState
        title={t('Leaders are not ranked by returns here.')}
        reason={t('Compare leaders in the directory by their own published facts. No list orders them by profit, return or copiers.')}
      />
      <ul className="cb-reasons" aria-label={t('Ranked categories')}>
        {RANKINGS.map((item) => (
          <RankedCategory key={item.label} api={api} item={item} />
        ))}
      </ul>
    </PageSection>
  );
}

function RankedCategory({ api, item }: { api: RoomApi; item: (typeof RANKINGS)[number] }) {
  const { t } = roomCopy.useCopy();
  const read = useResource(
    async (): Promise<{ ok: true; data: Failure | 'answered' }> => {
      const result = await api.rankedLeaders(item.ask);
      return { ok: true, data: result.ok ? 'answered' : result };
    },
    keyOf(api, item.label),
  );
  const answer = useKept(read.resource.status === 'ready' ? read.resource.data : null);
  return (
    <li>
      <strong>{t(item.label as 'Trending')}</strong>:{' '}
      {answer === null ? t('Asking') : answer === 'answered' ? t('Not shown') : t('Refused')}
      {answer && answer !== 'answered' ? <RefusalNote failure={answer} /> : null}
    </li>
  );
}
