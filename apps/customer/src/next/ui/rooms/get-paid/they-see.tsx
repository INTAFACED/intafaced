/** The page a link will open, as it would stand there for whoever pays: it fills in while somebody types what they sell. */
import type { JSX } from 'react';
import type { Reading } from '../../../get-paid/sell-said.ts';
import { counted, firstFree, PER, sum } from '../../../get-paid/words.ts';
import { Sum } from '../family.tsx';
import { useHere } from './kit.tsx';

/** What stands in the line before anybody types: the same one thing on both sides. */
const IDEA: Typed = { title: 'Trading group', amount: '50', every: 'month', freeDays: 0 };
type Typed = { readonly title: string; readonly amount: string | null; readonly every: Reading['every']; readonly freeDays: number };

export function TheySee({ typed }: { typed: Typed | null }): JSX.Element {
  const { Box } = useHere(),
    { title, amount, every, freeDays } = typed ?? IDEA;
  return (
    <Box title="What they see" className="gr-they">
      <div className={typed ? 'gr-page' : 'gr-page idea'}>
        <div className="gr-sum">
          <h2>{title || 'What you sell'}</h2>
          <Sum>{amount === null ? '$–' : sum(amount)}</Sum>
          <p className="rk-note">{every === null ? 'once' : `${PER[every]}${firstFree(freeDays)}`}</p>
        </div>
        <span className="gr-hold" aria-hidden>
          {every !== null ? 'Hold to join' : amount === null ? 'Hold to pay' : `Hold to pay ${sum(amount)}`}
        </span>
      </div>
      <p className="rk-note">
        {every === null
          ? 'They hold once, and it lands in your wallet.'
          : `They choose how long: ${counted[every](1)}, ${counted[every](3)} or more. Each payment leaves on its day, and they can stop before it.`}
      </p>
    </Box>
  );
}
