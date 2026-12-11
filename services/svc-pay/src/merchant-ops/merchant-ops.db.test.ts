import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Principal } from '@intafaced/auth';
import { mergeRouters, type Context } from '@intafaced/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { createFounderAuthority } from '../founder-authority.js';
import { MemoryDisputeCaseStore } from '../fraud/dispute-case.js';
import { createFounderAdminRouter } from '../namespaces/founder-admin.js';
import { createFounderOpsRouter, createMerchantOpsRouter, type MerchantOpsDeps } from './router.js';
import { ExportService } from './exports.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_merchant_ops_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const id = () => randomUUID();
const identity = { identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) };

const principalOf = (userId: string, over: Partial<Principal> = {}): Principal => ({
  userId,
  sub: userId,
  sid: id(),
  scopes: ['pay:read', 'pay:write', 'pay:payout'],
  mfa: true,
  tier: 'full',
  expiresAt: new Date(Date.now() + 600_000),
  ...over,
});
const ctxOf = (principal: Principal | null, service: string | null = null): Context => ({
  principal,
  service,
  region: 'DE',
  requestId: id(),
  forwardedPrincipal: principal ? { raw: 'test-principal', signature: 'test-signature', region: 'DE' } : undefined,
});

type Fn = (input?: unknown) => Promise<unknown>;
const at = (caller: unknown, path: string): Fn => path.split('.').reduce((n, k) => (n as Record<string, unknown>)[k], caller) as Fn;

async function refusal(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    const err = e as { code: string; message: string; cause?: { code?: string } };
    return { code: err.code, message: err.message, cause: err.cause?.code };
  }
  throw new Error('expected a refusal');
}

