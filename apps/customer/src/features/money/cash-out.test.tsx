import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { BlockerWords } from './CashOut';

describe('cash out to a linked bank account', () => {
  it('names each reason in the customer’s words, and an unknown one plainly, its code kept off the page', () => {
    const words = (code: string, end: string | null = null) =>
      renderToStaticMarkup(<BlockerWords code={code} rail="rail.bank" coolingOffEndsAt={end} />);
    expect(words('bank.offramp_cooling_unset')).toContain('no cooling-off period');
    expect(words('bank.offramp_cooling_active', '2026-10-24T03:00:00.000Z')).toMatch(/from .+, when its cooling-off ends/);
    expect(words('bank.fiat_ramp_socket')).toContain('No banking partner pays out to bank accounts: rail.bank is switched off');
    expect(words('bank.something_new')).toContain(
      'This cash-out cannot go ahead. <small class="lt-muted" data-code="bank.something_new"></small>',
    );
    expect(words('rail.bank')).toContain('Reference: rail.bank');
  });
});
