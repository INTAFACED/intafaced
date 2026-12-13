import { Banner } from '@intafaced/ui/app';
import { held, useResource } from '../../../shared/resource';
import { classifyRefusal } from '../../../data/refusal-codes';
import { useSession } from '../../session';
import { defineCopy } from '../../../shared/i18n';
import { BANK_DORMANCY_NOTICES } from '@intafaced/contracts/bank-dormancy-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

const dormancyCopy = defineCopy('dormancy-notice', {
  noticed:
    'Dormancy fee notice: {fee} {asset} will be taken on {date}, because this account has had no activity for {days} days. Use it or withdraw your balance before then to avoid the fee.',
  withdraw: 'Withdraw your balance',
  skippedZero: 'No dormancy fee was taken on {date}: the balance was 0.',
  skippedInsufficient: 'No dormancy fee was taken on {date}: the balance was below the {fee} {asset} fee, and a fee is never part-charged.',
  cancelled: 'The dormancy fee due on {date} was cancelled: this account was used after the notice.',
  charged: 'A dormancy fee of {fee} {asset} was taken on {date}.',
  unread: 'Dormancy fee notices could not be read from the bank just now.',
});

type Notice = ProcedureOutput<typeof BANK_DORMANCY_NOTICES>[number];

export function DormancyNotice() {
  const { api, userId } = useSession();
  const { t } = dormancyCopy.useCopy();
  const read = useResource(() => (userId ? api.call(BANK_DORMANCY_NOTICES, undefined) : held<never>()), `dormancy-notices:${userId}`);
  const notice: Notice | null = read.resource.status === 'ready' ? (read.resource.data[0] ?? null) : null;
  const failure = read.resource.status === 'failed' ? read.resource.failure : null;
  const refused =
    failure && failure.code !== 'bank.dormancy_rule_unset' && classifyRefusal(failure.code) !== 'verify'
      ? (failure.code ?? failure.message)
      : null;
  if (refused)
    return (
      <p role="status" className="app-c12 app-pline" data-testid="dormancy-notice" data-state="unread" data-code={refused}>
        {t('unread')}
      </p>
    );
  if (!notice) return null;
  const words = { fee: notice.fee, asset: notice.assetId, date: notice.debitDate, days: String(notice.inactiveDays) };
  return (
    <div
      data-testid="dormancy-notice"
      data-state={notice.state}
      data-fee={notice.fee}
      data-debit-date={notice.debitDate}
      role={notice.state === 'noticed' ? 'alert' : undefined}
      className="app-c12"
    >
      {notice.state === 'noticed' ? (
        <Banner
          icon="clock"
          title={t('noticed', words)}
          actions={
            <a className="app-door" href={`/uc/withdraw?asset=${encodeURIComponent(notice.assetId)}`}>
              {t('withdraw')}
            </a>
          }
        />
      ) : (
        <Banner
          icon="clock"
          title={t(
            notice.state === 'skipped_zero'
              ? 'skippedZero'
              : notice.state === 'skipped_insufficient'
                ? 'skippedInsufficient'
                : notice.state === 'cancelled'
                  ? 'cancelled'
                  : 'charged',
            words,
          )}
        />
      )}
    </div>
  );
}
