/** What whoever scans the code will read, while the shop still types it. */
import type { JSX } from 'react';
import { useSpeech } from '../../../speech/speech.ts';
import { cash } from '../../columns/figure.ts';
import type { Typed } from './counter.tsx';
import { Ticket } from './ticket.tsx';

export function TheyRead({ typed }: { typed: Typed }): JSX.Element {
  const { say, money } = useSpeech(),
    { title, amount } = typed,
    empty = !title && amount === null;
  return (
    <section className={empty ? 'till-read idea' : 'till-read'} aria-label={say('What your buyer sees')}>
      <h2>{say('What your buyer sees')}</h2>
      <div>
        {/* Nothing is made up here: a line that nobody wrote keeps its place and stays empty. */}
        <Ticket title={title || '\u00a0'} amount={amount} />
        <span aria-hidden>{amount === null ? say('Hold to pay') : say('Hold to pay {amount}', { amount: money(cash(amount)) })}</span>
      </div>
    </section>
  );
}
