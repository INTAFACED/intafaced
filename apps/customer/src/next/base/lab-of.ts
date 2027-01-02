/** Which market somebody stood at when they went to test an idea. It only fills in a word: nothing begins by it. */
import type { MarketId, Plug } from '../plug.ts';
import { aloneAsked } from './alone-of.ts';
import type { Visit } from './house.ts';

export const LAB_TITLE = 'Backtest an idea';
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
