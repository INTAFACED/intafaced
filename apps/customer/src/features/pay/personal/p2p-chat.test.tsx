import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { createApiClient } from '../../../shared/api';
import { createPayMutationGuard, createPersonalPayApi } from '../pay-api';
import type { ChatMessage, Reputation } from '../schemas';
import { BlockConfirmBody, ContactButtons } from './ContactActions';
import { ChatView } from './OrderChat';
import type { ChatState } from './p2p-chat-model';

const ME = 'b0000000-0000-4000-8000-000000000001';
const THEM = 's0000000-0000-4000-8000-000000000002';
const TRADE = '11111111-1111-4111-8111-111111111111';
const trade = { buyerId: ME, sellerId: THEM, status: 'escrowed' as const };
const NOW = Date.parse('2026-10-18T12:00:00Z');

const message = (n: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  tradeId: TRADE,
  senderId: THEM,
  clientId: `c${n}`,
  text: `message number ${n}`,
  createdAt: `2026-10-18T10:0${n}:00.000Z`,
  ...over,
});
const state = (over: Partial<ChatState> = {}): ChatState => ({
  phase: 'ready',
  loadFailure: null,
  refreshFailure: null,
  messages: [],
  pending: [],
  unreadAtOpen: 0,
  firstUnread: null,
  lastNotified: null,
  nextReadMs: 5000,
  unreadBelow: null,
  ...over,
});
const view = (over: Partial<Parameters<typeof ChatView>[0]> = {}) =>
  renderToString(
    <ChatView
      state={state()}
      trade={trade}
      viewer={ME}
      now={NOW}
      counterparty="@test_friend"
      draft=""
      onDraft={() => {}}
      onQuick={() => {}}
      onSend={() => {}}
      onRefresh={() => {}}
      onResend={() => {}}
      onEdit={() => {}}
      onDiscard={() => {}}
      {...over}
    />,
  );

