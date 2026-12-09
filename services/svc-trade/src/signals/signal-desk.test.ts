import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SignalDesk, type SignalPorts } from './signal-desk.js';

/**
 * What an alert can do, and who may place through a webhook (OWNER 88). An alert never picks the market, the venue
 * account, the trader or the parent, and a paused, ended or expired webhook prepares nothing. On every alert the shared check in
 * spot/place-eligibility.ts runs on the creator's live tier, never the tier the stored grant carries. A fake database answers
 * by statement; every write is recorded so a test can see that a refusal prepared nothing. An alert's order is only ever
 * prepared through the user-venue door, for the person's wallet to sign; nothing here sends it.
 */
describe('a webhook prepares an order only for a person who may place a trade order', () => {
  const HOOK = '22222222-2222-4222-8222-222222222222';
  const TOKEN = 'the-webhook-token-0123456789';
  const NOW = new Date('2026-11-07T12:00:00Z');
  const OWNER = '0x00000000000000000000000000000000000000aa';
  const hex = (v: string) => createHash('sha256').update(v).digest('hex');

  function world(opts: {
    liveTier: 'none' | 'basic' | (() => Promise<'none' | 'basic'>);
    prepareOrder?: SignalPorts['prepareOrder'];
    admitAlert?: SignalPorts['admitAlert'];
    venueMarkets?: SignalPorts['venueMarkets'];
    hook?: Partial<{ state: 'active' | 'paused' | 'ended'; grant_expires_at: Date; region: string }>;
  }) {
    const writes: string[] = [];
    const orders: Array<{ userId: string; owner: string; intent: Record<string, unknown> }> = [];
    const admissions: string[] = [];
    const children: Array<{ businessId: string; webhookId: string }> = [];
    const tierAsked: string[] = [];
    let result: { status: number; body: Record<string, unknown> } | null = null;
    const hook = {
      id: HOOK,
      user_id: 'u-1',
      client_request_id: 'req-00000001',
      symbol: 'BTC-USDC',
      venue_owner: OWNER,
      region: 'DE',
      token_hash: hex(TOKEN),
      token_prefix: TOKEN.slice(0, 6),
      // The grant the create stored says basic; the alert must read the live tier instead.
      place_grant: { scopes: ['trade:read', 'trade:write'], sid: 's-1', tier: 'basic', mfa: false },
      grant_expires_at: new Date('2026-12-07T12:00:00Z'),
      state: 'active',
      created_at: NOW,
      updated_at: NOW,
      ...opts.hook,
    };
    const sql = Object.assign(
      async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?').replace(/\s+/g, ' ').trim();
        if (text.startsWith('SELECT * FROM trade.signal_webhooks WHERE id')) return [hook];
        if (text.startsWith('SELECT * FROM trade.signal_webhooks WHERE user_id')) return [];
        if (text.startsWith('SELECT status, body FROM trade.signal_alert_results')) return result ? [result] : [];
        writes.push(text.split(' (')[0]!);
        if (text.startsWith('INSERT INTO trade.signal_alert_results')) result = { status: values[2] as number, body: values[3] as never };
        if (text.startsWith('INSERT INTO trade.signal_webhooks')) return [{ ...hook, id: values[0] }];
        return [];
      },
      { json: (v: unknown) => v },
    ) as SignalPorts['sql'];
    const desk = new SignalDesk({
      sql,
      now: () => NOW,
      venueMarkets: opts.venueMarkets ?? (async () => ['BTC-USDC']),
      liveTier: async (userId) => {
        tierAsked.push(userId);
        return typeof opts.liveTier === 'function' ? opts.liveTier() : opts.liveTier;
      },
      admitStart: async (_p, businessId) => {
        admissions.push(businessId);
        return {};
      },
      admitAlert:
        opts.admitAlert ??
        (async (_p, businessId, _payload, webhookId) => {
          children.push({ businessId, webhookId });
          return {};
        }),
      prepareOrder:
        opts.prepareOrder ??
        (async (p, input) => {
          orders.push({ userId: p.userId, owner: input.owner, intent: input.intent as never });
          return { ok: true, actionKey: input.intent.clientOrderKey, venueClientOrderId: 'vc-1' };
        }),
      maxAlertAgeSeconds: 20,
      webhookDays: 30,
    });
    const alert = (alertId: string, extra: Record<string, unknown> = {}) =>
      desk.ingest(HOOK, { token: TOKEN, alertId, time: NOW.toISOString(), side: 'buy', amount: '0.01', price: '60000', ...extra });
    return { desk, alert, writes, orders, admissions, children, tierAsked };
  }

  it('refuses an amount too large for the ledger column by its field, not as a server error', async () => {
    const w = world({ liveTier: 'basic' });
    const out = await w.alert('a-huge', { amount: '9'.repeat(80) });
    expect(out).toMatchObject({ status: 400, body: { code: 'trade.signal_format_invalid', field: 'amount' } });
    expect(w.orders).toEqual([]);
    expect(w.writes).toEqual([]);
  });
});