const entitlementFor = (userId: string, status = 'enabled') =>
  new Response(JSON.stringify({ result: { data: { status, userId, version: '1', changedAt: '2026-10-10T00:00:00Z' } } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('W15 merchant operations (Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: Sql;

  const disputes = new MemoryDisputeCaseStore();
  const userA = id();
  const userB = id();
  const founderUser = id();
  let merchantA = '';
  let merchantB = '';
  const paymentsA: string[] = [];
  const paymentsB: string[] = [];
  const settlementsA: string[] = [];
  const settlementsB: string[] = [];

  const founderFetcher = vi.fn<typeof fetch>(async () => entitlementFor(founderUser));
  const founderAuthority = createFounderAuthority({ ...identity, fetcher: founderFetcher });
  const noKick = () => undefined;
  const compose = (deps: MerchantOpsDeps) =>
    mergeRouters(createMerchantOpsRouter(deps), createFounderAdminRouter(deps.founderAuthority, { ops: createFounderOpsRouter(deps) }));
  const build = (over: { rowCeiling?: number } = {}) =>
    compose({ sql, founderAuthority, disputes, exportKick: noKick, exports: { ...over } });
  const as = (userId: string, over: Partial<Principal> = {}, router = build()) => router.createCaller(ctxOf(principalOf(userId, over)));

  async function seedPayment(merchantId: string, customerRef: string | null, amount: string, status = 'captured') {
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
      VALUES (${merchantId}, ${amount}, 'USDT', 'crypto', 'crypto-native', ${'ref-' + id()}, ${status}::pay.payment_status) RETURNING id`;
    const paymentId = rows[0]!.id;
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentId}, 'created', ${sql.json({ amount, customerRef } as never)})`;
    if (status === 'captured') {
      await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentId}, 'captured', ${sql.json({ amount } as never)})`;
    }
    return paymentId;
  }

  async function seedSettlement(merchantId: string, window: string, gross: string, fees: string, net: string, paidOut = false) {
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.settlements (merchant_id, "window", asset_id, gross, fees, net, status, payout_method, payout_ref)
      VALUES (${merchantId}, ${window}, 'USDT', ${gross}, ${fees}, ${net}, ${paidOut ? 'paid_out' : 'posted'}::pay.settlement_status,
              ${paidOut ? 'crypto-native' : null}, ${paidOut ? '0xtx-' + window : null})
      RETURNING id`;
    return rows[0]!.id;
  }

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;

    merchantA = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${userA}) RETURNING id`)[0]!.id;
    merchantB = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${userB}) RETURNING id`)[0]!.id;

    paymentsA.push(await seedPayment(merchantA, 'cust-a1', '10'));
    paymentsA.push(await seedPayment(merchantA, 'cust-a1', '5.5'));
    paymentsA.push(await seedPayment(merchantA, 'shared', '2'));
    paymentsA.push(await seedPayment(merchantA, '=HYPERLINK("x")', '1'));
    paymentsB.push(await seedPayment(merchantB, 'cust-b1', '100'));
    paymentsB.push(await seedPayment(merchantB, 'shared', '987654.321'));
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentsA[0]!}, 'refunded', ${sql.json({ amount: '1.25' } as never)})`;

    settlementsA.push(await seedSettlement(merchantA, '2026-10-01', '100', '2', '98', true));
    settlementsA.push(await seedSettlement(merchantA, '2026-10-02', '50', '1', '49'));
    settlementsB.push(await seedSettlement(merchantB, '2026-10-01', '7777.5', '77.5', '7700', true));

    await sql`
      INSERT INTO pay.merchant_kyb_events (merchant_id, from_status, to_status, kyb_ref, reason, actor_id, actor_scope)
      VALUES (${merchantA}, 'none', 'pending', 'dossier-a', 'submitted by us', ${userA}, 'pay:write'),
             (${merchantA}, 'pending', 'approved', 'dossier-a', 'INTERNAL: sanctions near-miss reviewed by Dana', ${founderUser}, 'admin:compliance'),
             (${merchantB}, 'none', 'pending', 'dossier-b', 'b submitted', ${userB}, 'pay:write')`;

    disputes.open({
      disputeId: 'dp-a1',
      paymentId: paymentsA[0]!,
      merchantId: merchantA,
      amount: '10',
      assetId: 'USDT',
      reasonCode: '4853',
    });
    disputes.open({
      disputeId: 'dp-a2',
      paymentId: paymentsA[1]!,
      merchantId: merchantA,
      amount: '5.5',
      assetId: 'USDT',
      reasonCode: '4837',
    });
    disputes.open({
      disputeId: 'dp-b1',
      paymentId: paymentsB[0]!,
      merchantId: merchantB,
      amount: '100',
      assetId: 'USDT',
      reasonCode: '4853',
    });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);




  describe("M6: exports contain only the caller's rows", () => {
    const runner = () => new ExportService(sql, {});

    async function exportCsv(userId: string, kind: 'payments' | 'settlements' | 'payouts', filters = {}) {
      const caller = as(userId);
      const job = (await caller.merchantOps.exports.create({ requestId: id(), kind, filters })) as { jobId: string; status: string };
      expect(job.status).toBe('queued');
      expect(await runner().process(job.jobId)).toBe(true);
      const got = (await caller.merchantOps.exports.get({ jobId: job.jobId })) as { status: string; rowCount: number };
      expect(got.status).toBe('ready');
      const file = (await caller.merchantOps.exports.download({ jobId: job.jobId })) as {
        content: string;
        rowCount: number;
        contentType: string;
      };
      return { job, file, got };
    }



    it('excludes ledger-only settlements from payout CSVs', async () => {
      const unpaid = settlementsA[1]!;
      await sql`UPDATE pay.settlements SET payout_method = 'ledger' WHERE id = ${unpaid}`;
      try {
        const { file } = await exportCsv(userA, 'payouts');
        expect(file.content).toContain(settlementsA[0]!);
        expect(file.content).not.toContain(unpaid);
        expect(file.rowCount).toBe(1);
      } finally {
        await sql`UPDATE pay.settlements SET payout_method = NULL WHERE id = ${unpaid}`;
      }
    });







  });





  describe('operator notes (founder only, never visible to merchants)', () => {
    const noteInput = () => ({ merchantId: merchantA, body: 'SECRET-OPERATOR-OPINION', tags: ['watch'], flagged: true });
    const NOTE_PATHS: Array<[string, () => unknown]> = [
      ['founderAdmin.ops.notes.add', noteInput],
      ['founderAdmin.ops.notes.list', () => ({ merchantId: merchantA, limit: 10 })],
      ['founderAdmin.ops.notes.retract', () => ({ noteId: id(), reason: 'because' })],
    ];

    async function refusedEverywhere(principal: Principal | null, fetcher: typeof fetch, codes: string[], service: string | null = null) {
      const router = compose({ sql, founderAuthority: createFounderAuthority({ ...identity, fetcher }), disputes, exportKick: noKick });
      const caller = router.createCaller(ctxOf(principal, service));
      for (const [path, input] of NOTE_PATHS) {
        const r = await refusal(() => at(caller, path)(input()));
        expect(codes, `${path} -> ${r.code}`).toContain(r.code);
      }
    }






    it('no merchant-facing answer ever contains an operator note (behaviour), and no merchantOps procedure is a notes door', async () => {
      const f = as(founderUser, {}, build());
      await f.founderAdmin.ops.notes.add({
        merchantId: merchantA,
        body: 'SECRET-OPERATOR-OPINION-2',
        tags: ['internal-tag'],
        flagged: true,
      });
      const a = as(userA);
      const answers = [
        await a.merchantOps.team.list({ limit: 50 }),
        await a.merchantOps.team.history({ limit: 50 }),
        await a.merchantOps.kyb.current({}),
        await a.merchantOps.kyb.history({ limit: 50 }),
        await a.merchantOps.disputes.list({ limit: 50 }),
        await a.merchantOps.customers.list({ limit: 50 }),
        await a.merchantOps.notifications.list({ limit: 50 }),
        await a.merchantOps.exports.list({ limit: 50 }),
      ];
      const text = JSON.stringify(answers);
      expect(text).not.toContain('SECRET-OPERATOR');
      expect(text).not.toContain('internal-tag');
      const merchantRouter = createMerchantOpsRouter({ sql, founderAuthority, disputes, exportKick: noKick, exports: {} });
      const merchantPaths = Object.keys(merchantRouter._def.procedures);
      expect(merchantPaths.length).toBeGreaterThan(0);
      expect(merchantPaths.filter((path) => /notes/i.test(path))).toEqual([]);
    });

    it('no merchant-facing procedure, in any merchant-ops module, sends a query that names the notes table', async () => {
      const queries: Array<{ path: string; text: string }> = [];
      let current = '';
      const watch = <T extends object>(target: T): T =>
        new Proxy(target, {
          apply(fn, self, args: unknown[]) {
            const [first] = args;
            if (Array.isArray(first) && 'raw' in first) queries.push({ path: current, text: first.join('?') });
            return Reflect.apply(fn as (...a: unknown[]) => unknown, self, args);
          },
          get(obj, prop) {
            const value: unknown = Reflect.get(obj, prop);
            if (typeof value !== 'function') return value;
            if (prop === 'unsafe') {
              return (text: string, ...rest: unknown[]) => {
                queries.push({ path: current, text });
                return Reflect.apply(value, obj, [text, ...rest]);
              };
            }
            if (prop === 'begin' || prop === 'savepoint') {
              return (...args: unknown[]) =>
                Reflect.apply(
                  value,
                  obj,
                  args.map((arg) => (typeof arg === 'function' ? (tx: object) => (arg as (t: object) => unknown)(watch(tx)) : arg)),
                );
            }
            return value.bind(obj);
          },
        });
      const watched = watch(sql);
      const founderSide = compose({ sql: watched, founderAuthority, disputes, exportKick: noKick, exports: {} });
      current = 'founderAdmin.ops.notes.add';
      await founderSide.createCaller(ctxOf(principalOf(founderUser))).founderAdmin.ops.notes.add({
        merchantId: merchantA,
        body: 'TEST note for the watcher',
        tags: [],
        flagged: false,
      });
      expect(queries.some((q) => q.text.includes('operator_merchant_notes'))).toBe(true);
      queries.length = 0;

      const merchantRouter = createMerchantOpsRouter({ sql: watched, founderAuthority, disputes, exportKick: noKick, exports: {} });
      const caller: unknown = merchantRouter.createCaller(ctxOf(principalOf(userA)));
      const input = { limit: 50, merchantId: merchantA, requestId: id(), kind: 'succeeded', id: id(), email: 'test@example.invalid' };
      const sample = (schema: unknown): unknown => {
        const def = (schema as { _zod?: { def?: Record<string, unknown> } })?._zod?.def;
        if (!def) return undefined;
        switch (def.type) {
          case 'object':
            return Object.fromEntries(Object.entries(def.shape as Record<string, unknown>).map(([k, v]) => [k, sample(v)]));
          case 'string': {
            const format = String(def.format ?? '');
            if (/uid/.test(format)) return format === 'guid' || format === 'uuid' ? merchantA : id();
            if (format === 'email') return 'test@example.invalid';
            if (format === 'url') return 'https://example.invalid/TEST';
            return 'TEST';
          }
          case 'number':
          case 'int':
            return 50;
          case 'boolean':
            return false;
          case 'enum':
            return Object.values(def.entries as Record<string, unknown>)[0];
          case 'literal':
            return (def.values as unknown[])[0];
          case 'array':
            return [];
          case 'optional':
          case 'nullable':
          case 'default':
          case 'prefault':
          case 'readonly':
            return sample(def.innerType);
          case 'union':
            return sample((def.options as unknown[])[0]);
          case 'pipe':
            return sample(def.in);
          default:
            return undefined;
        }
      };
      const inputOf = (path: string): unknown => {
        const proc = Reflect.get(merchantRouter._def.procedures, path) as { _def?: { inputs?: unknown[] } } | undefined;
        return sample(proc?._def?.inputs?.[0]);
      };
      const reached = new Set<string>();
      for (const path of Object.keys(merchantRouter._def.procedures)) {
        const call = path
          .split('.')
          .reduce<unknown>((at, key) => (at === null || at === undefined ? at : Reflect.get(Object(at), key)), caller);
        expect(typeof call, path).toBe('function');
        current = path;
        for (const tried of [inputOf(path), input, { limit: 50 }, {}, undefined]) {
          const before = queries.length;
          await Promise.resolve()
            .then(() => (call as (i: unknown) => Promise<unknown>)(tried))
            .catch(() => undefined);
          if (queries.length > before) {
            reached.add(path);
            break;
          }
        }
      }
      expect(reached.size).toBeGreaterThanOrEqual(64);
      for (const path of ['merchantOps.team.list', 'merchantOps.kyb.history', 'merchantOps.disputes.list', 'merchantOps.customers.list']) {
        expect(reached.has(path), path).toBe(true);
      }
      expect(queries.filter((q) => q.text.includes('operator_merchant_notes'))).toEqual([]);
    });
  });

});
