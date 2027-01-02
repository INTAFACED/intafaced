/** When something is wrong with a card or a purchase: the phone that went with it, and money that should come back. */
import { useContext, useState, type JSX } from 'react';
import { clockTime, dayDate, dayHeading } from '../../../../shared/time.ts';
import { HouseIs, useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { useOne } from '../family.tsx';
import type { Bought, CardsNow } from './state.ts';

/** What opens at the foot of a pane, or of the phone, comes into view by itself. */
export const seen = (at: HTMLElement | null): void => at?.scrollIntoView?.({ block: 'nearest' });
const useAccount = (): ((part: string) => void) => {
  const { leave } = useContext(HouseIs);
  return (part) => leave?.({ room: 'account', part });
};
/** Whoever loses a card often loses the phone with it, and a frozen card doesn't stop somebody who is signed in. */
export function PhoneToo(): JSX.Element | null {
  const plug = usePlug(),
    goes = useAccount(),
    others = useKnown(plug.person?.devices)?.list.filter((x) => x.signedIn && !x.here) ?? [],
    frozen = useKnown(plug.person?.standing)?.is === 'frozen';
  if (!plug.person || plug.borrowed) return null;
  return (
    <div className="cd-too" role="group" aria-label="Lost your phone too?">
      <b>Lost your phone too?</b>
      <p className="rk-note">Freezing the card doesn’t stop anyone signed in to your account.</p>
      <div>
        {others.length ? (
          <button type="button" className="m-copy" onClick={() => goes('others')}>
            {others.length === 1 ? `Sign out ${others[0]!.name}` : `Sign out ${others.length} other devices`}
          </button>
        ) : null}
        {frozen ? null : (
          <button type="button" className="m-copy" onClick={() => goes('freeze')}>
            Freeze everything
          </button>
        )}
      </div>
    </div>
  );
}

/** What we need to find it again, so nobody has to type it. */
export const letterOf = (one: Bought, tail: string, words: string): string =>
  [
    `Refund request for a card purchase: ${one.shop}, ${cash(one.amount)}, ${dayDate(one.at)}, ${clockTime(one.at)}.`,
    `Card •• ${tail}. Purchase ${one.id}.`,
    words.trim(),
  ]
    .filter(Boolean)
    .join('\n');
/** First the shop, which can send it back at once. Then we, with everything about the purchase already written. */
export function MoneyBack({ one, now }: { one: Bought; now: CardsNow }): JSX.Element | null {
  const { person } = usePlug(),
    letters = person?.letters,
    goes = useAccount(),
    { busy, bad, run } = useOne(),
    [open, turn] = useState(false),
    [words, type] = useState(''),
    [sent, done] = useState(false);
  if (!one.until || !letters) return null;
  if (sent)
    return (
      <p className="rk-note" role="status">
        Request sent. We’ll reply in your account.{' '}
        <button type="button" className="rk-number" onClick={() => goes('support')}>
          View request
        </button>
      </p>
    );
  if (!open)
    return (
      <button type="button" className="m-copy" onClick={() => turn(true)}>
        Request a refund
      </button>
    );
  return (
    <form
      className="cd-back-form"
      ref={seen}
      onSubmit={(e) => {
        e.preventDefault();
        if (!words.trim()) return;
        void run('letter', async () => {
          const answer = await letters.write('money', letterOf(one, now.card!.panTail, words));
          if (answer.result !== 'done') throw new Error('words' in answer ? answer.words : 'This request can’t be sent right now.');
          done(true);
        });
      }}
    >
      <p>
        <b>Ask {one.shop} first.</b> Refunds go to Spending automatically.
      </p>
      <label>
        <span>
          <b>Refused, or not your purchase?</b> Contact us by {dayHeading(one.until)}.
        </span>
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="What happened"
          value={words}
          disabled={!!busy}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <p className="rk-note">Included: merchant, {cash(one.amount)}, time and card.</p>
      <div>
        <button type="submit" className="press" disabled={!!busy || !words.trim()}>
          {busy ? 'Sending' : 'Send request'}
        </button>
        <button type="button" className="m-copy" disabled={!!busy} onClick={() => turn(false)}>
          Not now
        </button>
      </div>
      {bad ? (
        <p className="rk-warn" role="alert">
          {bad}
        </p>
      ) : null}
    </form>
  );
}
