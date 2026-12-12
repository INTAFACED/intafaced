import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { BlockerWords, QuoteView, RequestRows } from './CashOut';
import { type CashOutQuote, type CashOutRequest } from './contracts';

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

  it('names the partner bank that holds the balance, and gives money back to it, once (J-bank-03 adapted)', () => {
    const at = 'TEST partner bank';
    expect(renderToStaticMarkup(<QuoteView quote={quote({ heldAt: at })} />)).toContain('Available now at TEST partner bank');
    const failed = renderToStaticMarkup(
      <RequestRows
        rows={[
          request({
            status: 'failed',
            heldAt: at,
            partnerMoveId: 'test-partner-move-000000000001',
            refusalCode: null,
            failureCode: 'bank.payout_account_closed',
            failedAt: '2026-10-23T05:00:00.000Z',
          }),
        ]}
      />,
    );
    expect(failed).toContain('20 USDT is back in your balance at TEST partner bank, once.');
    const never = renderToStaticMarkup(
      <RequestRows
        rows={[
          request({
            status: 'failed',
            heldAt: at,
            refusalCode: null,
            failureCode: 'bank.payout_rejected',
            failedAt: '2026-10-23T05:00:00.000Z',
          }),
        ]}
      />,
    );
    expect(never).toContain('Nothing left your balance.');
    expect(never).not.toContain('is back in your balance');
    const back = renderToStaticMarkup(
      <RequestRows
        rows={[
          request({
            status: 'returned',
            heldAt: at,
            refusalCode: null,
            failureCode: 'bank.payout_returned_by_bank',
            returnedAmount: '5',
            remainsPaidOut: '15',
            completedAt: '2026-10-23T05:00:00.000Z',
            returnedAt: '2026-10-23T06:00:00.000Z',
          }),
        ]}
      />,
    );
    expect(back).toContain('5 USDT of 20 USDT came back to your balance at TEST partner bank, once. The other 15 USDT stays paid out.');
  });
});
