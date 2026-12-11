import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { TrackerSteps, walletDeliveryMessage } from './AddMoney';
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

const states = (html: string) => [...html.matchAll(/data-step="(\w+)" data-state="(\w+)"/g)].map((m) => `${m[1]}:${m[2]}`);

describe('the add-money tracker', () => {
  describe('bought to the wallet (J-dex-protocol-05 #4)', () => {
    it('the message to sign is the one svc-bank checks, byte for byte', () => {
      expect(walletDeliveryMessage('AAAAAAAA-0000-4000-8000-000000000000', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266')).toBe(
        [
          'INTAFACED buy to wallet',
          'Request: aaaaaaaa-0000-4000-8000-000000000000',
          'Wallet: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
          'Signing this proves you control this wallet, so a purchase can be delivered to it. It moves no funds and approves nothing else.',
        ].join('\n'),
      );
    });

    const WALLET = '0x00000000000000000000000000000000000ab0b5';
    const TX = `0x${'ab'.repeat(32)}`;

    it('waiting: the last step is the delivery to the wallet, which names the address, and nothing is credited', () => {
      const html = renderToStaticMarkup(<TrackerSteps request={request({ walletAddress: WALLET })} />);
      expect(states(html)).toEqual(['created:done', 'opened:done', 'pending:done', 'credited:todo']);
      expect(html).toContain('Delivered to your wallet');
      expect(html).toContain(`Your wallet: ${WALLET}`);
      expect(html).toContain('data-state="waiting"');
      expect(html).not.toContain('tracker-credited');
    });

    it('delivered: every step done, the address and the partner’s transfer on chain, and nothing credited here', () => {
      const html = renderToStaticMarkup(
        <TrackerSteps
          request={request({ status: 'delivered', walletAddress: WALLET, deliveredAt: '2026-11-04T10:01:00.000Z', deliveryTx: TX })}
        />,
      );
      expect(states(html)).toEqual(['created:done', 'opened:done', 'pending:done', 'credited:done']);
      expect(html).toContain(`Delivered to ${WALLET}`);
      expect(html).toContain(`href="/chain/tx/${TX}"`);
      expect(html).not.toContain('tracker-credited');
      expect(html).not.toContain('Credited');
    });
  });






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
