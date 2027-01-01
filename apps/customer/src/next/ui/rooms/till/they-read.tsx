/** What whoever scans the code will read, while the shop still types it. */
import type { JSX } from 'react';
import { useSpeech } from '../../../speech/speech.ts';
import { cash } from '../../columns/kit.tsx';
import type { Typed } from './counter.tsx';
import { Ticket } from './ticket.tsx';

export function TheyRead({ typed }: { typed: Typed }): JSX.Element {
  const { say, money } = useSpeech(),
    idea = !typed.title && typed.amount === null,
    // What stands in the form before anybody types. No price: nobody has named one.
    { title, amount } = idea ? { title: say('Coffee and a pastry'), amount: null } : typed;
  return (
    <section className={idea ? 'till-read idea' : 'till-read'} aria-label={say('What your buyer sees')}>
      <h2>{say('What your buyer sees')}</h2>
      <div>
        <Ticket title={title || say('What it is for')} amount={amount} />
        <span aria-hidden>{amount === null ? say('Hold to pay') : say('Hold to pay {amount}', { amount: money(cash(amount)) })}</span>
      </div>
    </section>
  );
}
