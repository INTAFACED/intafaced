import { describe, expect, it } from 'vitest';
import { mayBeginAnAsk } from './search-steps';

describe('mayBeginAnAsk', () => {
  // Catches: the chart jumping to another market while an order for this one is being typed; it only shows letter by letter in a running desk.
  it.each(['b', 'bu', 'buy', 'buy 1 eth', 'sh', 'sell half', 'close', 'cancel', '5', '$200 of eth', 'tell me'])(
    'keeps the chart still while %j may be an order, an exit or an alert',
    (typed) => expect(mayBeginAnAsk(typed)).toBe(true),
  );
  it.each(['eth', 'doge', 'tsla', 'gold', 'nvidia'])('lets the name %j move the chart', (typed) =>
    expect(mayBeginAnAsk(typed)).toBe(false),
  );
});
