import { useRef, useState } from 'react';
import { useLinkToken } from '../../shared/link-token';
import { Button, Page } from '../../shared/ui';
import { useSession } from '../session';
import { date } from './components';
import { type Destination } from './contracts';
import { moneyRefusalWords } from './money-refusal-copy';
import { WithdrawStepUp } from './WithdrawStepUp';
import { shortenAddress } from './withdraw-model';
import { withdrawalCopy } from './withdrawal-copy';
import './bank-depth.css';
import { BANK_RAMPS_DESTINATIONS_APPROVAL_CONFIRM_LINK } from '@intafaced/contracts/bank-ramps-procedures';

const DEAD = {
  'bank.address_approval_link_invalid': 'apInvalid',
  'bank.address_approval_link_expired': 'apExpired',
  'bank.address_approval_link_replaced': 'apReplaced',
  'bank.address_approval_not_pending': 'apNotPending',
  'bank.withdraw_destination_missing': 'apNotPending',
} as const;

export function ApproveAddress({ search }: { search: string }) {
  const { t } = withdrawalCopy.useCopy();
  const { api } = useSession();
  const token = useLinkToken('search', search);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<Destination | null>(null);
  const [dead, setDead] = useState<(typeof DEAD)[keyof typeof DEAD] | 'apNoToken' | null>(token ? null : 'apNoToken');
  const answered = useRef<Destination | null>(null);

  const label = (row: Destination) => row.label ?? shortenAddress(row.ref);
  return (
    <Page eyebrow={t('apEyebrow')} title={done ? t('apDoneTitle') : dead ? t('apDeadTitle') : t('apTitle')}>
      <div className="withdrawal-page bd-stack" data-testid="approve-address">
        {done ? (
          <p role="status">
            {done.coolingOffEndsAt
              ? t('apDone', { label: label(done), time: date(done.coolingOffEndsAt) })
              : t('apDoneNoTime', { label: label(done) })}
          </p>
        ) : dead ? (
          <p role="alert">{t(dead)}</p>
        ) : (
          <>
            <p>{t('apIntro')}</p>
            <p>
              <Button variant="primary" onClick={() => setConfirming(true)}>
                {t('apApprove')}
              </Button>
            </p>
          </>
        )}
        <p>
          <a className="text-link" href="/uc/withdraw/address">
            {t('apToBook')} ↗
          </a>
        </p>
      </div>
      {confirming && (
        <WithdrawStepUp
          why={t('aApproveWhy')}
          run={async (bearer) => {
            const answer = await api.call(BANK_RAMPS_DESTINATIONS_APPROVAL_CONFIRM_LINK, { token }, { bearer });
            if (answer.ok) {
              answered.current = answer.data;
              return answer;
            }
            const code = answer.code as keyof typeof DEAD | undefined;
            if (code && code in DEAD) {
              setDead(DEAD[code]);
              setConfirming(false);
            }
            return { ...answer, message: moneyRefusalWords(answer.code) ?? t('apFailed') };
          }}
          onDone={() => {
            setConfirming(false);
            setDone(answered.current);
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </Page>
  );
}
