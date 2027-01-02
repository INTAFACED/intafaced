/** The page a link will open, as it would stand there for whoever pays: it fills in while somebody types what they sell. */
import type { JSX } from 'react';
import type { Reading } from '../../../get-paid/sell-said.ts';
import { counted, firstFree, PER, sum } from '../../../get-paid/words.ts';
import { Sum } from '../family.tsx';
import { useHere } from './kit.tsx';

/** What stands in the line before anybody types: the same one thing on both sides. */
const IDEA: Typed = { title: 'Trading group', amount: '50', every: 'month', freeDays: 0 };
type Typed = {
  readonly title: string;
  readonly amount: string | null;
  readonly every: Reading['every'];
  readonly freeDays: number;
  /** What the line can mean, while one of them still has to be pressed. */
  readonly readings?: readonly Pick<Reading, 'every'>[];
};
/** How often they pay. Undefined: nobody can say before there is a price, unless everything the line can mean says the same. */
function oftenOf({ amount, every, readings = [] }: Typed): Reading['every'] | undefined {
  const [first, ...others] = readings;
  if (first) return others.every((one) => one.every === first.every) ? first.every : undefined;
  return amount === null && every === null ? undefined : every;
}

export function TheySee({ typed }: { typed: Typed | null }): JSX.Element {
  const { Box } = useHere(),
    { title, amount, freeDays } = typed ?? IDEA,
    every = oftenOf(typed ?? IDEA);
  return (
    <Box title="What customers see" className="gr-they">
      <div className={typed ? 'gr-page' : 'gr-page idea'}>
        <div className="gr-sum">
          <h2>{title || 'What you sell'}</h2>
          <Sum>{amount === null ? '$–' : sum(amount)}</Sum>
          {every === undefined ? null : <p className="rk-note">{every === null ? 'once' : `${PER[every]}${firstFree(freeDays)}`}</p>}
        </div>
        <span className="gr-hold" aria-hidden>
          {every ? 'Hold to join' : amount === null ? 'Hold to pay' : `Hold to pay ${sum(amount)}`}
        </span>
      </div>
      {every === undefined ? null : (
        <p className="rk-note">
          {every === null
            ? 'One payment, straight to your wallet.'
            : `They choose ${counted[every](1)}, ${counted[every](3)} or more. Each payment is charged on its date, and they can cancel before it.`}
        </p>
      )}
    </Box>
  );
}
