import { useMemo, useState } from 'react';
import { type TaskEvent, type WelcomeChecklist as Checklist } from '@intafaced/contracts/campaigns-catalogue';
import { useApi } from '../session';
import { useResource } from '../../shared/resource';
import type { ApiResult } from '../../shared/api';
import { Button } from '@intafaced/ui/lit';
import { Empty, Failure, Loading } from './kit-parts';
import { RecordTable } from '../../shared/record/record-parts';
import { welcomeChecklistCopy } from './welcome-checklist-copy';
import { timeLeft } from './time-left';
import { CAMPAIGNS_TASKS_WELCOME_LIST, CAMPAIGNS_TASKS_WELCOME_CLAIM } from '@intafaced/contracts/campaigns-tasks-procedures';
import { dateTimeFormatter } from '@intafaced/i18n/display';

/**
 * The welcome checklist on /uc/promotion (CM-rewards-hub-03, J-campaigns-04): the account's
 * welcome window and each task, ticked by svc-campaigns from real events (verified, a USDC deposit from the connected
 * wallet the venue credited, a spot fill), with its reward ("not set" when blank) and a claim per task. Everything is read from svc-campaigns; after any
 * claim answer, or none, the list is read again, so a lost reply never sends a second claim.
 */

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const REFUSALS = [
  'campaigns.reward_unset',
  'campaigns.tasks_incomplete',
  'campaigns.claim_expired',
  'campaigns.window_unset',
  'campaigns.kyc_required',
  'campaigns.budget_exhausted',
  'campaigns.budget_asset_mismatch',
  'campaigns.hold_period_unset',
  'campaigns.participant_unread',
  'campaigns.reward_saga_unwired',
  'campaigns.welcome_none',
  'campaign.not_active',
  'campaigns.per_customer_limit_unset',
  'campaigns.customer_limit_reached',
  'campaigns.redemption_limit_reached',
] as const;
type Refusal = (typeof REFUSALS)[number];
const refusalOf = (code: string | undefined) => (REFUSALS as readonly string[]).find((c) => c === code) as Refusal | undefined;
const key = (code: string) => code.replace(/\./g, '_') as 'identity_verified';

function useFormat() {
  const { renderedLocale } = welcomeChecklistCopy.useCopy();
  return useMemo(() => {
    const time = dateTimeFormatter(
      {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'short',
      },
      renderedLocale,
    );
    return {
      when: (isoTime: string) => time.format(new Date(isoTime)),
      left: (seconds: number) => timeLeft(seconds, renderedLocale),
    };
  }, [renderedLocale]);
}

export function WelcomeChecklist() {
  const api = useApi();
  const { t } = welcomeChecklistCopy.useCopy();
  const list = useResource((signal) => api.call(CAMPAIGNS_TASKS_WELCOME_LIST, {}, { signal }), 'welcome-checklist');
  const [refusal, setRefusal] = useState<{ event: TaskEvent; result: Failed } | null>(null);
  const [busy, setBusy] = useState<TaskEvent | null>(null);
  const claim = async (event: TaskEvent) => {
    setBusy(event);
    const result = await api.call(CAMPAIGNS_TASKS_WELCOME_CLAIM, { event });
    setBusy(null);
    setRefusal(result.ok ? null : { event, result });
    list.reload();
  };
  const r = list.resource;
  return (
    <section className="lt-stack" aria-label={t('title')} data-testid="welcome-checklist" data-state={r.status}>
      <div className="lt-stack">
        <h2>{t('title')}</h2>
        <p className="lt-hint">{t('intro')}</p>
        {r.status === 'loading' ? (
          <Loading label={t('loading')} />
        ) : r.status === 'failed' ? (
          <div data-testid="welcome-failed">
            <Failure result={r.failure} retry={list.reload} />
          </div>
        ) : !r.data.campaign ? (
          <div data-testid="welcome-empty">
            <Empty
              title={t('emptyTitle')}
              action={
                <a className="lt-link" href="/campaigns">
                  {t('campaigns')}
                </a>
              }
            >
              {t('emptyBody')}
            </Empty>
          </div>
        ) : (
          <Tasks data={r.data} busy={busy} refusal={refusal} onClaim={(event) => void claim(event)} />
        )}
      </div>
    </section>
  );
}

