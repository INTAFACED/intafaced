import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '../venue-api';
import { whyEnded } from './venue-order-reason';
import { venueOrdersCopy } from './venue-orders-copy';

const ORDER = { status: 'canceled', cancelReason: null, filled: '0', reduceOnly: false, origin: 'user', trigger: null } as const;
const FIRED = { price: '46000', source: 'mark', role: 'stop_loss', state: 'triggered', triggeredAt: null, failure: null } as const;
const why = (over: Partial<VenueOrder>) => whyEnded(venueOrdersCopy.t, { ...ORDER, ...over });

describe('why a venue order ended, on its own page', () => {
  // Catches: a trader whose opening order was refused for margin told that a position they never had "had shrunk" (#16763). The venue
  // sends one word for every such end, so no type sees a sentence that is about another kind of order.
  it.each<[string, Partial<VenueOrder>, string]>([
    [
      'an opening order the venue refused',
      { status: 'rejected' },
      'Your free margin for this market did not cover it, so the venue refused it and nothing opened',
    ],
    ['a resting order it cancelled', {}, 'Your free margin for this market did not cover it, so the venue cancelled it and nothing opened'],
    [
      'an order that had filled in part',
      { filled: '0.005' },
      'Your free margin for this market did not cover the rest of it, so the venue cancelled what was left',
    ],
    [
      'a waiting entry it cancelled',
      { trigger: FIRED },
      'Your free margin did not cover it when its price was reached, so the venue cancelled it and nothing opened',
    ],
    [
      'a waiting entry it refused',
      { status: 'rejected', trigger: { ...FIRED, state: 'failed', failure: 'no margin' } },
      'Your free margin did not cover it when its price was reached, so the venue refused it and nothing opened',
    ],
    [
      'a waiting entry that had filled in part',
      { filled: '0.005', trigger: FIRED },
      'Your free margin for this market did not cover the rest of it, so the venue cancelled what was left',
    ],
    [
      'a stop loss that only closes',
      { reduceOnly: true, origin: 'stop', trigger: { ...FIRED, state: 'waiting' } },
      'Your account ran short of margin, so the venue cancelled it',
    ],
  ])('short of margin: %s', (_, order, sentence) => {
    expect(why({ cancelReason: 'margin', ...order })).toBe(sentence);
  });

  it('says a closing order lost its position, and an opening one only that it left with it', () => {
    expect(why({ cancelReason: 'position_closed', reduceOnly: true })).toBe('The position it closed is gone, so the venue cancelled it');
    expect(why({ cancelReason: 'position_closed' })).toBe(
      'Your position in this market was closed, so the venue cancelled this order with it',
    );
  });

  it('names an entry that ended and a scheduled cancel, and leaves an unknown word unsaid', () => {
    expect(why({ cancelReason: 'entry_ended', reduceOnly: true })).toContain('The entry it was attached to ended');
    expect(why({ cancelReason: 'scheduled_cancel' })).toContain('your scheduled cancel');
    expect(why({ cancelReason: 'something_new' })).toBe('Not recorded');
  });
});
