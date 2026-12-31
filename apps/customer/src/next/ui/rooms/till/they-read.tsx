/** What whoever scans the code will read, while the shop still types it. */
import type { JSX } from 'react';
import { cash } from '../../columns/kit.tsx';
import type { Typed } from './counter.tsx';
import { Ticket } from './ticket.tsx';

/** What stands in the form before anybody types: the same one sale on both sides. */
const IDEA: Typed = { title: 'Coffee and a pastry', amount: '4.50' };
export function TheyRead({ typed }: { typed: Typed }): JSX.Element {
  const idea = !typed.title && typed.amount === null,
    { title, amount } = idea ? IDEA : typed;
  return (
    <section className={idea ? 'till-read idea' : 'till-read'} aria-label="What your buyer sees">
      <h2>What your buyer sees</h2>
      <div>
        <Ticket title={title || 'What it is for'} amount={amount} />
        <span aria-hidden>{amount === null ? 'Hold to pay' : `Hold to pay ${cash(amount)}`}</span>
      </div>
    </section>
  );
}