function Tasks({
  data,
  busy,
  refusal,
  onClaim,
}: {
  data: Checklist;
  busy: TaskEvent | null;
  refusal: { event: TaskEvent; result: Failed } | null;
  onClaim: (event: TaskEvent) => void;
}) {
  const { t } = welcomeChecklistCopy.useCopy();
  const { when, left } = useFormat();
  const w = data.window!;
  const remaining = w.closesAt ? (new Date(w.closesAt).getTime() - Date.now()) / 1000 : 0;
  // Claims are taken only while the window is open and the campaign runs.
  const running = data.campaign!.state === 'active';
  const claimable = w.state === 'open' && running;
  return (
    <>
      <p data-testid="welcome-campaign" lang="und">
        <strong>{data.campaign!.name}</strong>
      </p>
      <p data-testid="welcome-window" data-state={w.state} data-opens={w.opensAt} data-closes={w.closesAt ?? ''}>
        <strong>{t('window')}</strong>:{' '}
        {w.state === 'unset' || !w.closesAt
          ? t('windowUnset')
          : w.state === 'expired'
            ? t('windowExpired', { opens: when(w.opensAt), closes: when(w.closesAt) })
            : t('windowOpen', { opens: when(w.opensAt), closes: when(w.closesAt), left: left(remaining) })}
      </p>
      {running ? null : (
        <p role="status" data-testid="welcome-campaign-state" data-state={data.campaign!.state}>
          {t('campaignNotRunning')}
        </p>
      )}
      <RecordTable label={t('listLabel')} headers={[t('colTask'), t('colReward'), t('colState'), t('colDetail')]}>
        {data.tasks.map((task) => {
          const failed = refusal?.event === task.event ? refusal.result : null;
          const code = failed ? refusalOf(failed.code) : undefined;
          return (
            <tr key={task.event} data-testid="welcome-task" data-event={task.event} data-state={task.state}>
              <td lang="und">{task.title}</td>
              <td lang="zxx" data-testid="welcome-reward">
                {task.reward ? `${task.reward.amount} ${task.reward.asset}` : t('rewardUnset')}
              </td>
              <td data-testid="welcome-state">{t(`state_${task.state}`)}</td>
              <td>
                <span data-testid="welcome-why">
                  {task.state === 'expired'
                    ? t('expiredWhy')
                    : task.record
                      ? task.record.state === 'posted' && task.record.postedAt
                        ? t('record_posted', { when: when(task.record.postedAt) })
                        : task.record.state === 'paid' && task.record.payout
                          ? t('record_paid', { wallet: task.record.payout.toWallet, when: when(task.record.payout.at) })
                          : task.record.state === 'owed' && task.record.owed
                            ? t('record_owed', { when: when(task.record.owed.at) })
                            : t('record_open', { state: task.record.state })
                      : task.doneAt
                        ? t('doneAt', { when: when(task.doneAt) })
                        : t(`openWhy_${key(task.event)}`)}
                </span>
                {task.event === 'pay.deposit' && task.state === 'open' && data.deposit ? (
                  <span data-testid="welcome-deposit-source" data-source={data.deposit.source} data-as-of={data.deposit.asOf ?? ''}>
                    {' '}
                    {data.deposit.source === 'no_wallet'
                      ? t('depositNoWallet')
                      : data.deposit.source === 'unread'
                        ? t('depositUnread')
                        : data.deposit.asOf
                          ? t('depositAsOf', { when: when(data.deposit.asOf) })
                          : null}
                  </span>
                ) : null}
                {/* A paid reward's chain transaction, in the app's explorer: it left our wallet for theirs, never a balance. */}
                {task.record?.payout ? (
                  <>
                    {' '}
                    <a
                      className="lt-link"
                      data-testid="welcome-chain-tx"
                      data-tx={task.record.payout.chainTx}
                      href={`/chain/tx/${encodeURIComponent(task.record.payout.chainTx)}`}
                      lang="zxx"
                    >
                      {t('chainTxLink', { tx: task.record.payout.chainTx })}
                    </a>
                  </>
                ) : null}
                {/* A posted reward's transaction is in the customer's own activity; a paid one's booking is ours, not theirs. */}
                {task.record?.ledgerTxId && task.record.state !== 'paid' ? (
                  <>
                    {' '}
                    <a
                      className="lt-link"
                      data-testid="welcome-tx"
                      data-tx={task.record.ledgerTxId}
                      href={`/money/activity/${encodeURIComponent(task.record.ledgerTxId)}`}
                    >
                      {t('txLink', { tx: task.record.ledgerTxId })}
                    </a>
                  </>
                ) : null}
                {claimable && (task.state === 'done' || task.record?.state === 'withheld') ? (
                  <>
                    {' '}
                    <Button
                      tone="primary"
                      onClick={() => onClaim(task.event)}
                      disabled={busy !== null}
                      aria-label={t('claimTask', { task: task.title })}
                    >
                      {busy === task.event ? t('claiming') : t('claim')}
                    </Button>
                  </>
                ) : null}
                {failed ? (
                  code ? (
                    <p role="status" className="lt-hint" data-testid="welcome-refusal" data-code={code}>
                      {t(`refusal_${key(code)}` as 'refusal_campaigns_reward_unset')}
                    </p>
                  ) : (
                    <Failure result={failed} />
                  )
                ) : null}
              </td>
            </tr>
          );
        })}
      </RecordTable>
    </>
  );
}
