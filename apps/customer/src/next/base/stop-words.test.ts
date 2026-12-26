import { describe, expect, it } from 'vitest';
import {
  ANY_STOP,
  aStop,
  askNoStopButton,
  askNoStopReason,
  MIXED_STOP,
  noStopStatus,
  stopAction,
  stopCap,
  stopFor,
  stopFormLabel,
  stopNoun,
} from './stop-words.ts';

describe('the one word for a stop', () => {
  it('is the same for a long, a short and a coin, and stands in a sentence with its own article', () => {
    for (const side of ['long', 'short', 'coin', undefined] as const) {
      expect([stopNoun(side), stopCap(side), aStop(side), noStopStatus(side)]).toEqual(['stop', 'Stop', 'a stop', 'No stop']);
      expect([stopAction(false, side), stopAction(true, side), stopFormLabel(side)]).toEqual(['Set stop', 'Move stop', 'Stop loss']);
    }
    expect([stopFor(['long', 'short']), stopFor([]), ANY_STOP, MIXED_STOP]).toEqual(['stop', 'stop', 'stop', 'stop']);
  });

  it('answers "Am I safe?" for a trade without one, in English and in German', () => {
    for (const side of ['long', 'short'] as const) {
      expect(askNoStopReason('BTC', side, false)).toBe('Your BTC trade has no stop. Want one?');
      expect(askNoStopReason('BTC', side, true)).toBe('Dein BTC-Trade hat keinen Stopp. Möchtest du einen?');
      expect([askNoStopButton(side, false), askNoStopButton(side, false, true)]).toEqual(['Set stop', 'Move stop']);
      expect([askNoStopButton(side, true), askNoStopButton(side, true, true)]).toEqual(['Stopp setzen', 'Stopp ändern']);
    }
  });
});
