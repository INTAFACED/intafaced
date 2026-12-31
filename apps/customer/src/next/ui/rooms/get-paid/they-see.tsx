/** The page a link will open, as it would stand there for whoever pays: it fills in while somebody types what they sell. */
import type { JSX } from 'react';
import type { Reading } from '../../../get-paid/sell-said.ts';
import { counted, PER, sum } from '../../../get-paid/words.ts';
import { Letter, Sum } from '../family.tsx';
import { useHere } from './kit.tsx';

/** What stands in the line before anybody types: the same one thing on both sides. */
const IDEA: Reading = { title: 'Trading group', amount: '50', every: 'month' };
type Typed = { readonly title: string; readonly amount: string | null; readonly every: Reading['every'] };

export function TheySee({ typed }: { typed: Typed | null }): JSX.Element {
  const { Box } = useHere(),
    { title, amount, every } = typed ?? IDEA;
  return (
    <Box title="What they see" className="gr-they">
      <div className={typed ? 'gr-page' : 'gr-page idea'}>
        <header className="gr-from">
          <Letter of={title || '?'} />
          <span>
            <b>{title || 'What you sell'}</b>
            <small>{every === null ? 'Paid once' : `Paid every ${every}, until they stop`}</small>
          </span>
        </header>
        <div className="gr-sum">
          <Sum>{amount === null ? '$–' : sum(amount)}</Sum>
          <p className="rk-note">{every === null ? 'once' : PER[every]}</p>
        </div>
        <p className="rk-note">
          {every === null
            ? 'It leaves their wallet when they hold, and lands in yours.'
            : `They choose how long: ${counted[every](1)}, ${counted[every](3)} or more. Each payment leaves on its day, and they can stop before it.`}
        </p>
        <span className="gr-hold" aria-hidden>
          {every !== null ? 'Hold to join' : amount === null ? 'Hold to pay' : `Hold to pay ${sum(amount)}`}
        </span>
      </div>
    </Box>
  );
}
