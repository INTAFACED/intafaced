import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import type { Offer, TakeQuote } from '../schemas';
import { TakeAvailable, TakeReviewDetails } from './TakeOffer';
import { CounterpartyMetrics, CounterpartyName } from '../p2p-counterparty/CounterpartyRoom';
import { TraderName, TraderSummary } from './Trader';

const SELLER = 's0000000-0000-4000-8000-000000000002';
const offer: Offer = {
  takerRequirements: null,
  autoReply: '',
  id: 'o1',
  makerId: SELLER,
  side: 'sell',
  asset: 'USDT',
  fiatCurrency: 'EUR',
  priceType: 'fixed',
  price: '0.92',
  minAmount: '10',
  maxAmount: '500',
  remainingAmount: '300',
  methods: ['sepa', { id: 'wise' }],
  terms: '',
  status: 'active',
  createdAt: '2026-10-17T00:00:00Z',
  totalAmount: '500',
  filledAmount: '0',
  tradesCompleted: 0,
  nonInstantMethods: [],
  acceptsNonInstant: false,
  releaseWindowSeconds: null,
  pauseReason: null,
  closeReason: null,
  visibility: 'public',
  statusSince: '2026-10-17T00:00:00Z',
  relistedFrom: null,
};

const quote: TakeQuote = {
  amount: '100',
  price: '0.92',
  fiatAmount: '92',
  feeBps: 30,
  fee: '0.3',
  netAmount: '99.7',
  reservationExpiresAt: '2026-10-18T10:15:00.000Z',
};

const reputation = (over: Partial<import('../schemas').Reputation> = {}): import('../schemas').Reputation => ({
  tradesTotal: 0,
  completed: 0,
  cancelled: 0,
  disputed: 0,
  disputesLost: 0,
  completionRate: 0,
  avgReleaseSecs: 0,
  badges: [],
  merchant: null,
  handle: null,
  memberSince: null,
  profile: { status: 'unwired', code: 'p2p.public_profile_unwired' },
  trades30d: 0,
  completionRate30d: null,
  completionRateTotal: null,
  completionDefinition: { numerator: 'completed', denominator: 'escrowed', window30d: '30 days', noHistory: 'none yet' },
  avgPaySecs: null,
  rating: null,
  verification: null,
  ...over,
});

it('shows a dash and “No trades yet” for a trader with no history, never 0% or 0s', () => {
  const out = renderToString(<CounterpartyMetrics data={reputation()} />);
  expect(out).toContain('—');
  expect(out).toContain('No trades yet');
  expect(out).not.toContain('0%');
  expect(out).not.toMatch(/>0<|0\s*s</);
  expect(out).not.toContain('shows zero');
});

it('shows the real rate and release time once there are completed trades, and a dash for release when none completed', () => {
  const record = renderToString(
    <CounterpartyMetrics data={reputation({ tradesTotal: 10, completed: 8, cancelled: 2, completionRate: 0.8, avgReleaseSecs: 190 })} />,
  );
  expect(record).toContain('80%');
  expect(record).toContain('190');
  expect(record).toContain('8 of 10');
  const cancelledOnly = renderToString(
    <CounterpartyMetrics data={reputation({ tradesTotal: 2, completed: 0, cancelled: 2, completionRate: 0 })} />,
  );
  expect(cancelledOnly).toContain('0%');
  expect(cancelledOnly).toContain('No completed trades yet');
});

it('names the counterparty by handle, or says there is none, and never by account id', () => {
  const named = renderToString(<CounterpartyName resource={{ status: 'ready', data: reputation({ handle: 'test_friend' }) }} />);
  expect(named).toContain('@test_friend');
  const unnamed = renderToString(<CounterpartyName resource={{ status: 'ready', data: reputation() }} />);
  expect(unnamed).toContain('Member');
  const absent = renderToString(
    <CounterpartyName
      resource={{ status: 'ready', data: reputation({ profile: { status: 'absent', code: 'p2p.public_profile_absent' } }) }}
    />,
  );
  expect(absent).toContain('—');
  expect(absent).toContain('No public handle');
  const failed = renderToString(
    <CounterpartyName resource={{ status: 'failed', failure: { ok: false, reason: 'error', message: 'x' } }} />,
  );
  expect(failed).toContain('Member');
  expect(renderToString(<CounterpartyName resource={{ status: 'loading' }} />)).toBe('');
});

it('puts the payment method and the counterparty in the order review, on both sides', () => {
  const buying = renderToString(
    <TakeReviewDetails offer={offer} quote={quote} methodLabel="SEPA bank transfer" counterparty={<TraderName record={null} />} />,
  );
  expect(buying).toContain('Seller');
  expect(buying).toContain('Member');
  expect(buying).toContain('Payment method');
  expect(buying).toContain('SEPA bank transfer');
  expect(buying).toContain('99.7 USDT');
  const selling = renderToString(
    <TakeReviewDetails
      offer={{ ...offer, side: 'buy' }}
      quote={quote}
      methodLabel="Wise"
      counterparty={<TraderName record={{ ok: true, data: reputation({ handle: 'test_friend' }) }} />}
    />,
  );
  expect(selling).toContain('Buyer');
  expect(selling).toContain('@test_friend');
  expect(selling).toContain('Wise');
});

it('shows the seller’s available balance, or says it could not be read', () => {
  expect(renderToString(<TakeAvailable state={{ ok: true, data: '530.152142' }} asset="USDT" />)).toContain('Available 530.152142 USDT');
  expect(renderToString(<TakeAvailable state={{ ok: false, reason: 'error', message: 'x' }} asset="USDT" />)).toContain(
    'couldn’t read your available balance',
  );
  expect(renderToString(<TakeAvailable state="loading" asset="USDT" />)).toBe('');
  expect(renderToString(<TakeAvailable state={null} asset="USDT" />)).toBe('');
});

it('shows a dash, not 0%, while a trader’s only trades are still open', () => {
  const open = renderToString(<CounterpartyMetrics data={reputation({ tradesTotal: 1, completed: 0, cancelled: 0 })} />);
  expect(open).toContain('—');
  expect(open).toContain('No finished trades yet');
  expect(open).not.toContain('0%');
  expect(open).not.toContain('0 of 1');
  const cancelled = renderToString(<CounterpartyMetrics data={reputation({ tradesTotal: 2, completed: 0, cancelled: 2 })} />);
  expect(cancelled).toContain('0%');
  expect(cancelled).toContain('No completed trades yet');
});

it('says a maker has no finished orders yet instead of a 0% record on the board', () => {
  const out = renderToString(
    <TraderSummary record={{ ok: true, data: reputation({ tradesTotal: 3, completed: 0, cancelled: 0, completionRate: 0 }) }} />,
  );
  expect(out).toContain('3 orders · none finished yet');
  expect(out).not.toContain('0%');
  const cancelledOnly = renderToString(
    <TraderSummary record={{ ok: true, data: reputation({ tradesTotal: 2, completed: 0, cancelled: 2, completionRate: 0 }) }} />,
  );
  expect(cancelledOnly).toContain('0%');
});
