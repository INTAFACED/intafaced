import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { Method, Outcome } from './add-money/AddMoneyRoom';
import { addMoneyRequestSchema, type AddMoneyRequest } from './contracts';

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
  const bank = { method: 'pay_by_bank', rail: 'rail.bank', status: 'refused', refusalCode: 'bank.no_fiat_rail', onramp: null } as const;
  const RAIL_ID = /rail\.(card|bank)/;

  it('the outcome after Ask names bank payments in its sentence; the rail id stays only as its reference (J-bank-02 #2)', () => {
    const html = renderToStaticMarkup(<Outcome request={request(bank)} />);
    expect(html).toContain('No partner for bank payments is connected');
    const sentence = html.match(/<p>(.*?)<\/p>/)?.[1] ?? '';
    expect(sentence).not.toMatch(RAIL_ID);
    expect(html).toMatch(/<small class="lt-muted">rail\.bank( · Reference: bank\.no_fiat_rail)?<\/small>/);
  });

  it('a way to pay says which payments it needs a partner for', () => {
    const row = {
      method: 'card',
      rail: 'rail.card',
      quote: null,
      blocker: 'bank.no_fiat_rail',
      standIn: null,
      payStandIn: null,
    } as const;
    const html = renderToStaticMarkup(<Method row={row} chosen={false} onChoose={() => undefined} />);
    expect(html).toContain('Needs a partner for card payments, which are switched off in this build.');
    expect(html).not.toMatch(RAIL_ID);
  });
});
