import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./preferences', async (original) => {
  const real = await original<typeof import('./preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { canTryAgain } from './failure-words';
import { Failure } from './ui';
import type { ApiResult } from './api';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
const refusal = (over: Partial<Refusal>): Refusal => ({ ok: false, reason: 'error', message: 'No earn rates are configured', ...over });

describe('Try again is never offered for a request that may have gone through', () => {
  it('is never offered when the outcome is unknown or sign-in is needed', () => {
    expect(canTryAgain(refusal({ reason: 'uncertain' }))).toBe(false);
    expect(canTryAgain(refusal({ reason: 'unauthorized' }))).toBe(false);
  });

  // Catches: a Try again button under a money move that may have gone through; the button rule reads a plain string, so types and lint pass.
  it('is never offered for a money move whose answer was lost, however the reply arrived', () => {
    for (const reason of ['error', 'unreachable', 'invalid_response'] as const)
      for (const code of [
        'bank.ledger_outcome_unknown',
        'pay.rail_outcome_unknown',
        'bank.global_outcome_unknown',
        'bank.partner_reply_lost',
      ])
        expect(canTryAgain(refusal({ reason, code })), `${reason} ${code}`).toBe(false);
  });

  it('never says nothing was changed for a write whose outcome is unknown, even with a code', () => {
    const html = renderToStaticMarkup(
      <Failure
        result={refusal({ reason: 'uncertain', message: 'trade.matching_unavailable', code: 'trade.matching_unavailable' })}
        retry={() => undefined}
      />,
    );
    expect(html).toContain('Outcome not confirmed');
    expect(html).toContain('Check the original request before trying again');
    expect(html).not.toMatch(/nothing was changed|isn.t trading|paused/i);
    expect(html).not.toContain('trade.matching_unavailable');
    expect(html).not.toContain('Try again');
  });
});
