import { dayDate, clockTime } from '../../../../shared/time.ts';
import { useEffect, useState } from 'react';
import type { CardPart, CardNotice } from '../../../plug/rooms/card.ts';
const money = (v: string) => '$' + (BigInt(v) / 100n).toString() + '.' + v.padStart(2, '0').slice(-2);
function description(n: CardNotice) {
  if (!n.received) return 'Checking with the card issuer';
  if (n.review !== '0') return money(n.review) + ' needs review';
  if (n.kind === 'ask' && n.approved === false) {
    switch (n.reason) {
      case 'bank.card_wrong_merchant':
        return 'Declined · Different shop';
      case 'bank.card_wrong_category':
        return 'Declined · Different kind of shop';
      case 'bank.card_limit_exceeded':
        return 'Declined · Over the card limit';
      case 'bank.card_not_active':
        return 'Declined · Card unavailable';
      case 'bank.card_daily_limit_exceeded':
        return 'Declined · Daily limit reached';
      case 'bank.card_monthly_limit_exceeded':
        return 'Declined · Monthly limit reached';
      case 'insufficient':
      case 'bank.card_partner_insufficient_funds':
        return 'Declined · Too little in Spending';
      case 'deadline':
        return 'Declined · The answer came too late';
      default:
        return 'Declined';
    }
  }
  if (n.kind === 'advice') return n.approved ? 'Approved' : 'Declined · No hold remains';
  const words: Record<string, string> = {
    ask: 'Held',
    cleared: 'Collected',
    released: 'Released',
    refund: 'Refund',
    won: 'Dispute won',
    lost: 'Dispute lost',
    dispute: 'Disputed',
  };
  return words[n.kind] ?? 'Card activity';
}
export function Activity({ engine, cardId }: { engine: CardPart; cardId: string }) {
  const [rows, set] = useState<readonly CardNotice[] | null>(null),
    [error, fail] = useState(false);
  useEffect(() => {
    let gone = false,
      timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const list = await engine.notices(cardId);
        if (!gone) {
          set(list);
          fail(false);
        }
      } catch {
        if (!gone) fail(true);
      } finally {
        if (!gone) timer = setTimeout(() => void read(), 5000);
      }
    }
    void read();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [engine, cardId]);
  return (
    <section className="pc-recent">
      <h3>Card activity</h3>
      {error ? <p>Can’t refresh this card. Check again before paying.</p> : null}
      <div aria-live="polite">
        {rows?.length === 0 ? <p>Holds, purchases and refunds will appear here.</p> : null}
        {rows?.map((n) => (
          <div key={n.id} className="pc-event">
            <span>
              {n.merchant ?? 'Card payment'}
              <small>
                {description(n)} · {dayDate(Number(n.at))}, {clockTime(Number(n.at))}
              </small>
              {n.kind === 'cleared' && n.deadline !== '0' ? (
                <small>
                  Dispute by {dayDate(Number(n.deadline))}, {clockTime(Number(n.deadline))}
                </small>
              ) : null}
            </span>
            <b>{money(n.minor)}</b>
          </div>
        ))}
      </div>
    </section>
  );
}
