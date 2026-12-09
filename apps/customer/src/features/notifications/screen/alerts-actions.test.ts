import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { submitCancel, submitCreate } from './alerts-actions';
import { listAlerts, type AlertIntent } from './notify-api';

const USER = 'user-1';
const ID = '11111111-1111-4111-8111-111111111111';
const intent: AlertIntent = { marketId: 'market-btc', direction: 'above', targetPrice: '65000.50' };
// The fields svc-notify sends on every alert (`priceAlertOutput`), at what a plain one-shot alert holds; a test's own
// fields override them. A create without a condition is stored as the level its direction names (svc-notify's
// `conditionOf`), so `row` sets `condition` from the direction.
const SENT = {
  name: null,
  message: null,
  expiresAt: null,
  updatedAt: '2026-10-17T08:00:00.000Z',
  extras: [],
  frequency: 'once',
  source: 'mark',
  fireCount: 0,
  stopReason: null,
  lastFiredAt: null,
  channels: null,
  webhookUrl: null,
} as const;
const row = (patch: Record<string, unknown> = {}) => ({
  ...SENT,
  id: ID,
  userId: USER,
  marketId: 'market-btc',
  kind: 'price',
  direction: 'above',
  targetPrice: '65000.50',
  status: 'active',
  firedAt: null,
  createdAt: '2026-10-17T08:00:00.000Z',
  condition: patch.direction === 'below' ? 'less_than' : 'greater_than',
  ...patch,
});
const dark = { markSource: 'dark', canFire: false, code: 'alert.price_unavailable' };
const trpc = (data: unknown, status = 200) => new Response(JSON.stringify({ result: { data } }), { status });
const client = (fetch: typeof globalThis.fetch) => createApiClient({ fetch, token: () => 'tok' });

describe('save an alert', () => {
  it('sends exactly what was reviewed, price as a string, once', async () => {
    const fetch = vi.fn(async () => trpc({ alert: row(), evaluation: dark }));
    const outcome = await submitCreate(client(fetch), intent, USER);
    expect(outcome).toEqual({ kind: 'saved', alert: row(), evaluation: dark });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/notify/trpc/notify.createAlert');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ kind: 'price', marketId: 'market-btc', direction: 'above', targetPrice: '65000.50' });
  });

  it('sends the condition, name, message and expiry only when they were reviewed', async () => {
    const full: AlertIntent = {
      marketId: 'market-btc',
      direction: 'above',
      condition: 'crossing_up',
      targetPrice: '65000.50',
      name: 'Breakout',
      message: '{market} crossed {price}',
      expiresAt: '2026-11-01T09:30:00.000Z',
    };
    const fetch = vi.fn(async () =>
      trpc({
        alert: row({
          condition: 'crossing_up',
          name: 'Breakout',
          message: '{market} crossed {price}',
          expiresAt: '2026-11-01T09:30:00.000Z',
        }),
        evaluation: dark,
      }),
    );
    const outcome = await submitCreate(client(fetch), full, USER);
    expect(outcome.kind).toBe('saved');
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      kind: 'price',
      marketId: 'market-btc',
      direction: 'above',
      condition: 'crossing_up',
      targetPrice: '65000.50',
      name: 'Breakout',
      message: '{market} crossed {price}',
      expiresAt: '2026-11-01T09:30:00.000Z',
    });
  });

  it('accepts the same price spelled differently by the service', async () => {
    const outcome = await submitCreate(
      client(async () => trpc({ alert: row({ targetPrice: '65000.5' }), evaluation: dark })),
      intent,
      USER,
    );
    expect(outcome.kind).toBe('saved');
  });
});

describe('cancel an alert', () => {
  it('cancels and says so', async () => {
    const cancelled = row({ status: 'cancelled' });
    const fetch = vi.fn(async () => trpc({ cancelled: true, alert: cancelled }));
    const outcome = await submitCancel(client(fetch), ID, USER);
    expect(outcome).toEqual({ kind: 'done', words: 'cancelled', alert: cancelled });
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ id: ID });
  });

  it('does not call an already-fired alert cancelled', async () => {
    const fired = row({ status: 'fired', firedAt: '2026-10-17T09:00:00.000Z' });
    expect(
      await submitCancel(
        client(async () => trpc({ cancelled: false, alert: fired })),
        ID,
        USER,
      ),
    ).toEqual({
      kind: 'done',
      words: 'alreadyFired',
      alert: fired,
    });
  });
});

describe('read the alerts', () => {
  it('always sends a page size and reads the decimal price as text', async () => {
    const fetch = vi.fn(async () => trpc({ items: [row({ targetPrice: '0.000000000000000001' })], evaluation: dark }));
    const result = await listAlerts(client(fetch));
    expect(result.ok && result.data.items[0]?.targetPrice).toBe('0.000000000000000001');
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(decodeURIComponent(url)).toBe('/api/notify/trpc/notify.alerts?input={"limit":100}');
  });

  it('sends added conditions only when there are some', async () => {
    const extras = [{ condition: 'less_than' as const, targetPrice: '70000' }];
    const fetch = vi.fn(async () => trpc({ alert: row({ extras }), evaluation: dark }));
    const outcome = await submitCreate(client(fetch), { ...intent, extras }, USER);
    expect(outcome.kind).toBe('saved');
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ extras });
    const none = vi.fn(async () => trpc({ alert: row(), evaluation: dark }));
    await submitCreate(client(none), { ...intent, extras: [] }, USER);
    expect(JSON.parse(String((none.mock.calls[0] as unknown as [string, RequestInit])[1].body))).not.toHaveProperty('extras');
  });
});
