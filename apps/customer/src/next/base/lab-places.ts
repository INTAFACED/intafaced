/** What Search calls the lab and the parts beside it. It comes with Search: no first picture needs these words. */
import type { MarketId, Plug } from '../plug.ts';
import { ALONE_ALSO, ALONE_CALLED, ALONE_TITLE, aloneAsked } from './alone-of.ts';
import type { Place } from './command/rows.ts';
import { copyPlaces } from './follow-of.ts';
import type { Visit } from './house.ts';
import { keptPlace } from './kept-of.ts';
import { LAB_TITLE, labRuns, toIdeaPage } from './lab-of.ts';
import { morePlaces } from './more-of.ts';

export const LAB_CALLED = [
  'strategy',
  'strategies',
  'backtest',
  'idea',
  'ideas',
  'my ideas',
  'test an idea',
  'backtest an idea',
  'test my idea',
  'test a strategy',
  'let an idea trade',
  'let it trade',
  'trade by itself',
  'bot',
  'bots',
  'trading bot',
  'automated trading',
];
/** The rest are also the names of a coin or of something of their own. */
const LAB_WHOLE = [
  'my ideas',
  'test my idea',
  'test a strategy',
  'let an idea trade',
  'let it trade',
  'trade by itself',
  'trading bot',
  'automated trading',
];
export const LAB_ALSO = 'backtesting pine script tradingview rules would it have made money past automatic automate algo robot';

/** What Search offers of the parts that aren't rooms of the menu, shared by Home, Phone and Desk: the lab, the page that stops everything, a copy that runs, and Protected money. */
export function labPlaces(
  plug: Pick<Plug, 'lab' | 'alone' | 'nextDoor' | 'mode' | 'borrowed' | 'replayAt' | 'protected' | 'more' | 'follow' | 'also'>,
  {
    here,
    visit,
  }: {
    here(): MarketId | null;
    visit(to: Visit): void;
  },
): readonly Place[] {
  if (plug.mode === 'watching' || plug.borrowed || plug.replayAt !== undefined) return [];
  const out: Place[] = [],
    kept = keptPlace(plug, visit);
  if (kept) out.push(kept);
  if (plug.more) out.push(...morePlaces(plug.more, visit));
  out.push(...copyPlaces(plug, visit));
  if (!plug.lab) return out;
  if (labRuns(plug))
    out.push({
      id: 'lab',
      title: LAB_TITLE,
      called: LAB_CALLED,
      whole: LAB_WHOLE,
      also: LAB_ALSO,
      now: () => 'Check historical performance after costs.',
      kind: 'room',
      go: () => toIdeaPage(visit, here()),
    });
  // Offered also while ideas can't be tested: whatever trades then has to be stopped all the same.
  if (plug.alone)
    out.push({
      id: 'alone',
      title: ALONE_TITLE,
      called: ALONE_CALLED,
      whole: ALONE_CALLED,
      also: ALONE_ALSO,
      now: () => 'See everything that trades without you, and stop it in one press.',
      kind: 'room',
      go: () => {
        aloneAsked.ask();
        visit({ room: 'lab' });
      },
    });
  return out;
}
