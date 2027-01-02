/** What the shop has: the dollars in its own wallet, paying a supplier with them, and the suppliers it paid. Never beside a code: a till stands on a counter. */
import type { JSX } from 'react';
import { clockTime, dayIn } from '../../../../shared/time.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { PayItem } from '../../../plug/pay.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { useSpeech } from '../../../speech/speech.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { SpeechSwitch } from '../../../speech/switch.tsx';
import { usePay } from '../../pay/here.ts';
import { stateOf, withOf } from '../../pay/words.ts';
import { dayOf, nothingMoved } from '../../pay/more-words.ts';
import { canUse, Sum } from '../family.tsx';

/** Until somebody says that the money is real, it isn't. */
export const useSimulated = ({ sales }: TillPart): boolean => {
  const morning = useLive(sales.morning);
  return !('value' in morning) || morning.value.practice !== false;
};
/** A shop and its owner have one wallet, and what they paid privately is nobody’s business at the till. */
export const suppliersPaid = (items: readonly PayItem[]): readonly PayItem[] =>
  items.filter((x) => x.supplier && x.way === 'out' && !x.cut).sort((a, b) => b.at - a.at);
const FEW = 20;

export function Dollars({ pays, opens, back }: { pays(): void; opens(id: string): void; back(): void }): JSX.Element {
  const pay = usePay(),
    plug = usePlug(),
    items = useKnown(plug.pay?.items),
    has = useKnown(plug.pay?.now),
    now = useNow(),
    speech = useSpeech(),
    { say, money } = speech,
    when = (at: number): string => (dayIn(at) === dayIn(now) ? clockTime(at) : speech.date(dayOf(at), at)),
    paid = items ? suppliersPaid(items).slice(0, FEW) : [];
  return (
    <section className="till-today" aria-label={say('Your dollars')}>
      <SpeechSwitch />
      <header>
        <h2>{say('In your wallet')}</h2>
        <Sum>{money(canUse(has?.most))}</Sum>
        <p>
          {pay
            ? `USDC${has?.saved ? `. ${say('{amount} of it is earning in savings.', { amount: money(cash(has.saved)) })}` : ''}`
            : say('Suppliers can’t be paid right now.')}
        </p>
      </header>
      {pay ? (
        <button type="button" className="press" onClick={pays}>
          {say('Pay a supplier')}
        </button>
      ) : null}
      <h2>{say('Suppliers paid')}</h2>
      {paid.length ? (
        <ul>
          {paid.map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => opens(x.id)}>
                <time>{when(x.at)}</time>
                <span>
                  <b>{withOf(x, speech)}</b>
                  <small>
                    {[x.note, x.state === 'arrived' && x.final && x.note ? null : stateOf(x, speech)[0]].filter(Boolean).join(' · ')}
                  </small>
                </span>
                <strong className={nothingMoved(x) ? 'dim' : undefined}>{money(cash(x.amount))}</strong>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{say(items ? 'None yet.' : 'Loading payments')}</p>
      )}
      <button type="button" className="till-done" onClick={back}>
        {say('Back to the till')}
      </button>
    </section>
  );
}
