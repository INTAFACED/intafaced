import type { TakeGate } from './take-eligibility.js';
import type { TakeStepUp } from './take-step-up.js';
import type { ReleaseStepUp } from './release-step-up.js';
import type { InstrumentStepUp } from './instrument-step-up.js';

export function metTakeGate(): TakeGate {
  return {
    async eligibility() {
      return {
        checks: (['verification', 'contact', 'jurisdiction', 'deposit'] as const).map((id) => ({
          id,
          state: 'met' as const,
          reason: 'test.met',
          fix: null,
        })),
      };
    },
    async assertCanTake() {},
  };
}

export function confirmedTakeStepUp(): TakeStepUp {
  return {
    async assertConfirmed() {},
    async window() {
      return { confirmedUntil: null };
    },
  };
}

export function confirmedReleaseStepUp(): ReleaseStepUp {
  return {
    async assertConfirmed() {},
    async window() {
      return { confirmedUntil: null };
    },
  };
}

export function confirmedInstrumentStepUp(): InstrumentStepUp {
  return {
    async assertConfirmed() {},
  };
}
