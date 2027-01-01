/** Before anything is connected: one thing they could ask for, the rule it would write down, and the days that rule would be tested on, with their real prices. It says nothing of a result, because nobody tested it. */
import { useContext, useState, type JSX } from 'react';
import { sentence } from '../../../base/assistant-sentence.ts';
import { NOT_YET } from '../../../base/known.ts';
import { labRuns, labWords, toIdeaPage } from '../../../base/lab-of.ts';
import { useLive } from '../../../base/use-live.ts';
import type { TestIdea } from '../../../plug/rooms/ai.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Copy } from '../../you/kept/copy.tsx';
import { Chips } from '../family.tsx';
import { Days, Rule } from './idea.tsx';

const DAY = 86_400_000;
const COINS = [
  ['BTC', 'BTC'],
  ['ETH', 'ETH'],
  ['SOL', 'SOL'],
] as const;
type Coin = (typeof COINS)[number][0];
export const exampleOf = (market: Coin): TestIdea => ({
  tool: 'test',
  rule: 'sma_cross',
  market,
  interval: '1h',
  fast: 10,
  slow: 50,
  days: 90,
  money: '500',
  order: '50',
  stopPercent: '2',
});
/** The same rule as a sentence, so that what they copy and what they see are one thing. */
export const askOf = (idea: TestIdea): string =>
  `Would it have paid, after costs, to buy ${idea.market} when its ${idea.fast}-hour average crosses above the ${idea.slow}-hour one, and to sell when it crosses back or ${idea.stopPercent}% below? Test it with $${idea.money} and $${idea.order} a trade.`;

export function Example({ phone = false }: { phone?: boolean }): JSX.Element {
  const [coin, look] = useState<Coin>('BTC'),
    [until] = useState(() => Math.floor(Date.now() / DAY) * DAY),
    idea = exampleOf(coin),
    words = askOf(idea),
    { plug, leave } = useContext(HouseIs);
  // Only where the Lab runs, which `labRuns` reads from it.
  useLive(plug.nextDoor ?? NOT_YET);
  return (
    <div className="ai-example">
      <Chips of={COINS} on={coin} set={(next) => look(next)} label="The coin it is about" />
      <div className="ai-tell">
        <ul>
          <li>
            <q>{words}</q>
            {/* Their assistant runs on a computer. */}
            {phone ? null : (
              <Copy key={words} of={words}>
                Copy
              </Copy>
            )}
          </li>
        </ul>
      </div>
      <Rule idea={idea} />
      <Days idea={idea} until={until} />
      <p className="rk-note">
        One example. Whether it would have paid is what the Lab finds out, after every cost. It says which days it uses before you say yes.
      </p>
      {leave && labRuns(plug) ? (
        <button
          type="button"
          className={phone ? 'press' : 'press quiet'}
          onClick={() => {
            labWords.say(sentence(idea));
            toIdeaPage(leave);
          }}
        >
          Backtest this idea in the Lab
        </button>
      ) : null}
    </div>
  );
}
