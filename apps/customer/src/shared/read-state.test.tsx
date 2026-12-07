import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store; read the stored preferences once.
vi.mock('./preferences', async (original) => {
  const real = await original<typeof import('./preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { ReadFailure } from './read-state';
import type { ApiResult } from './api';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
const refusal = (over: Partial<Refusal>): Refusal => ({ ok: false, reason: 'error', message: 'No earn rates are configured', ...over });
const noop = () => undefined;

describe('a read drawn on the Volt kit says what the old kit said', () => {
  it('never calls a write whose outcome is unknown refused or unchanged', () => {
    const html = renderToStaticMarkup(
      <ReadFailure
        result={refusal({ reason: 'uncertain', message: 'trade.matching_unavailable', code: 'trade.matching_unavailable' })}
        retry={noop}
      />,
    );
    expect(html).toContain('Outcome not confirmed');
    expect(html).toContain('role="alert"');
    expect(html).not.toMatch(/nothing was changed|isn.t trading|trade\.matching|Try again/i);
  });
});
