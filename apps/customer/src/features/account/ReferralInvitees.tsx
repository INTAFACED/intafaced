import { useMemo } from 'react';
import { type InviteeReward, type MyInvitee } from '@intafaced/contracts/campaigns-catalogue';
import { useApi } from '../session';
import { useResource } from '../../shared/resource';
import { Empty, Failure, Loading } from './kit-parts';
import { FirstState } from '@intafaced/ui/lit/templates';
import { Users } from 'lucide-react';
import { RecordTable } from '../../shared/record/record-parts';
import { referralInviteesCopy } from './referral-invitees-copy';
import { CAMPAIGNS_REFERRAL_INVITEES } from '@intafaced/contracts/campaigns-referral-procedures';
import { dateTimeFormatter } from '@intafaced/i18n/display';

/**
 * The referrer's invitees on /uc/promotion/mypromotion (CM-referral-02, J-campaigns-06 #1 #2): each one's place in the
 * order they joined, when, each step (verified, deposited, traded) done or not, and their state. svc-campaigns ticks the
 * steps from the invitee's own events and returns only this bounded summary: no name, handle, id, amount or event of the
 * invitee reaches this page. Once an invitee qualifies, each side's reward shows (CM-referral-03, J-campaigns-06 #3): the
 * referrer's own with why it waits and the chain transaction that paid it to their connected wallet, and the invitee's
 * state only, never where it was paid.
 */

const STEPS = ['verified', 'deposited', 'traded'] as const;
const COLUMN = { verified: 'colVerified', deposited: 'colDeposited', traded: 'colTraded' } as const;

function useWhen() {
  const { renderedLocale } = referralInviteesCopy.useCopy();
  return useMemo(() => {
    const f = dateTimeFormatter(
      {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      },
      renderedLocale,
    );
    return (iso: string) => f.format(new Date(iso));
  }, [renderedLocale]);
}

/** `first`: the invitees are what this view is for, so an empty list is drawn as the room's first state. */
export function ReferralInvitees({ first = false }: { first?: boolean } = {}) {
  const api = useApi();
  const { t } = referralInviteesCopy.useCopy();
  const list = useResource((signal) => api.call(CAMPAIGNS_REFERRAL_INVITEES, {}, { signal }), 'referral-invitees');
  const r = list.resource;
  return (
    <section className="lt-stack" aria-label={t('title')} data-testid="referral-invitees" data-state={r.status}>
      <div className="lt-stack">
        <h2>{t('title')}</h2>
        <p className="lt-hint">{t('intro')}</p>
        {r.status === 'loading' ? (
          <Loading label={t('loading')} />
        ) : r.status === 'failed' ? (
          <div data-testid="referral-invitees-failed">
            {r.failure.code === 'campaigns.store_unwired' ? (
              <p role="status" className="lt-hint">
                {t('refusal_campaigns_store_unwired')}
              </p>
            ) : (
              <Failure result={r.failure} retry={list.reload} />
            )}
          </div>
        ) : r.data.invitees.length === 0 ? (
          <div data-testid="referral-invitees-empty">
            {first ? (
              <FirstState
                icon={<Users size={24} />}
                title={t('emptyTitle')}
                body={t('emptyBody')}
                points={[t('firstPointJoined'), t('firstPointSteps'), t('firstPointPrivate')]}
                action={{ label: t('firstAction'), href: '/uc/promotion/mycards' }}
              />
            ) : (
              <Empty title={t('emptyTitle')}>{t('emptyBody')}</Empty>
            )}
          </div>
        ) : (
          <>
            <RecordTable
              label={t('listLabel')}
              headers={[t('colInvitee'), t('colJoined'), ...STEPS.map((s) => t(COLUMN[s])), t('colState'), t('colRewards')]}
            >
              {r.data.invitees.map((row) => (
                <Row key={row.place} row={row} />
              ))}
            </RecordTable>
            {r.data.total > r.data.invitees.length ? (
              <p className="lt-hint" data-testid="referral-invitees-more">
                {t('more', { shown: String(r.data.invitees.length), total: String(r.data.total) })}
              </p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function Row({ row }: { row: MyInvitee }) {
  const { t } = referralInviteesCopy.useCopy();
  const when = useWhen();
  const why =
    row.state === 'qualified' && row.qualifiedAt
      ? t('why_qualified', { when: when(row.qualifiedAt) })
      : row.state === 'no_programme'
        ? t('why_no_programme')
        : row.windowClosesAt
          ? t(row.state === 'window_closed' ? 'why_window_closed' : 'why_in_progress', { closes: when(row.windowClosesAt) })
          : '';
  return (
    <tr data-testid="referral-invitee" data-place={row.place} data-state={row.state}>
      <td>{t('invitee', { place: String(row.place) })}</td>
      <td>
        <time dateTime={row.attachedAt}>{when(row.attachedAt)}</time>
      </td>
      {STEPS.map((step) => (
        <td key={step} data-testid={`invitee-step-${step}`} data-done={row.steps[step] ? 'true' : 'false'}>
          {row.steps[step] ? t('stepDone') : t('stepOpen')}
        </td>
      ))}
      <td>
        <strong data-testid="invitee-state">{t(`state_${row.state}`)}</strong>
        {why ? (
          <span className="lt-hint" data-testid="invitee-why">
            {' '}
            {why}
          </span>
        ) : null}
        {row.programme ? (
          <span className="lt-hint" lang="und">
            {' '}
            {t('programme', { name: row.programme.name })}
          </span>
        ) : null}
      </td>
      <td data-testid="invitee-rewards">
        {row.rewards.mine || row.rewards.theirs ? (
          <>
            <Reward side="mine" reward={row.rewards.mine} />
            <Reward side="theirs" reward={row.rewards.theirs} />
          </>
        ) : (
          <span className="lt-hint">{t('rewardsNone')}</span>
        )}
      </td>
    </tr>
  );
}

/** Where a reward stands, in plain words; a state with none of its own reads as being recorded. */
const STATE_WORD: Partial<
  Record<InviteeReward['state'], 'rewardOwed' | 'rewardPaid' | 'rewardPendingFunding' | 'rewardWithheld' | 'rewardNotPaid'>
> = {
  owed: 'rewardOwed',
  paid: 'rewardPaid',
  pending_funding: 'rewardPendingFunding',
  withheld: 'rewardWithheld',
  failed: 'rewardNotPaid',
  forfeited: 'rewardNotPaid',
  cancelled: 'rewardNotPaid',
};

/** One side's reward: `mine` is the referrer's own, `theirs` the invitee's (its state only). */
function Reward({ side, reward }: { side: 'mine' | 'theirs'; reward: InviteeReward | null }) {
  const { t } = referralInviteesCopy.useCopy();
  if (!reward) return null;
  const what = t(side === 'mine' ? 'rewardMine' : 'rewardTheirs', { amount: reward.amount, asset: reward.asset });
  const where = t(STATE_WORD[reward.state] ?? 'rewardRecording');
  return (
    <p data-testid={`invitee-reward-${side}`} data-state={reward.state} data-reason={reward.reason ?? undefined}>
      <span lang="und">{what}</span> <strong>{where}</strong>
      {reward.reason && reward.state !== 'paid' && reward.reason !== 'campaigns.reward_payout_unavailable' ? (
        <span className="lt-hint"> {t('rewardWhy', { reason: reward.reason })}</span>
      ) : null}
      {reward.chainTx ? (
        <span className="lt-hint">
          {' '}
          {t('rewardChainTx')} <code data-testid="invitee-reward-chain-tx">{reward.chainTx}</code>
        </span>
      ) : null}
    </p>
  );
}
