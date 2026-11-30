import { useEffect, useId, useState } from 'react';
import { Button, HIDDEN_MASK, StatusNote } from '@intafaced/ui/lit';
import { classifyRefusal } from '../../data/refusal-codes';
import { usePreferences } from '../../shared/preferences';
import { answerWaitingPayment, fetchWaitingPayments, fmtAmount, useSession, type ReceivedHold } from './deps';
import { payCopy } from './copy';
import { PAY_SENT_EVENT } from './recent-model';
import { localeDate } from '@intafaced/i18n/display';

type Loaded = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; list: ReceivedHold[] };

/**
 * Pay's "Waiting for you" (PP-money-balance-05, J-pay-03 #5): payments from people not in the customer's contacts, held
 * because they chose to accept those first. Each names who sent it, the amount, why it waits and the date it goes back to
 * the sender if not answered. Accept puts it in the balance; Deny sends it back. Both are the bank's answer, read again
 * after; nothing here counts money itself. Shown only when something is waiting, or when the list could not be read.
 */
export function WaitingForYou() {
  const { api } = useSession();
  const { hideBalances: hidden } = usePreferences();
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ transferId: string; text: string } | null>(null);
  const titleId = useId();

  useEffect(() => {
    const controller = new AbortController();
    void fetchWaitingPayments(api, controller.signal).then((outcome) => {
      if (controller.signal.aborted) return;
      // A person not yet verified has nothing they can answer here, and Pay already says to verify: nothing to show.
      if (outcome.kind === 'failed' && classifyRefusal(outcome.code) === 'verify') setLoaded({ status: 'ready', list: [] });
      else setLoaded(outcome.kind === 'ok' ? { status: 'ready', list: outcome.data } : { status: 'failed' });
    });
    return () => controller.abort();
  }, [api, revision]);

  useEffect(() => {
    const again = () => setRevision((n) => n + 1);
    window.addEventListener(PAY_SENT_EVENT, again);
    return () => window.removeEventListener(PAY_SENT_EVENT, again);
  }, []);

  async function answer(hold: ReceivedHold, choice: 'accept' | 'deny') {
    if (busy) return;
    setBusy(hold.transferId);
    setProblem(null);
    const outcome = await answerWaitingPayment(api, choice, hold.transferId);
    setBusy(null);
    if (outcome.kind !== 'ok') {
      const code = outcome.kind === 'refused' ? outcome.code : null;
      setProblem({
        transferId: hold.transferId,
        text:
          code === 'bank.received_hold_not_ready'
            ? payCopy.t('Waiting not ready')
            : code === 'bank.received_hold_decided'
              ? payCopy.t('Waiting already answered')
              : payCopy.t('Waiting answer failed'),
      });
    }
    setRevision((n) => n + 1);
  }

  if (loaded.status === 'loading' || (loaded.status === 'ready' && loaded.list.length === 0)) return null;
  return (
    <section className="lt-stack" aria-labelledby={titleId} data-testid="pay-waiting">
      <h2 id={titleId}>{payCopy.t('Waiting for you')}</h2>
      {loaded.status === 'failed' ? (
        <StatusNote tone="error" actions={<Button onClick={() => setRevision((n) => n + 1)}>{payCopy.t('Retry')}</Button>}>
          {payCopy.t('Waiting load failed')}
        </StatusNote>
      ) : (
        <ul className="lt-rows">
          {loaded.list.map((hold) => {
            const who = hold.fromHandle ? `@${hold.fromHandle}` : payCopy.t('Someone not in your contacts');
            const amount = hidden ? HIDDEN_MASK : `${fmtAmount(hold.amount)} ${hold.assetId}`;
            const date = localeDate(new Date(hold.releaseAt), { day: 'numeric', month: 'short', year: 'numeric' });
            // Only a held payment before its date can be answered; every other state says where it stands.
            const expired = Date.parse(hold.releaseAt) <= Date.now();
            const open = hold.state === 'held' && !expired;
            const where =
              hold.state === 'placing'
                ? payCopy.t('Waiting not ready')
                : hold.state === 'releasing'
                  ? payCopy.t('Waiting accepted')
                  : hold.state === 'returning' || expired
                    ? payCopy.t('Waiting going back')
                    : null;
            return (
              <li key={hold.transferId} data-testid="pay-waiting-item" data-state={hold.state}>
                <p>
                  <span>{payCopy.t('{who} sent you {amount}', { who, amount })}</span>
                </p>
                <p className="lt-hint">{payCopy.t('Waiting reason stranger')}</p>
                {hold.note ? <p className="lt-hint">{hold.note}</p> : null}
                <p className="lt-hint">{payCopy.t('Waiting goes back {date}', { date })}</p>
                <div className="lt-actions">
                  <Button
                    tone="primary"
                    disabled={busy !== null || !open}
                    onClick={() => void answer(hold, 'accept')}
                    aria-label={payCopy.t('Accept {amount} from {who}', { amount, who })}
                  >
                    {payCopy.t('Accept')}
                  </Button>
                  <Button
                    disabled={busy !== null || !open}
                    onClick={() => void answer(hold, 'deny')}
                    aria-label={payCopy.t('Deny {amount} from {who}', { amount, who })}
                  >
                    {payCopy.t('Deny')}
                  </Button>
                </div>
                {where ? <p className="lt-hint">{where}</p> : null}
                {problem?.transferId === hold.transferId ? <StatusNote tone="error">{problem.text}</StatusNote> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
