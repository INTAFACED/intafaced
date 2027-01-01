// @vitest-environment happy-dom
/** Where the words beside the routes stand. The cards are TEST cards, as tall as they were measured in windows of these sizes. */
import { expect, test } from 'vitest';
import { lay } from './money-lines.ts';

type Card = readonly [top: number, bottom: number];
/** The right column from top to bottom, and where the trading account ends. */
interface Seen {
  readonly gap: number;
  readonly trading: Card;
  readonly outside: Card;
  readonly wallet: Card;
  readonly people: Card;
  /** Only who has dollars there has this card. */ readonly spending?: Card;
}
function picture({ gap, ...cards }: Seen): HTMLElement {
  const flow = document.createElement('div'),
    put = (el: HTMLElement, x: number, w: number, [top, bottom]: Card): void => {
      el.getBoundingClientRect = () => new DOMRect(x, top, w, bottom - top);
    };
  put(flow, 0, 900, [0, 600]);
  Object.defineProperty(flow, 'offsetWidth', { value: 900 });
  for (const [name, at] of Object.entries(cards)) {
    if (!at) continue;
    const card = flow.appendChild(document.createElement('div'));
    card.className = name === 'outside' || name === 'people' ? name : `vessel ${name}`;
    put(card, name === 'trading' ? 0 : 480 + gap, name === 'trading' ? 480 : 420 - gap, at);
  }
  return flow;
}
/** One line of small words stands on its route: 17 above it to 4 above it, as the style has it. Stacked, the time stands as far below. */
const hits = (seen: Seen): string[] => {
  const words = lay(picture(seen))!
    .tracks.filter((t) => !t.upright)
    .map(({ id, stacked, over: { x, w, y } }) => ({ id, x, right: x + w, top: y - 17, bottom: y + (stacked ? 17 : -4) }));
  return words.flatMap((a, i) =>
    words
      .slice(i + 1)
      .filter((b) => a.x < b.right && b.x < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.id} on ${b.id}`),
  );
};
const LAPTOP: Seen = { gap: 74, trading: [126, 301], outside: [126, 170], wallet: [194, 316], people: [340, 388], spending: [399, 485] };

// Catches: "$1.00 10 s" under "60 s", where the card of people gave its height away.
test.each<[string, Seen]>([
  ['1440 × 900', LAPTOP],
  ['1366 × 768', { ...LAPTOP, people: [340, 372], spending: [383, 469] }],
  ['1280 × 720', { ...LAPTOP, wallet: [192, 288], people: [310, 342], spending: [353, 439] }],
  ['with a line of people', { ...LAPTOP, people: [340, 417], spending: [428, 514] }],
  ['1920 × 1080', { gap: 88, trading: [126, 380], outside: [126, 176], wallet: [215, 337], people: [376, 462], spending: [481, 577] }],
])('no word beside a route stands on another one: %s', (_, seen) => {
  expect(hits(seen)).toEqual([]);
});

// Catches: the seconds written over the two lanes to Spending on a wide screen, where there is room before them.
test('on a wide screen the words of the way to somebody end before the lanes to Spending', () => {
  const at = lay(picture({ ...LAPTOP, gap: 124, people: [420, 518], spending: [560, 656] }))!.tracks.find(
    (t) => t.id === 'trading>somebody',
  )!;
  expect(at.over.x + at.over.w).toBeLessThan(480 + 124 - 24);
  expect(at.over.w).toBeGreaterThan(57);
});

// Catches: somebody whose dollars all lie in their own wallet sees no line at all, because a card is missing that they don't have.
test('without Spending every other line stays where it was', () => {
  const { spending: _, ...own } = LAPTOP,
    lines = (seen: Seen) => lay(picture(seen))!.tracks;
  expect(lines(own)).toEqual(lines(LAPTOP).filter((t) => t.from !== 'spending' && t.to !== 'spending'));
  expect(lines(own).map((t) => t.id)).toEqual([
    'wallet>trading',
    'trading>wallet',
    'trading>somebody',
    'outside>wallet',
    'wallet>somebody',
  ]);
});
