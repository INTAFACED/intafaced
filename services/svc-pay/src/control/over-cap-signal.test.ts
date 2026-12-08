import { describe, expect, it } from 'vitest';
import {
  capturedOverCapTotal,
  emitCapturedOverCap,
  onCapturedOverCap,
  resetCapturedOverCapTotalForTests,
  type CapturedOverCapSignal,
} from './over-cap-signal.js';

const signal = (over: Partial<CapturedOverCapSignal> = {}): CapturedOverCapSignal => ({
  paymentId: 'pay-1',
  merchantId: 'mer-1',
  assetCode: 'USDT',
  amount: '10',
  exceeded: ['daily_intake'],
  ...over,
});

describe('captured_over_cap signal', () => {
  it('a throwing listener does not stop the counter or the next listener', () => {
    resetCapturedOverCapTotalForTests();
    const seen: string[] = [];
    const stopBad = onCapturedOverCap(() => {
      throw new Error('log down');
    });
    const stopGood = onCapturedOverCap((row) => seen.push(row.paymentId));
    try {
      expect(() => emitCapturedOverCap(signal())).not.toThrow();
      expect(capturedOverCapTotal()).toBe(1);
      expect(seen).toEqual(['pay-1']);
    } finally {
      stopBad();
      stopGood();
    }
  });
});
