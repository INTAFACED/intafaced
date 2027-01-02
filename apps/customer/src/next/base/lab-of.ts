/** Which market somebody stood at when they went to test an idea. It only fills in a word: nothing begins by it. */
import type { MarketId, Plug } from '../plug.ts';
import { ALONE_ALSO, ALONE_CALLED, ALONE_TITLE, aloneAsked } from './alone-of.ts';
import type { Place } from './command/rows.ts';
import type { Visit } from './house.ts';
import { copyPlaces } from './follow-of.ts';
import { keptPlace } from './kept-of.ts';
import { morePlaces } from './more-of.ts';

export const LAB_TITLE = 'Backtest an idea';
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

/** Whether the lab runs now, as the front door says it. Null: nobody knows yet, or not any more, and then nothing leads there. */
export function labRuns({ lab, nextDoor }: Pick<Plug, 'lab' | 'nextDoor'>): boolean | null {
  const now = nextDoor?.read();
  return !lab ? false : now?.is === 'known' ? now.value.some((one) => one.name === 'lab') : null;
}

/** To the page where an idea is tested, whatever the room showed when they left it. */
export function toIdeaPage(leave: (to: Visit) => void, market: MarketId | null = null): void {
  aloneAsked.test();
  leave({ room: 'lab', ...(market ? { market } : {}) });
}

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

let market: MarketId | null = null;
const watchers = new Set<() => void>();
export const labMarket = {
  read: (): MarketId | null => market,
  watch: (tell: () => void): (() => void) => (watchers.add(tell), () => void watchers.delete(tell)),
  set(next: MarketId | null | undefined): void {
    if (!next || next === market) return;
    market = next;
    for (const tell of watchers) tell();
  },
};
let words = '';
const heard = new Set<() => void>();
/** An idea somebody pressed in another room, in words. The lab takes it once. */
export const labWords = {
  read: (): string => words,
  watch: (tell: () => void): (() => void) => (heard.add(tell), () => void heard.delete(tell)),
  say(next: string): void {
    if (next === words) return;
    words = next;
    for (const tell of heard) tell();
  },
};
/** What an address of the lab asks for: the market an idea begins at, and one idea at work. */
export function labLeads({ market, part }: Pick<Visit, 'market' | 'part'>): void {
  labMarket.set(market);
  if (part) aloneAsked.run(part);
}
