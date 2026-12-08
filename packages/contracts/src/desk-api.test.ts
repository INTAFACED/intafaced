import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sourceOf, type DeskRoute } from './desk-api-kit.js';
import { DESK_ROUTES, DESK_ROUTES_OUTSIDE_75, DESK_WRITE_IDS } from './desk-api-routes.generated.js';
import { DESK_STREAMS, accountEventSchema, marketDataFrameSchema } from './desk-api-streams.generated.js';
import { DESK_API_VECTORS } from './desk-api-vectors.generated.js';
import { DESK_WRITES } from './desk-api-writes.js';

interface Leaf {
  readonly path: string;
  readonly source: string;
}

/** Every field of a schema, each with the source its schema carries (or `missing`). */
function leaves(schema: z.core.$ZodType, path = ''): Leaf[] {
  if (!(schema instanceof z.ZodType)) return [{ path, source: 'missing' }];
  const src = sourceOf(schema);
  if (src) return [{ path, source: src }];
  if (schema instanceof z.ZodObject) return Object.entries(schema.shape).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  if (schema instanceof z.ZodArray) return leaves(schema.element, `${path}[]`);
  if (schema instanceof z.ZodRecord) return leaves(schema.valueType, `${path}{}`);
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return leaves(schema.unwrap(), path);
  return [{ path, source: 'missing' }];
}
const fieldsOf = (routes: readonly DeskRoute[]) =>
  routes.flatMap((r) => (r.response ? leaves(r.response).map((l) => ({ route: r.id, ...l })) : []));

describe('the desk contract', () => {
  it('holds only fields with a source, in our names: 187 of the 75 routes, 4 outside', () => {
    const listed = fieldsOf(DESK_ROUTES);
    const outside = fieldsOf(DESK_ROUTES_OUTSIDE_75);
    expect([...listed, ...outside].filter((l) => l.source === 'missing')).toEqual([]);
    expect({ listed: listed.length, outside: outside.length }).toEqual({ listed: 187, outside: 4 });
    for (const l of [...listed, ...outside])
      for (const seg of l.path.replace(/\[\]/g, '').split('.')) expect(seg, `${l.route} ${l.path}`).toMatch(/^[a-z][A-Za-z0-9]*$/);
  });

  it('parses each route vector, and refuses a field the contract does not hold', () => {
    let parsed = 0;
    for (const r of [...DESK_ROUTES, ...DESK_ROUTES_OUTSIDE_75] as readonly DeskRoute[]) {
      const vector = DESK_API_VECTORS[r.id];
      if (!r.response) {
        expect(vector, r.id).toBeUndefined();
        continue;
      }
      expect(r.response.safeParse(vector).success, r.id).toBe(true);
      parsed++;
    }
    expect(parsed).toBe(Object.keys(DESK_API_VECTORS).length);
    const quotes = DESK_API_VECTORS['markets.quotes'] as { quotes: Record<string, unknown>[] };
    const row = quotes.quotes[0]!;
    const route = DESK_ROUTES.find((r) => r.id === 'markets.quotes')!;
    expect(route.response.safeParse({ quotes: [row] }).success).toBe(true);
    expect(route.response.safeParse({ quotes: [{ ...row, askSize: '20' }] }).success).toBe(false);
    const cash = DESK_ROUTES.find((r) => r.id === 'accounts.cashBuyingPower')!;
    const money = DESK_API_VECTORS['accounts.cashBuyingPower'] as Record<string, unknown>;
    expect(cash.response.safeParse(money).success).toBe(true);
    expect(cash.response.safeParse({ ...money, withdrawable: null }).success).toBe(false);
  });

  it('designs all five writes, each with its back end or the reason it has none', () => {
    expect(DESK_WRITES.map((w) => w.id).sort()).toEqual([...DESK_WRITE_IDS].sort());
    for (const w of DESK_WRITES) {
      expect(w.idempotency.length, w.id).toBeGreaterThan(0);
      expect(w.backend.does.length, w.id).toBeGreaterThan(0);
      const read: DeskRoute | undefined = DESK_ROUTES.find((r) => r.method === w.method && r.path === w.path);
      if (read) expect(read.write, w.id).toBe(true);
    }
    const settings = DESK_WRITES.find((w) => w.id === 'desk.updateSettings')!;
    expect(settings.request.safeParse({ privacy: true }).success).toBe(true);
    const widget = DESK_WRITES.find((w) => w.id === 'desk.updateWidgetSettings')!;
    expect(widget.request.safeParse(DESK_API_VECTORS['desk.updateWidgetSettings']).success).toBe(true);
    const logs = DESK_WRITES.find((w) => w.id === 'telemetry.logEvents')!;
    expect(logs.request.safeParse({ batchId: '00000000-0000-4000-8000-000000000001', events: [] }).success).toBe(true);
  });

  it('types both WebSocket surfaces, every field sourced', () => {
    expect(DESK_STREAMS.map((s) => s.id)).toEqual(['marketData', 'accountEvents']);
    const fields = DESK_STREAMS.flatMap((s) => s.frame.options.flatMap((o: z.ZodType) => leaves(o).filter((l) => l.path !== 'kind')));
    expect(fields.filter((l) => l.source === 'missing')).toEqual([]);
    expect(fields).toHaveLength(36);
    expect(DESK_STREAMS.flatMap((s) => s.notOffered.map((f) => f.frame))).toEqual(['indicatorAlert']);
    expect(
      marketDataFrameSchema.safeParse({
        kind: 'trade',
        symbol: 'BTC',
        tradeId: '1',
        time: 1,
        price: '100.5',
        size: '0.1',
        side: 'buy',
      }).success,
    ).toBe(true);
    expect(
      accountEventSchema.safeParse({
        kind: 'priceAlert',
        alertId: 'a1',
        symbol: 'BTC',
        price: '100',
        triggeredAt: '2026-12-01T00:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});
