/** When something is wrong with a card or a purchase: the phone that went with it, and money that should come back. */
import { useContext, useState, type JSX } from 'react';
import { clockTime, dayDate, dayHeading } from '../../../../shared/time.ts';
import { HouseIs, cash, useKnown, usePlug } from '../../columns/kit.tsx';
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
    <div className="cd-too" role="group" aria-label="Your phone too">
      <b>Is your phone gone too?</b>
      <p className="rk-note">Freezing the card doesn’t stop somebody who is signed in as you.</p>
      <div>
        {others.length ? (
          <button type="button" className="m-copy" onClick={() => goes('others')}>
            {others.length === 1 ? `Sign out ${others[0]!.name}` : `Sign out the ${others.length} other devices`}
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
    `I want my money back for a card purchase: ${one.shop}, ${cash(one.amount)}, ${dayDate(one.at)}, ${clockTime(one.at)}.`,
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
        We have it. The answer comes to your account.{' '}
        <button type="button" className="rk-number" onClick={() => goes('support')}>
          See it there
        </button>
      </p>
    );
  if (!open)
    return (
      <button type="button" className="m-copy" onClick={() => turn(true)}>
        Get my money back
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
          if (answer.result !== 'done') throw new Error('words' in answer ? answer.words : 'That can’t be done here.');
          done(true);
        });
      }}
    >
      <p>
        <b>Ask {one.shop} first.</b> What they send back lands in Spending by itself.
      </p>
      <label>
        <span>
          <b>They won’t, or it wasn’t you?</b> Write to us by {dayHeading(one.until)}.
        </span>
        <textarea
          rows={2}
          maxLength={2000}
          placeholder="What went wrong"
          value={words}
          disabled={!!busy}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <p className="rk-note">The shop, the {cash(one.amount)}, the time and the card go with it.</p>
      <div>
        <button type="submit" className="press" disabled={!!busy || !words.trim()}>
          {busy ? 'Sending' : 'Send it to us'}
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
