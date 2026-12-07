import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store; read the stored preferences once.
vi.mock('./preferences', async (original) => {
  const real = await original<typeof import('./preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { canTryAgain, Failure } from './ui';
import type { ApiResult } from './api';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
const refusal = (over: Partial<Refusal>): Refusal => ({ ok: false, reason: 'error', message: 'No earn rates are configured', ...over });

describe('Try again is for trouble that can clear, not for a missing setting', () => {
  it('is never offered when the outcome is unknown or sign-in is needed', () => {
    expect(canTryAgain(refusal({ reason: 'uncertain' }))).toBe(false);
    expect(canTryAgain(refusal({ reason: 'unauthorized' }))).toBe(false);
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
