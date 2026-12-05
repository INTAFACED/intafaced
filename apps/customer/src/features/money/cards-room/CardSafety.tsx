import { useState, type FormEvent } from 'react';
import { BANK_CARDS_THREE_DS_ANSWER } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_FRAUD_REPORT } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_FRAUD_LIST } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_THREE_DS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_AUTHORIZATIONS } from '@intafaced/contracts/bank-cards-procedures';
import type { z } from 'zod';
import type { ApiResult } from '../../../shared/api';
import { Button, Field } from '@intafaced/ui/lit';
import { useSession } from '../../session';
import { useBankRecord } from '../components';
import { type cardSchema, type CardThreeDSChallenge } from '../contracts';
import { Panel, ResourceView } from '../bank-settings/parts';
import { Refusal } from './CardJourney';
import { DeclineReason } from './CardBlocks';
import { cardSafetyCopy } from '../card-safety-copy';
import { withPlainRefusal } from '../money-refusal-copy';
import { localeTime } from '@intafaced/i18n/display';

/**
 * A card's 3D Secure checks and its fraud report (J-bank-14 #5 #7; BK-cpay-01). A check is the card partner asking the
 * person to confirm an online purchase with the code it sent them: a wrong code counts, the owner's count locks it, and
 * the right code makes the purchase go through once (svc-bank `card-safety.ts`). The TEST partner's code is shown with
 * TEST, on the TEST stack only. A fraud report locks the card and opens one case for the payment; the safety messages
 * stay on the screen.
 */

type CardRecord = z.infer<typeof cardSchema>;
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const timeOf = (iso: string) => localeTime(new Date(iso), { hour: '2-digit', minute: '2-digit' });

