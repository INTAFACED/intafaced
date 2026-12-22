import type { ReactNode } from 'react';
import { Pane, PaneRow, PaneTabs, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import { MINING_PAYOUTS_MINE, MINING_TERMS, MINING_WINDOWS_PENDING, MINING_WORKERS_MINE } from '@intafaced/contracts/mining-procedures';
import { useApi } from '../../session';
import { num } from '../../../data/figures';
import { NO_FIGURE, formatAmount, parseAmount } from '../../../shared/money';
import { usePreferences } from '../../../shared/preferences';
import { useResource, type Resource } from '../../../shared/resource';
import { stamp } from '../../../shared/time';
import { miningCopy } from '../mining-copy';
import { miningDepthCopy } from '../mining-depth-copy';
import {
  bpsToPercent,
  knownTotals,
  type KnownTotals,
  type MinerWorkers,
  type PayoutPage,
  type PendingWindows,
  type PoolTerms,
} from '../mining-reads';
import { preservePaperHref } from '../trade-context';
import { miningDeskCopy } from './mining-desk-copy';
import '@intafaced/ui/app/rooms/agents.css';

const UNKNOWN = NO_FIGURE;
type MiningTab = 'Overview' | 'Workers' | 'Shares' | 'Rewards' | 'Status';
const TABS: readonly { id: MiningTab; href: string; key: 'tabOverview' | 'tabWorkers' | 'tabShares' | 'tabRewards' | 'tabStatus' }[] = [
  { id: 'Overview', href: '/mining', key: 'tabOverview' },
  { id: 'Workers', href: '/mining/workers', key: 'tabWorkers' },
  { id: 'Shares', href: '/mining/shares', key: 'tabShares' },
  { id: 'Rewards', href: '/mining/rewards', key: 'tabRewards' },
  { id: 'Status', href: '/mining/status', key: 'tabStatus' },
];

type MiningReads = {
  workers: Resource<MinerWorkers>;
  terms: Resource<PoolTerms>;
  pending: Resource<PendingWindows>;
  payouts: Resource<PayoutPage>;
};

function useMiningReads(): MiningReads {
  const api = useApi();
  const workers = useResource(
    (signal) => api.call(MINING_WORKERS_MINE, { windowMinutes: 60, limit: 50 }, { signal }),
    'mining-desk-workers',
  );
  const terms = useResource((signal) => api.call(MINING_TERMS, undefined, { signal }), 'mining-desk-terms');
  const pending = useResource((signal) => api.call(MINING_WINDOWS_PENDING, undefined, { signal }), 'mining-desk-pending');
  const payouts = useResource((signal) => api.call(MINING_PAYOUTS_MINE, { limit: 20 }, { signal }), 'mining-desk-payouts');
  return { workers: workers.resource, terms: terms.resource, pending: pending.resource, payouts: payouts.resource };
}

const ready = <T,>(resource: Resource<T>): T | null => (resource.status === 'ready' ? resource.data : null);
const totals = (known: KnownTotals | null) => {
  if (!known || known.state === 'unknown') return UNKNOWN;
  return known.state === 'none' ? '0' : known.sums.map((row) => `${num.exact(row.amount)} ${row.assetId}`).join(' + ');
};

function MiningFigures({ reads }: { reads: MiningReads }) {
  const { t } = miningDeskCopy.useCopy();
  const workers = ready(reads.workers);
  const terms = ready(reads.terms);
  const pending = ready(reads.pending);
  const payouts = ready(reads.payouts);
  const hashing = workers?.workers.filter((row) => row.hashrate !== null) ?? [];
  let rate = 0n;
  for (const row of hashing) if (row.hashrate !== null) rate += parseAmount(row.hashrate);
  const waiting = pending
    ? knownTotals(pending.windows.map((row) => ({ assetId: row.assetId, amount: row.estimate?.estimatedGross ?? null })))
    : null;
  const paid = payouts ? knownTotals(payouts.payouts) : null;
  const items: Stat[] = [
    {
      key: 'rate',
      label: t('figRate'),
      value: workers ? num.exact(formatAmount(rate)) : UNKNOWN,
      sub: t('figRateSub'),
    },
    {
      key: 'workers',
      label: t('figWorkers'),
      value: workers ? num.count(workers.workers.length) : UNKNOWN,
      sub: workers ? t('figWorkersSub', { hashing: num.count(hashing.length) }) : undefined,
    },
    { key: 'pending', label: t('figPending'), value: totals(waiting), sub: waiting?.missing ? t('figPendingPartial') : t('figPendingSub') },
    { key: 'paid', label: t('figPaid'), value: totals(paid), sub: paid?.missing ? t('figPaidPartial') : t('figPaidSub') },
    {
      key: 'fee',
      label: t('figFee'),
      value: terms ? (terms.feeBps === null ? t('unset') : `${bpsToPercent(terms.feeBps)}%`) : UNKNOWN,
    },
    {
      key: 'window',
      label: t('figWindow'),
      value: terms ? (terms.windowSize === null ? t('unset') : t('figWindowValue', { size: num.count(terms.windowSize) })) : UNKNOWN,
    },
  ];
  return <Stats lead items={items} label={t('figWorkers')} />;
}

export function MiningDesk({
  value,
  title,
  paper,
  side,
  main,
  journey,
}: {
  value: MiningTab;
  title: string;
  paper: boolean;
  side: readonly ReactNode[];
  main?: readonly ReactNode[];
  journey?: ReactNode;
}) {
  const depth = miningDepthCopy.useCopy();
  const { t } = miningDeskCopy.useCopy();
  const scope = miningCopy.useCopy().t('scope');
  const reads = useMiningReads();
  return (
    <div className="ag-room">
      <Workspace
        label={title}
        sideLabel={depth.t('tabStatus')}
        side={side.map((part, index) => (
          <div className="mn-side" key={index}>
            {part}
          </div>
        ))}
      >
        <Pane level={1} title={title} sub={<span>{scope}</span>} />
        <PaneTabs
          label={depth.t('sections')}
          value={value}
          tabs={TABS.map((tab) => ({ id: tab.id, label: depth.t(tab.key), href: preservePaperHref(tab.href, paper) }))}
        />
        <Pane label={depth.t('tabOverview')}>
          <MiningFigures reads={reads} />
        </Pane>
        {main ? (
          main.map((part, index) => (
            <Pane flush key={index} label={title}>
              <div className="mn-body">{part}</div>
            </Pane>
          ))
        ) : (
          <>
            <PaneRow cols="var(--ag-pair)">
              <Pane
                title={t('workersTitle')}
                tools={
                  <a className="ag-link" href={preservePaperHref('/mining/workers', paper)}>
                    {t('allWorkers')}
                  </a>
                }
                flush
              >
                <WorkersTable workers={reads.workers} limit={10} />
              </Pane>
              <Pane
                title={t('payoutsTitle')}
                tools={
                  <a className="ag-link" href={preservePaperHref('/mining/rewards', paper)}>
                    {t('allRewards')}
                  </a>
                }
                flush
              >
                <PayoutsTable payouts={reads.payouts} limit={10} />
              </Pane>
            </PaneRow>
            <Pane title={t('pendingTitle')} flush>
              <PendingTable pending={reads.pending} />
            </Pane>
            {journey ? (
              <Pane flush label={depth.t('journeyTitle')}>
                <div className="mn-journey">{journey}</div>
              </Pane>
            ) : null}
          </>
        )}
      </Workspace>
    </div>
  );
}

function WorkersTable({ workers, limit }: { workers: Resource<MinerWorkers>; limit?: number }) {
  const { t } = miningDeskCopy.useCopy();
  const { timeZone } = usePreferences();
  const data = ready(workers);
  if (!data) return <p className="ag-empty">{workers.status === 'loading' ? UNKNOWN : t('unread')}</p>;
  if (data.workers.length === 0) return <p className="ag-empty">{t('noWorkers')}</p>;
  return (
    <div className="ag-scroll">
      <table className="ag-table" aria-label={t('workersTitle')}>
        <thead>
          <tr>
            <th scope="col">{t('colWorker')}</th>
            <th scope="col" data-col="mode">
              {t('colMode')}
            </th>
            <th scope="col" data-num="">
              {t('colRate')}
            </th>
            <th scope="col" data-num="">
              {t('colDifficulty')}
            </th>
            <th scope="col" data-num="" data-col="since">
              {t('colSince')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.workers.slice(0, limit).map((row) => (
            <tr key={row.id} data-plain="">
              <th scope="row">
                <span className="ag-name">
                  <span className="ag-dot" data-on={row.hashrate !== null || undefined} aria-hidden="true" />
                  <bdi lang="zxx">{row.name}</bdi>
                </span>
              </th>
              <td data-col="mode">{t(`mode_${row.mode}`)}</td>
              <td data-num="">{row.hashrate !== null ? num.exact(row.hashrate) : <span className="app-t3">{t('noShares')}</span>}</td>
              <td data-num="">
                {row.minDifficulty !== null ? num.exact(row.minDifficulty) : <span className="app-t3">{t('poolDefault')}</span>}
              </td>
              <td data-num="" data-col="since" className="app-t2">
                {stamp(row.createdAt, timeZone)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PayoutsTable({ payouts, limit }: { payouts: Resource<PayoutPage>; limit?: number }) {
  const { t } = miningDeskCopy.useCopy();
  const { timeZone } = usePreferences();
  const data = ready(payouts);
  if (!data) return <p className="ag-empty">{payouts.status === 'loading' ? UNKNOWN : t('unread')}</p>;
  if (data.payouts.length === 0) return <p className="ag-empty">{t('noPayouts')}</p>;
  return (
    <div className="ag-scroll">
      <table className="ag-table" aria-label={t('payoutsTitle')}>
        <thead>
          <tr>
            <th scope="col">{t('colWindow')}</th>
            <th scope="col" data-num="">
              {t('colAmount')}
            </th>
            <th scope="col" data-num="">
              {t('colPaid')}
            </th>
            <th scope="col">{t('colRecord')}</th>
          </tr>
        </thead>
        <tbody>
          {data.payouts.slice(0, limit).map((row) => (
            <tr key={`${row.windowId}:${row.minerId}`} data-plain="">
              <th scope="row">
                <bdi lang="zxx">{row.windowId}</bdi>
              </th>
              <td data-num="">
                {row.amount !== null ? (
                  <>
                    {num.exact(row.amount)} <small>{row.assetId}</small>
                  </>
                ) : (
                  <span className="app-t3">{t('noCredit')}</span>
                )}
              </td>
              <td data-num="" className="app-t2">
                {row.paidAt ? stamp(row.paidAt, timeZone) : t('notPaid')}
              </td>
              <td>
                {row.ledgerTransactionId ? (
                  <bdi lang="zxx" className="app-t2">
                    {row.ledgerTransactionId}
                  </bdi>
                ) : (
                  <span className="app-t3">{row.ledgerReason === 'mining.ledger_unavailable' ? t('ledgerDown') : t('notRecorded')}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PendingTable({ pending }: { pending: Resource<PendingWindows> }) {
  const { t } = miningDeskCopy.useCopy();
  const data = ready(pending);
  if (!data) return <p className="ag-empty">{pending.status === 'loading' ? UNKNOWN : t('unread')}</p>;
  if (data.windows.length === 0) return <p className="ag-empty">{t('noPending')}</p>;
  const part = (mine: string, all: string | null) => {
    if (all === null) return UNKNOWN;
    const whole = parseAmount(all);
    if (whole <= 0n) return UNKNOWN;
    return num.share(formatAmount((parseAmount(mine) * parseAmount('1')) / whole));
  };
  return (
    <div className="ag-scroll">
      <table className="ag-table" aria-label={t('pendingTitle')}>
        <thead>
          <tr>
            <th scope="col">{t('colWindow')}</th>
            <th scope="col" data-num="">
              {t('colWeight')}
            </th>
            <th scope="col" data-num="">
              {t('colShare')}
            </th>
            <th scope="col" data-num="">
              {t('colReward')}
            </th>
            <th scope="col" data-num="">
              {t('colEstimate')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.windows.map((row) => (
            <tr key={row.windowId} data-plain="">
              <th scope="row">
                <bdi lang="zxx">{row.windowId}</bdi> <small>{t('open')}</small>
              </th>
              <td data-num="">{num.exact(row.callerWeight)}</td>
              <td data-num="">{part(row.callerWeight, row.totalWeight)}</td>
              <td data-num="">
                {row.reward !== null ? (
                  <>
                    {num.exact(row.reward)} <small>{row.assetId}</small>
                  </>
                ) : (
                  <span className="app-t3">{t('unset')}</span>
                )}
              </td>
              <td data-num="">
                {row.estimate ? (
                  <>
                    {num.exact(row.estimate.estimatedGross)} <small>{row.assetId}</small>
                  </>
                ) : (
                  <span className="app-t3">{UNKNOWN}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