describe('the order chat', () => {
  it('keeps people’s own words as text, never as markup', () => {
    const out = view({ state: state({ messages: [message(1, { text: '<img src=x onerror=alert(1)>' })] }) });
    expect(out).not.toContain('<img src=x');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

const buttons = (over: Partial<Parameters<typeof ContactButtons>[0]> = {}) =>
  renderToString(
    <ContactButtons
      view={{ status: 'ready', following: false, blocking: false }}
      self={false}
      busy={null}
      saved={null}
      failure={null}
      onChange={() => {}}
      onAskBlock={() => {}}
      onReload={() => {}}
      {...over}
    />,
  );

describe('a block that only half went through', () => {
  it('says the unfollow happened and the block did not', () => {
    const out = renderToString(<BlockConfirmBody busy={false} failure="unconfirmed" partial onConfirm={() => {}} onCancel={() => {}} />);
    expect(out).toContain('You no longer follow them, but the block didn’t go through.');
    expect(renderToString(<BlockConfirmBody busy={false} failure="unconfirmed" onConfirm={() => {}} onCancel={() => {}} />)).not.toContain(
      'no longer follow',
    );
    expect(buttons({ failure: 'unconfirmed', partial: true })).toContain('You no longer follow them');
  });
});

// ── The calls themselves: procedure names, inputs and error codes as svc-p2p defines them ─────────────────────────

const ok = (data: unknown) => new Response(JSON.stringify({ result: { data } }));
const refusal = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { message: 'raw service text', data: { intafacedCode: code } } }), { status });

type Call = { procedure: string; method: string; input?: unknown; body?: unknown };
function service(routes: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  const api = createApiClient({
    fetch: async (url, options) => {
      const parsed = new URL(String(url), 'http://isolated.invalid');
      const procedure = decodeURIComponent(parsed.pathname.split('/trpc/')[1]!);
      const call: Call = {
        procedure,
        method: options?.method ?? 'GET',
        ...(parsed.searchParams.get('input') ? { input: JSON.parse(parsed.searchParams.get('input')!) } : {}),
        ...(options?.body ? { body: JSON.parse(String(options.body)) } : {}),
      };
      calls.push(call);
      const route = routes[procedure];
      if (!route) throw new Error(`unexpected call ${procedure}`);
      return route(call);
    },
  });
  return { calls, pay: createPersonalPayApi(api, ME, createPayMutationGuard()) };
}
const stored = (n: number) => ({
  ...message(n, { senderId: ME }),
  created: true,
  notify: { delivered: false, code: 'p2p.chat_notify_unwired' },
});

describe('calling svc-p2p', () => {
  it('lists chat messages with the cursor and a limit, and parses the page', async () => {
    const svc = service({ 'chat.messages.list': () => ok({ messages: [message(1)], nextCursor: null, unread: 1 }) });
    const first = await svc.pay.chatMessages(TRADE, { cursor: null, limit: 100 });
    const next = await svc.pay.chatMessages(TRADE, { cursor: message(1).id, limit: 100 });
    expect(first).toMatchObject({ ok: true, data: { unread: 1 } });
    expect(next.ok).toBe(true);
    expect(svc.calls[0]).toEqual({ procedure: 'chat.messages.list', method: 'GET', input: { tradeId: TRADE, limit: 100 } });
    expect(svc.calls[1]!.input).toEqual({ tradeId: TRADE, limit: 100, cursor: message(1).id });
  });

  it('sends text with a client id as the idempotency key', async () => {
    const svc = service({ 'chat.messages.send': () => ok(stored(1)) });
    const result = await svc.pay.chatSend(TRADE, 'hello', 'client-1');
    expect(result.ok).toBe(true);
    expect(svc.calls).toEqual([
      { procedure: 'chat.messages.send', method: 'POST', body: { tradeId: TRADE, text: 'hello', clientId: 'client-1' } },
    ]);
  });

  it('rejects a reply that is not a chat page rather than showing it', async () => {
    const svc = service({ 'chat.messages.list': () => ok({ messages: [{ id: 'nope' }], nextCursor: null, unread: 0 }) });
    const result = await svc.pay.chatMessages(TRADE, { cursor: null, limit: 100 });
    expect(result).toMatchObject({ ok: false, reason: 'invalid_response' });
  });

  it('lists contacts and changes them with an idempotency key', async () => {
    const lists = { following: [THEM], blocking: [] };
    const svc = service({
      'contacts.list': () => ok(lists),
      'contacts.follow': () => ok(lists),
      'contacts.unfollow': () => ok({ following: [], blocking: [] }),
      'contacts.block': () => ok({ following: [], blocking: [THEM] }),
      'contacts.unblock': () => ok({ following: [], blocking: [] }),
    });
    expect(await svc.pay.contacts()).toEqual({ ok: true, data: lists });
    await svc.pay.setContact('follow', THEM, 'contact:follow:abcdefgh');
    await svc.pay.setContact('unfollow', THEM, 'contact:unfollow:abcdefgh');
    await svc.pay.setContact('block', THEM, 'contact:block:abcdefgh');
    await svc.pay.setContact('unblock', THEM, 'contact:unblock:abcdefgh');
    expect(svc.calls.map((call) => call.procedure)).toEqual([
      'contacts.list',
      'contacts.follow',
      'contacts.unfollow',
      'contacts.block',
      'contacts.unblock',
    ]);
    expect(svc.calls[1]).toEqual({
      procedure: 'contacts.follow',
      method: 'POST',
      body: { peerId: THEM, idempotencyKey: 'contact:follow:abcdefgh' },
    });
  });

  it('reads the service’s typed refusal codes through to plain kinds', async () => {
    const { serviceFailureKind } = await import('./p2p-chat-model');
    const svc = service({
      'chat.messages.list': () => refusal(404, 'p2p.trade_not_found'),
      'chat.messages.send': () => refusal(412, 'p2p.chat_attachment_unwired'),
      'contacts.follow': () => refusal(403, 'p2p.contact_self'),
      'contacts.block': () => refusal(403, 'denied.kyc_required'),
    });
    const read = await svc.pay.chatMessages(TRADE, { cursor: null, limit: 100 });
    const send = await svc.pay.chatSend(TRADE, 'x', 'c');
    const self = await svc.pay.setContact('follow', ME, 'contact:follow:abcdefgh');
    const verify = await svc.pay.setContact('block', THEM, 'contact:block:abcdefgh');
    for (const result of [read, send, self, verify]) expect(result.ok).toBe(false);
    expect([read, send, self, verify].map((r) => (r.ok ? '' : serviceFailureKind(r)))).toEqual([
      'notParty',
      'attachment',
      'self',
      'verify',
    ]);
  });

  it('sends nothing when signed out', async () => {
    const svc = service({});
    const signedOut = createPersonalPayApi(createApiClient({ fetch: async () => new Response('') }), null, createPayMutationGuard());
    expect(await signedOut.chatMessages(TRADE, { cursor: null, limit: 1 })).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(await signedOut.chatSend(TRADE, 'x', 'c')).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(await signedOut.contacts()).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(svc.calls).toHaveLength(0);
  });
});

// ── Items from the live trade walk ───────────────────────────────────────────────────────────────────────────────

import { findRoom, resolveAlias } from '../../../app/navigation';
import { OrderResult } from '../P2POrder';
import type { Trade } from '../schemas';

const fullTrade = (over: Partial<Trade> = {}): Trade => ({
  id: TRADE,
  offerId: '22222222-2222-4222-8222-222222222222',
  sellerId: THEM,
  buyerId: ME,
  asset: 'USDT',
  amount: '10',
  fiatCurrency: 'USD',
  fiatAmount: '10',
  price: '1',
  method: 'local_test_bank',
  status: 'escrowed',
  resolution: null,
  deadlineAt: null,
  createdAt: '2026-10-18T10:00:00Z',
  escrowedAt: '2026-10-18T10:00:01Z',
  resolvedAt: null,
  settledAt: null,
  sharedFrom: false,
  releaseWindowSeconds: null,
  escrowKind: 'ledger',
  contract: null,
  ...over,
});

describe('who a counterparty is', () => {
  it('shows the handle when there is one, a dash only when identity says there is none, and “Member” when it cannot say', async () => {
    const { TraderName } = await import('./Trader');
    // `profile` absent is a reply the record refuses; the name still reads "Member" if one ever reached it.
    const record = (handle: string | null, profile?: 'unwired' | 'absent' | 'found') => ({
      ok: true as const,
      data: {
        tradesTotal: 0,
        completed: 0,
        cancelled: 0,
        disputed: 0,
        disputesLost: 0,
        completionRate: 0,
        avgReleaseSecs: 0,
        badges: [],
        merchant: null,
        handle,
        memberSince: null,
        trades30d: 0,
        completionRate30d: null,
        completionRateTotal: null,
        completionDefinition: { numerator: 'completed', denominator: 'escrowed', window30d: '30 days', noHistory: 'none yet' },
        avgPaySecs: null,
        rating: null,
        verification: null,
        ...(profile ? { profile: { status: profile, code: `p2p.public_profile_${profile}` as const } } : {}),
      } as Reputation,
    });
    expect(renderToString(<TraderName record={record('test_friend', 'found')} />)).toContain('@test_friend');
    const absent = renderToString(<TraderName record={record(null, 'absent')} />);
    expect(absent).toContain('—');
    expect(absent).toContain('No public handle');
    for (const unknown of [record(null, 'unwired'), record(null)]) {
      const out = renderToString(<TraderName record={unknown} />);
      expect(out).toContain('Member');
      expect(out).not.toContain('No public handle');
    }
  });
});

describe('a completed order', () => {
  const done = fullTrade({ status: 'released', resolution: 'released', settledAt: '2026-10-18T10:05:00Z' });
  const recorded = fullTrade({ status: 'released', resolution: 'released', settledAt: null });
  it('tells the buyer what they received and paid, once the ledger has settled', () => {
    const out = renderToString(<OrderResult trade={done} seller={false} />);
    expect(out).toContain('You received');
    expect(out).toContain('10 USDT released from escrow, before any service fee');
    expect(out).toContain('You paid (external payment)');
    expect(out).toContain('10 USD');
  });
  it('tells the seller what left their escrow, with no fee row, since the fee comes out of the buyer’s share', () => {
    const out = renderToString(<OrderResult trade={done} seller />);
    expect(out).toContain('You sent');
    expect(out).toContain('10 USDT released from your escrow');
    expect(out).toContain('You received (external payment)');
    expect(out).not.toContain('Service fee');
    expect(out).not.toContain('released to the buyer');
  });
  it('does not invent a fee for the buyer, and never mentions a quote', () => {
    const out = renderToString(<OrderResult trade={done} seller={false} />);
    expect(out).toContain('Service fee');
    expect(out).toContain('Not on the order record this page reads. It is taken from the released amount.');
    expect(out).not.toMatch(/quote/i);
  });
  it('claims nothing was received until the ledger has settled', () => {
    for (const seller of [false, true]) {
      const out = renderToString(<OrderResult trade={recorded} seller={seller} />);
      expect(out).toContain('data-testid="order-result-unsettled"');
      expect(out).toContain('Release recorded. The ledger payout isn’t confirmed.');
      expect(out).not.toContain('You received');
      expect(out).not.toContain('You sent');
    }
  });
});

describe('an address segment placed in a query', () => {
  it('stays one value however it is written', () => {
    const room = findRoom('/p2p/orders/abc')!;
    const out = resolveAlias(room, '/p2p/orders/a%26next%3D%2Fevil');
    expect(out).toBeDefined();
    const query = new URLSearchParams(out!.split('?')[1]);
    expect([...query.keys()]).toEqual(['tradeId']);
  });
});
