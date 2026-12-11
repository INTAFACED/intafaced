import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { BlockerWords, QuoteView, RequestRows } from './CashOut';
import { type CashOutQuote, type CashOutRequest } from './contracts';
import { BANK_CASH_OUT_QUOTE, BANK_CASH_OUT_REQUESTS } from '@intafaced/contracts/bank-cash-out-procedures';

const quote = (patch: Partial<CashOutQuote> = {}): CashOutQuote => ({
  assetId: 'USDT',
  amount: '20',
  available: '50',
  heldAt: null,
  account: {
    accountId: '0f4a2b8e-1c3d-4e5f-8a9b-0c1d2e3f4a5b',
    label: 'TEST salary account',
    holderName: 'TEST Holder',
    ibanMasked: 'GB82 •••• 5432',
    country: 'GB',
    state: 'unverified',
    usable: false,
    blocker: 'bank.linked_account_unverified',
    verificationRail: 'rail.bank',
    linkedAt: '2026-10-23T03:00:00.000Z',
    coolingOffEndsAt: '2026-10-24T03:00:00.000Z',
  },
  rail: 'rail.bank',
  fee: null,
  receiveAmount: null,
  receiveCurrency: null,
  blocker: 'bank.linked_account_unverified',
  standIn: null,
  ...patch,
});

const request = (patch: Partial<CashOutRequest> = {}): CashOutRequest => ({
  requestId: '6a1f0c2e-3b4d-4e5f-8a9b-1c2d3e4f5a6b',
  assetId: 'USDT',
  amount: '20',
  linkedAccountId: '0f4a2b8e-1c3d-4e5f-8a9b-0c1d2e3f4a5b',
  rail: 'rail.bank',
  status: 'refused',
  refusalCode: 'bank.linked_account_unverified',
  fee: null,
  receiveAmount: null,
  receiveCurrency: null,
  payoutRef: null,
  ledgerTxId: null,
  heldAt: null,
  partnerMoveId: null,
  failureCode: null,
  returnedAmount: null,
  remainsPaidOut: null,
  createdAt: '2026-10-23T04:00:00.000Z',
  completedAt: null,
  failedAt: null,
  cancelledAt: null,
  returnedAt: null,
  ...patch,
});

describe('cash out to a linked bank account', () => {
  it('shows the amount and the available balance, a fee and arrival "not set", and the account as the reason', () => {
    const html = renderToStaticMarkup(<QuoteView quote={quote()} />);
    expect(html).toContain('Available now');
    expect(html).toContain('TEST salary account (GB82 •••• 5432)');
    expect(html.match(/not set/g)).toHaveLength(2);
    expect(html).toContain(
      'This account is unverified. Only a banking partner can verify it, and rail.bank is switched off in this build.',
    );
    expect(html).toContain('data-code="bank.linked_account_unverified"');
    expect(html).not.toContain('Reference: bank.');
    expect(html).not.toContain('WEST');
  });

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

  it('lists each kept request as not sent, with its amount, rail and reason', () => {
    const html = renderToStaticMarkup(<RequestRows rows={[request()]} />);
    expect(html).toContain('Not sent');
    expect(html).toContain('rail.bank');
    expect(html).not.toContain('Reference: bank.linked_account_unverified');
    expect(renderToStaticMarkup(<RequestRows rows={[]} />)).toContain('You have not asked to cash out.');
  });






  it('parses the bank’s answers, and refuses a fee that is not a decimal string', () => {
    expect(BANK_CASH_OUT_QUOTE.output.parse(quote())).toMatchObject({ fee: null, receiveAmount: null });
    expect(BANK_CASH_OUT_QUOTE.output.safeParse({ ...quote(), fee: 1.5 }).success).toBe(false);
    expect(BANK_CASH_OUT_REQUESTS.output.safeParse([{ ...request(), status: 'held' }]).success).toBe(false);
    const { fee: _fee, payoutRef: _ref, ...older } = request();
    expect(BANK_CASH_OUT_REQUESTS.output.safeParse([older]).success).toBe(false);
    expect(BANK_CASH_OUT_REQUESTS.output.parse([{ ...request(), fee: null, payoutRef: null }])[0]).toMatchObject({
      fee: null,
      payoutRef: null,
    });
  });
});
