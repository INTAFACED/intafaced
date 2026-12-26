import { describe, expect, it } from 'vitest';
import { askNoStopButton, askNoStopReason, noStopStatus, stopAction, stopCap, stopFormLabel, stopNoun } from './stop-words.ts';

describe('stop-words (side-aware beginner protection copy)', () => {
  it('uses auto-sell for longs and owned coins and keeps (stop loss) once in form labels', () => {
    for (const side of ['long', 'coin'] as const) {
      expect(stopNoun(side)).toBe('auto-sell');
      expect(stopCap(side)).toBe('Auto-sell');
      expect(stopFormLabel(side)).toBe('Auto-sell (stop loss)');
      expect(stopAction(false, side)).toBe('Set auto-sell');
      expect(stopAction(true, side)).toBe('Move auto-sell');
      expect(noStopStatus(side)).toBe('No auto-sell');
    }
    expect(askNoStopReason('BTC', 'long', false)).toBe('Your BTC trade has no auto-sell on drops. Want one?');
    expect(askNoStopButton('long', false)).toBe('Set auto-sell');
    expect(askNoStopReason('BTC', 'long', true)).toBe('Dein BTC-Kauf hat keinen Auto-Verkauf bei Kursfall. Möchtest du einen?');
    expect(askNoStopButton('long', true)).toBe('Auto-Verkauf setzen');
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
    expect(stopFormLabel('short')).toBe('Auto-close (stop loss)');
    expect(stopAction(false, 'short')).toBe('Set auto-close');
    expect(stopAction(true, 'short')).toBe('Move auto-close');
    expect(noStopStatus('short')).toBe('No auto-close');
    expect(askNoStopReason('ETH', 'short', false)).toBe('Your ETH trade has no auto-close if ETH rises. Want one?');
  });
});
