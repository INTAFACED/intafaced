import { describe, expect, it } from 'vitest';
import { askNoStopButton, askNoStopReason, metNoun, noStopStatus, stopAction, stopCap, stopFormLabel, stopNoun } from './stop-words.ts';

describe('stop-words (protective exits)', () => {
  it('uses stop loss for longs and owned coins and in form labels', () => {
    for (const side of ['long', 'coin'] as const) {
      expect(stopNoun(side)).toBe('stop loss');
      expect(stopCap(side)).toBe('Stop loss');
      expect(stopFormLabel(side)).toBe('Stop loss');
      expect(stopAction(false, side)).toBe('Set stop loss');
      expect(stopAction(true, side)).toBe('Move stop loss');
      expect(noStopStatus(side)).toBe('No stop loss');
    }
    expect(askNoStopReason('BTC', 'long', false)).toBe('Your BTC trade has no stop loss on drops. Want one?');
    expect(askNoStopButton('long', false)).toBe('Set stop loss');
    expect(askNoStopReason('BTC', 'long', true)).toBe('Dein BTC-Kauf hat keinen Stop-Loss bei Kursfall. Möchtest du einen?');
    expect(askNoStopButton('long', true)).toBe('Stop-Loss setzen');
  });

  // Catches: an answer to "what if" that prints the code's own word "target", or calls an order that opens a trade an exit.
  it('a what-if answer calls what fills on the way what every other screen calls it', () => {
    expect((['stop', 'target', 'buy', 'sell', 'liquidation'] as const).map((what) => metNoun(what))).toEqual([
      'stop loss',
      'take profit',
      'buy',
      'sell',
      'liquidation',
    ]);
    expect(metNoun('stop', 'short')).toBe(stopNoun('short'));
  });

  it('never says auto-sell or Auto-Verkauf for a short trade', () => {
    const outputs = [
      stopNoun('short'),
      stopCap('short'),
      stopFormLabel('short'),
      stopAction(false, 'short'),
      stopAction(true, 'short'),
      noStopStatus('short'),
      askNoStopReason('BTC', 'short', false),
      askNoStopButton('short', false),
      askNoStopButton('short', false, true),
      askNoStopReason('BTC', 'short', true),
      askNoStopButton('short', true),
      askNoStopButton('short', true, true),
    ];
    for (const text of outputs) {
      expect(text.toLowerCase()).not.toContain('auto-sell');
      expect(text.toLowerCase()).not.toContain('auto-verkauf');
    }
    expect(askNoStopButton('short', true)).toBe('Stop-Loss setzen');
    expect(askNoStopButton('short', true, true)).toBe('Stop-Loss ändern');
    expect(stopFormLabel('short')).toBe('Stop loss');
    expect(stopAction(false, 'short')).toBe('Set stop loss');
    expect(stopAction(true, 'short')).toBe('Move stop loss');
    expect(noStopStatus('short')).toBe('No stop loss');
    expect(askNoStopReason('ETH', 'short', false)).toBe('Your ETH trade has no stop loss if ETH rises. Want one?');
  });
});
