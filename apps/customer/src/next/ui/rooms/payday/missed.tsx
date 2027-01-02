import { dayDate, clockTime } from '../../../../shared/time.ts';
import { useRef, useState } from 'react';
import type { DueBill, PaydayPlan, PaydayEdit } from '../../../plug/payday.ts';
import { usePlug } from '../../columns/kit.tsx';
import { ReviewMoney as Money } from './report.tsx';
import { Row } from './row.tsx';
import { billTime, missedBill } from '../../../base/bill-goes.ts';
import { billGoes } from '../../../base/bill-due.ts';

function useDecision() {
  const plug = usePlug(),
    active = useRef(false);
  const [busy, wait] = useState(false),
    [words, tell] = useState('');
  async function apply(edit: PaydayEdit, success: string, failure: string) {
    if (active.current) return;
    // The question stays while the bank is asked again. The yes waits for its answer.
    if (plug.payPlan?.read().is === 'old') return tell('Asking the bank again. Confirm once it has answered.');
    active.current = true;
    wait(true);
    const answer = await plug.editPayday?.(edit).catch(() => false);
    if (answer === true) {
      tell(success);
      return;
    }
    if (typeof answer === 'object' && 'retryAt' in answer)
      tell(
        'Nothing sent. Try again at ' +
          dayDate(answer.retryAt) +
          ', ' +
          clockTime(answer.retryAt, undefined, { seconds: true }) +
          ' or put the money back.',
      );
    else tell(answer === 'day' ? 'This exceeds today’s limit. Review it again later or take the money back.' : failure);
    active.current = false;
    wait(false);
  }
  return { busy, words, apply };
}

export function SkipWeek({ week, rule }: { week: PaydayPlan['moves'][number]; rule: NonNullable<PaydayPlan['rule']> }) {
  const [review, ask] = useState(false),
    act = useDecision();
  return (
    <div className="pd-skip">
      {review ? (
        <div className="pd-check">
          <p>
            Skip this week’s <Money n={week.amount} />? It stays in Trading. Your Friday rule and the gains already counted stay the same.
          </p>
          <div className="pd-do">
            <button type="button" className="press quiet" disabled={act.busy} onClick={() => ask(false)}>
              Keep this week
            </button>
            <button
              type="button"
              className="press"
              disabled={act.busy}
              onClick={() =>
                void act.apply(
                  { kind: 'skip', weekday: rule.weekday, cap: rule.cap, skip: week.moveKey },
                  'Week skipped.',
                  'Check Trading first. A payment may already be on its way.',
                )
              }
            >
              Confirm skip
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="press quiet" onClick={() => ask(true)}>
          Skip this week
        </button>
      )}
      {act.words ? <p role="status">{act.words}</p> : null}
    </div>
  );
}

export function MissedPayment({
  bill,
  account,
  bankAway,
  recipient,
  refresh,
}: {
  bill: DueBill;
  account?: string | undefined;
  bankAway?: boolean;
  recipient: string | null;
  refresh: () => Promise<void>;
}) {
  const [choice, ask] = useState<'release' | 'resume' | null>(null),
    act = useDecision();
  const { name, amount, dueAt } = bill,
    goes = billGoes(bill),
    missed = missedBill(bill, account);
  return (
    <Row
      lit
      at={dueAt}
      name={name}
      amount={amount}
      act={
        choice ? null : (
          <>
            <button type="button" className="press quiet" onClick={() => ask('release')}>
              Take it back
            </button>
            <button type="button" className="press" disabled={bankAway || !recipient} onClick={() => ask('resume')}>
              Pay now
            </button>
          </>
        )
      }
    >
      <p>Not paid: your account was frozen. {bill.stage === 'reserved' ? 'Your money is still set aside.' : ''}</p>
      <p>
        {recipient ?? 'Checking recipient'} · due {billTime(Date.parse(dueAt))}
      </p>
      {choice ? (
        <>
          <p>
            {choice === 'resume' ? (
              <>
                Pay <Money n={amount} /> to {recipient} under today’s limits?{' '}
                {goes.is === 'asks' && goes.later ? 'The wait for a new recipient still applies.' : ''}
              </>
            ) : (
              'Cancel this payment and get its money back?'
            )}
          </p>
          <div className="pd-do">
            <button type="button" className="press quiet" disabled={act.busy} onClick={() => ask(null)}>
              Back
            </button>
            <button
              type="button"
              className="press"
              disabled={act.busy || ((bankAway || !recipient) && choice === 'resume')}
              onClick={() =>
                missed &&
                void act
                  .apply(
                    { ...missed, action: choice },
                    choice === 'resume'
                      ? 'Payment requested. Check the receipt before paying another way.'
                      : 'Release requested. The money is free once the bank confirms it.',
                    'Check this payment again before trying another way.',
                  )
                  .then(refresh)
                  .catch(() => {})
              }
            >
              Confirm
            </button>
          </div>
        </>
      ) : null}
      {act.words ? <p role="status">{act.words}</p> : null}
    </Row>
  );
}
