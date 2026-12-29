import { expect, it } from 'vitest';
import { opens } from './opens';

// Catches: a press on an old picture that opens a form, a review or an order on the real page.
it('names what only opens something, and nothing that leads to an order or a payment', () => {
  expect(opens({ k: 'coin', id: 'SOL' } as never)).toBe('coin SOL');
  expect(opens({ k: 'worth' })).toBe('worth');
  for (const to of [
    { k: 'coin', id: 'SOL', buy: true },
    { k: 'line', id: 'a', act: 'close' },
    { k: 'send' },
    { k: 'review' },
    { k: 'withdraw' },
    null,
  ])
    expect(opens(to as never)).toBeUndefined();
});
