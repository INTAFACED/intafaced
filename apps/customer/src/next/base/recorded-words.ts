/** What a recorded trade is called, in every room that shows it. Each size and time comes out of the loaded session. */
import type { ReplayPosition, ReplayScenarioPublic } from '../plug/replay.ts';
import { places } from './dec.ts';
import { money } from './format.ts';
import { clockTime, dayHeading } from './shared.ts';
import { stopNoun } from './stop-words.ts';

/** A price or a size with every figure it has: "49,380", "48,810.2", "2.5". */
export const figure = (value: string): string => money(value, { places: places(value) });
export const coin = (p: ReplayPosition): string => p.symbol.replace(/^[^:]*:/, '').replace(/-PERP$/, '');
/** More trades than this are counted, and one is named. Which of them the ten minutes hurt most, nobody is told before they decide. */
const NAMED = 3;
/** "You hold 2.5 BTC and have no auto-sell." What a real account had against a fall back then is nowhere public, so nothing is said about them. */
export function holds(s: ReplayScenarioPublic): string {
  const main = s.positions.find((p) => p.symbol === s.primaryMarket) ?? s.positions[0];
  if (main && s.positions.length > NAMED)
    return `You hold ${s.positions.length} trades, ${main.side === 'short' ? 'short ' : ''}${figure(main.size)} ${coin(main)} among them.`;
  const list = s.positions.map((p) => `${p.side === 'short' ? 'short ' : ''}${figure(p.size)} ${coin(p)}`),
    many = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : (list[0] ?? 'nothing'),
    bare = s.source === 'recorded' && s.positions.every((p) => !s.orders.some((o) => o.symbol === p.symbol && o.kind === 'stop')),
    guard = s.positions.every((p) => p.side === 'short')
      ? stopNoun('short')
      : s.positions.every((p) => p.side === 'long')
        ? stopNoun('long')
        : 'auto-sell or auto-close';
  return `You hold ${many}${bare && list.length ? `${list.length > 1 ? ',' : ''} and have no ${guard}` : ''}.`;
}
/** "24 December, 18:15", in the person's own time. */
export const whenOf = (s: Pick<ReplayScenarioPublic, 'startMs'>): string =>
  `${dayHeading(s.startMs, 'device')}, ${clockTime(s.startMs, 'device')}`;
/** What it is called in every search, and other words somebody may look for it with. */
export const FIRST_MINUTE = {
  id: 'first-minute',
  title: 'Take over a recorded trade',
  called: ['the first minute', 'first minute', 'show me the first minute', 'onboarding', 'intro'],
  also: 'start again introduction tutorial tour welcome new here learn beginning begin how does this work show me around recorded trade hidden ten minutes what do you do bitcoin no stop auto-sell',
} as const;
/** What the first recorded trade is known to say, so that its words stand while it is on its way. The loaded session's own take their place. */
export const FIRST_WORDS = { startMs: Date.UTC(2026, 11, 24, 18, 15), holds: 'You hold 2.5 BTC and have no auto-sell.' } as const;