export function CardThreeDSPanel({ card }: { card: CardRecord }) {
  const { t } = cardSafetyCopy.useCopy();
  const read = useBankRecord(BANK_CARDS_THREE_DS_LIST, { cardId: card.id });
  // A wrong code's count lives here, outside the list: the reload after an answer remounts each challenge.
  const [wrong, setWrong] = useState<Record<string, number>>({});
  return (
    <Panel level={3} title={t('threeDSTitle')} lead={t('threeDSLead')}>
      <ResourceView resource={read.resource} reload={read.reload}>
        {({ challenges }) =>
          challenges.length ? (
            <ul aria-label={t('threeDSList')}>
              {challenges.map((challenge) => (
                <ThreeDSChallenge
                  key={challenge.id}
                  card={card}
                  challenge={challenge}
                  reload={read.reload}
                  wrong={wrong[challenge.id] ?? null}
                  onWrong={(left) =>
                    setWrong((all) => {
                      const rest = Object.fromEntries(Object.entries(all).filter(([id]) => id !== challenge.id));
                      return left === null ? rest : { ...rest, [challenge.id]: left };
                    })
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="lt-hint">{t('threeDSNone')}</p>
          )
        }
      </ResourceView>
    </Panel>
  );
}

function ThreeDSChallenge({
  card,
  challenge,
  reload,
  wrong,
  onWrong,
}: {
  card: CardRecord;
  challenge: CardThreeDSChallenge;
  reload: () => void;
  wrong: number | null;
  onWrong: (left: number | null) => void;
}) {
  const { api } = useSession();
  const { t } = cardSafetyCopy.useCopy();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const [invalid, setInvalid] = useState(false);
  const at = t('threeDSAt', {
    amount: `${challenge.amount} ${card.assetId}`,
    merchant: challenge.merchant ?? t('threeDSAnyMerchant'),
  });

  /** With a code, the answer; with none, finishing an approved check whose purchase did not go through. */
  async function send(typed: string | null) {
    setBusy(true);
    setFailure(null);
    const done = await api.call(BANK_CARDS_THREE_DS_ANSWER, {
      cardId: card.id,
      challengeId: challenge.id,
      ...(typed === null ? {} : { code: typed }),
    });
    setBusy(false);
    setCode('');
    if (!done.ok) return setFailure(withPlainRefusal(done));
    onWrong(done.data.state === 'open' ? done.data.triesLeft : null);
    reload();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{4,8}$/.test(code)) return setInvalid(true);
    setInvalid(false);
    await send(code);
  }

  return (
    <li data-challenge={challenge.challengeRef} data-state={challenge.state}>
      <p>{at}</p>
      {challenge.state === 'approved' && challenge.decision === 'approved' && <p role="status">{t('threeDSApproved')}</p>}
      {challenge.state === 'approved' && challenge.decision === 'declined' && (
        <>
          <p role="status">{t('threeDSDeclined')}</p>
          {challenge.declineCode && <DeclineReason code={challenge.declineCode} />}
        </>
      )}
      {challenge.state === 'approved' && challenge.authorizationId === null && (
        <>
          <p role="status">{t('threeDSUnfinished')}</p>
          <div className="lt-actions">
            <Button tone="primary" disabled={busy} onClick={() => void send(null)}>
              {t('threeDSFinish')}
            </Button>
          </div>
        </>
      )}
      {challenge.state === 'open' && challenge.triesLeft === null && <p role="status">{t('threeDSLimitUnset')}</p>}
      {challenge.state === 'locked' && <p role="status">{t('threeDSLocked')}</p>}
      {challenge.state === 'open' && challenge.triesLeft !== null && (
        <form onSubmit={(event) => void submit(event)}>
          {challenge.testCode && <p className="lt-hint">{t('threeDSTestCode', { code: challenge.testCode })}</p>}
          <p className="lt-hint" role="status">
            {wrong === null ? t('threeDSOpen', { count: challenge.triesLeft }) : t('threeDSTriesLeft', { count: wrong })}
          </p>
          <Field
            label={t('threeDSCode')}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value.trim())}
            {...(invalid ? { error: t('threeDSDigits') } : {})}
          />
          <div className="lt-actions">
            <Button tone="primary" type="submit" disabled={busy}>
              {t('threeDSSubmit')}
            </Button>
          </div>
        </form>
      )}
      {failure && <Refusal failure={failure} />}
    </li>
  );
}

export function CardFraudPanel({ card }: { card: CardRecord }) {
  const { api } = useSession();
  const { t } = cardSafetyCopy.useCopy();
  const payments = useBankRecord(BANK_CARDS_AUTHORIZATIONS, { cardId: card.id, limit: 20 });
  const reports = useBankRecord(BANK_CARDS_FRAUD_LIST, { cardId: card.id });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const [locked, setLocked] = useState(false);
  // A report locks the card here at once; once the card's own status is read again, that status speaks instead.
  const [statusSeen, setStatusSeen] = useState(card.status);
  if (card.status !== statusSeen) {
    setStatusSeen(card.status);
    setLocked(false);
  }

  async function report(authorizationId: string) {
    setBusy(true);
    setFailure(null);
    const done = await api.call(BANK_CARDS_FRAUD_REPORT, { cardId: card.id, authorizationId });
    setBusy(false);
    if (!done.ok) return setFailure(withPlainRefusal(done));
    setLocked(true);
    reports.reload();
  }

  return (
    <>
      <Panel level={3} title={t('fraudTitle')} lead={t('fraudLead')}>
        <ResourceView resource={reports.resource} reload={reports.reload}>
          {({ reports: open }) => {
            const reported = new Map(open.map((r) => [r.authorizationId, r]));
            return (
              <>
                {(locked || (open.length > 0 && card.status === 'frozen')) && <p role="status">{t('fraudLocked')}</p>}
                {open.length > 0 && (
                  <ul aria-label={t('fraudCases')}>
                    {open.map((r) => (
                      <li key={r.id} data-report={r.id}>
                        {t('fraudCase', { id: r.id.slice(0, 8), time: timeOf(r.createdAt) })}
                      </li>
                    ))}
                  </ul>
                )}
                <ResourceView resource={payments.resource} reload={payments.reload}>
                  {(list) => {
                    const approved = list.filter((p) => p.decision === 'approved');
                    if (!approved.length) return <p className="lt-hint">{t('fraudNone')}</p>;
                    return (
                      <ul aria-label={t('fraudList')}>
                        {approved.map((p) => (
                          <li key={p.id} data-authorization={p.authorizationRef}>
                            {reported.has(p.id) ? (
                              t('fraudReported', { id: reported.get(p.id)!.id.slice(0, 8) })
                            ) : (
                              <Button tone="secondary" disabled={busy} onClick={() => void report(p.id)}>
                                {t('fraudReport', { ref: p.authorizationRef })}
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    );
                  }}
                </ResourceView>
              </>
            );
          }}
        </ResourceView>
        {failure && <Refusal failure={failure} />}
      </Panel>
      <Panel level={3} title={t('safetyTitle')}>
        <ul>
          <li>{t('safetyCode')}</li>
          <li>{t('safetyLink')}</li>
          <li>{t('safetyReplace')}</li>
        </ul>
      </Panel>
    </>
  );
}
