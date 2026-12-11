import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseJourneys } from './roadmap.mjs';

const JOURNEY = [
  '# Cex-spot journeys',
  '',
  '## J-cex-spot-01: I sign up and trade',
  '- Persona: pro-trader',
  '- Tier: core',
  '- Order: 1',
  '- Starts: a visitor',
  '',
  '| # | The person does | They see | Slices | Proof today |',
  '| - | - | - | - | - |',
  '| 1 | Signs up | An account | I-kyc-compliance-06 | trade-onboarding.journey.ts (API) |',
  '| 2 | Places a limit buy | It rests | SP-order-entry-01, SP-lifecycle-history-01 | none |',
  '| 3 | Shares the order | A link | NO-SLICE | none |',
  '',
  '## J-cex-spot-02: I retry safely',
  '- Persona: pro-trader',
  '- Order: 2',
  '',
  '| # | The person does | They see | Slices | Proof today |',
  '| - | - | - | - | - |',
  '| 1 | Presses twice | One order | SP-order-entry-01 | none |',
  '',
  '## Coverage',
  '- Slices in no journey: SP-order-03: acceptance only',
].join('\n');

test('DEFERRED in brackets defers only the slices it names; the step stays live', () => {
  const text = JOURNEY.replace(
    '| 2 | Places a limit buy | It rests | SP-order-entry-01, SP-lifecycle-history-01 | none |',
    '| 2 | Places a limit buy | It rests | SP-order-entry-01 (history: SP-lifecycle-history-01, DEFERRED until launch prep) | none |',
  );
  const step = parseJourneys(text, 'cex-spot')[0].steps[1];
  assert.equal(step.deferred, undefined, 'the step is still counted');
  assert.deepEqual(step.slices, ['SP-order-entry-01']);
});
