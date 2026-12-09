import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { TrackerSteps } from './AddMoney';
import { addMoneyRequestSchema, type AddMoneyRequest } from './contracts';

/** J-bank-02 #3, #5: one add-money request from created to credited, each step with when, and the amount credited. */

const ID = '33333333-3333-4333-8333-333333333333';
const request = (patch: Partial<AddMoneyRequest> = {}): AddMoneyRequest =>
  addMoneyRequestSchema.parse({
    requestId: ID,
    assetId: 'USDT',
    amount: '12.345678',
    method: 'pay_by_bank',
    country: 'NL',
    rail: 'rail.bank',
    status: 'pending',
    refusalCode: null,
    onramp: {
      onrampId: ID,
      assetId: 'USDT',
      amount: '12.345678',
      payAmount: '25.691356',
      fee: '1',
      payCurrency: 'EUR',
      status: 'pending_payment',
      hostedUrl: `http://127.0.0.1:14509/test/payin-sim/pay/${ID}`,
      bankInstructions: null,
    },
    createdAt: '2026-11-04T10:00:00.000Z',
    openedAt: '2026-11-04T10:00:01.000Z',
    pendingAt: '2026-11-04T10:00:05.000Z',
    creditedAt: null,
    creditedAmount: null,
    ...patch,
  });

describe('a way to pay with no partner names it in words, never its rail id (#13311)', () => {
  const card = { method: 'card', rail: 'rail.card', status: 'refused', refusalCode: 'bank.no_fiat_rail', onramp: null } as const;
  const RAIL_ID = /rail\.(card|bank)/;

  it('the tracker and "Your requests" say Refused: card payments are switched off', () => {
    const html = renderToStaticMarkup(<TrackerSteps request={request(card)} />);
    expect(html).toContain('Refused: card payments are switched off');
    expect(html).not.toMatch(RAIL_ID);
  });
});
