import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sourceOf, type DeskRoute } from './desk-api-kit.js';
import { DESK_EXCLUDED, DESK_INVENTORY, DESK_ROUTES, DESK_ROUTES_OUTSIDE_75, DESK_WRITE_IDS } from './desk-api-routes.generated.js';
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
  it('has the 75 routes the design calls, each once', () => {
    expect(DESK_ROUTES).toHaveLength(75);
    expect(new Set(DESK_ROUTES.map((r) => r.id)).size).toBe(75);
    expect(new Set(DESK_ROUTES.map((r) => `${r.method} ${r.path}`)).size).toBe(75);
    for (const r of DESK_ROUTES) expect(r.params).toEqual([...r.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]));
  });

  it('accounts for every recorded route once: 75 listed + 11 outside + 3 telemetry writes + 3 excluded = 92', () => {
    expect(DESK_INVENTORY).toEqual({ listed: 75, outside: 11, telemetry: 3, excluded: 3, recorded: 92 });
    expect(DESK_ROUTES_OUTSIDE_75).toHaveLength(DESK_INVENTORY.outside);
    expect(DESK_WRITES.filter((w) => w.id.startsWith('telemetry.'))).toHaveLength(DESK_INVENTORY.telemetry);
    expect(DESK_EXCLUDED).toHaveLength(DESK_INVENTORY.excluded);
    const all: readonly DeskRoute[] = [...DESK_ROUTES, ...DESK_ROUTES_OUTSIDE_75];
    expect(new Set(all.map((r) => r.id)).size).toBe(86);
    expect(new Set(all.map((r) => `${r.method} ${r.path}`)).size).toBe(86);
  });

  it('labels every route once: our call named, paper only, or no source with its reason', () => {
    const all: readonly DeskRoute[] = [...DESK_ROUTES, ...DESK_ROUTES_OUTSIDE_75];
    const count = (list: readonly DeskRoute[], label: string) => list.filter((r) => r.mapping.label === label).length;
    expect({ ours: count(DESK_ROUTES, 'ours'), paper: count(DESK_ROUTES, 'paper'), none: count(DESK_ROUTES, 'none') }).toEqual({
      ours: 35,
      paper: 0,
      none: 40,
    });
    expect({ ours: count(DESK_ROUTES_OUTSIDE_75, 'ours'), none: count(DESK_ROUTES_OUTSIDE_75, 'none') }).toEqual({ ours: 3, none: 8 });
    for (const r of all) {
      if (r.mapping.label === 'none') {
        expect(r.source.kind, r.id).toBe('none');
        expect(r.errors, r.id).toContain('notOffered');
        expect({ response: r.response, query: r.query }, r.id).toEqual({ response: null, query: [] });
      } else {
        expect(r.source.kind, r.id).not.toBe('none');
        expect(r.mapping.call, r.id).toMatch(/^(GET \/api\/v1\/|tRPC svc-)/);
      }
    }
  });

  it('holds only fields with a source, in our names: 187 of the 75 routes, 4 outside', () => {
    const listed = fieldsOf(DESK_ROUTES);
    const outside = fieldsOf(DESK_ROUTES_OUTSIDE_75);
    expect([...listed, ...outside].filter((l) => l.source === 'missing')).toEqual([]);
    expect({ listed: listed.length, outside: outside.length }).toEqual({ listed: 187, outside: 4 });
    for (const l of [...listed, ...outside])
      for (const seg of l.path.replace(/\[\]/g, '').split('.')) expect(seg, `${l.route} ${l.path}`).toMatch(/^[a-z][A-Za-z0-9]*$/);
  });

  it('answers a served route with its fields and lists the rest as not offered, with no fields', () => {
    for (const r of [...DESK_ROUTES, ...DESK_ROUTES_OUTSIDE_75] as readonly DeskRoute[]) {
      if (r.source.kind === 'none') expect(r.response, r.id).toBeNull();
      else if (r.response) expect(leaves(r.response).length, r.id).toBeGreaterThan(0);
    }
    const notOffered = (list: readonly DeskRoute[]) => list.filter((r) => r.source.kind === 'none').length;
    expect({ listed: notOffered(DESK_ROUTES), outside: notOffered(DESK_ROUTES_OUTSIDE_75) }).toEqual({ listed: 40, outside: 8 });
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
