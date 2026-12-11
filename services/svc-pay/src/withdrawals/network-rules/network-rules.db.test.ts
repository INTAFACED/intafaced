import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { SESSION_SCOPES, type Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader, type ActionApprovalConsumeInput } from '@intafaced/contracts';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { stubApprovalConsumer, unwiredApprovalConsumer, type ActionApprovalConsumer } from '../../action-approval-consume.js';
import { createPayNamespaces } from '../../namespaces/index.js';
import { createPayRouter } from '../../router.js';
import type { PayService } from '../../payment-service.js';
import { CardSandboxAdapter } from '../../rails/card-sandbox.js';
import { RailRegistry } from '../../rails/registry.js';
import type { UserMoneyService } from '../../user-money-service.js';
import { refuseWithdrawalTag } from './service.js';

/**
 * The owner's withdrawal rules per asset and network (W-withdraw-02, J-wallet-05 #1) against a real Postgres: every forward
 * migration, the founders' door through the real namespace router, and the customer's read through the real pay router.
 * `TEST_DATABASE_URL`, or a Testcontainer when it is unset.
 */
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_withdrawal_rules_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const FOUNDER = 'founder-a';
const SECOND = 'founder-b';
const SECRET = 'a-pay-network-rules-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';

type Err = { code: string; message?: string };
async function refused(p: Promise<unknown>): Promise<Err> {
  try {
    await p;
  } catch (e) {
    return e as Err;
  }
  throw new Error('expected the call to be refused');
}

describe('withdrawal network rules (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let approver: string | null = SECOND;
  let consumed: ActionApprovalConsumeInput[] = [];
  const approvals: ActionApprovalConsumer = {
    async consume(input) {
      consumed.push(input);
      if (approver === null) return unwiredApprovalConsumer().consume(input);
      return stubApprovalConsumer(approver).consume(input);
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let api: any;
  const nr = () => api.founderAdmin.withdrawalNetworkRules;
  const approval = { approvalId: 'appr-1', operationId: 'op-1' };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let customer: any;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    const ns = createPayNamespaces({ founderAuthority: async () => FOUNDER, withdrawalNetworkRules: { sql: db.sql, approvals } });
    const userId = randomUUID();
    const principal: Principal = {
      userId,
      sub: userId,
      sid: randomUUID(),
      scopes: [...SESSION_SCOPES],
      mfa: true,
      tier: 'full',
      expiresAt: new Date(Date.now() + 3_600_000),
    };
    api = ns.createCaller({ principal, service: null, region: 'DE', requestId: 'r' });

    const raw = encodePrincipal({
      sub: USER,
      userId: USER,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['trade:read'],
      tier: 'full',
      mfa: false,
      expiresAt: new Date(Date.now() + 3_600_000),
    } as Principal);
    const ctx = createEdgeContext({ secret: SECRET, serviceName: 'svc-pay' })({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-rules',
    });
    const rails = new RailRegistry([
      new CardSandboxAdapter({ secret: 'pay-rules-test-rail-secret-at-least-32-chars', toleranceSeconds: 300 }),
    ]);
    customer = createPayRouter(
      {} as PayService,
      rails,
      {} as UserMoneyService,
      null,
      undefined,
      undefined,
      null,
      undefined,
      db.sql,
    ).createCaller(ctx);
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  beforeEach(async () => {
    approver = SECOND;
    consumed = [];
    await db.sql.unsafe(`ALTER TABLE pay.withdrawal_network_rule_events DISABLE TRIGGER USER`);
    await db.sql.unsafe(`TRUNCATE pay.withdrawal_network_rule_events, pay.withdrawal_network_rules RESTART IDENTITY CASCADE`);
    await db.sql.unsafe(`ALTER TABLE pay.withdrawal_network_rule_events ENABLE TRIGGER USER`);
  });

  const input = (o: Record<string, unknown> = {}) => ({
    assetId: 'USDT',
    networkId: 'ethereum',
    minimum: '10',
    maximum: '1000',
    step: '0.01',
    tag: 'none',
    expectedVersion: null,
    reason: 'TEST withdrawal rules',
    ...o,
  });
  const read = () => customer.withdrawal.networkRules({ assetId: 'USDT', networkId: 'ethereum' });






  it('refuses a tag by name on every network, and never as a dropped field (J-wallet-05 #1)', async () => {
    const tagOn = (networkId: string | undefined) => refused(refuseWithdrawalTag(db.sql, 'USDT', networkId));
    // No rules published: the rules' own refusal, never a guess that the network takes no tag.
    expect((await tagOn('ethereum')).code).toBe('withdrawal_network_rules.unset');
    await nr().save({ ...input(), ...approval });
    const none = await tagOn('ethereum');
    expect(none.code).toBe('pay.withdrawal_tag_not_taken');
    expect(none.message).toContain('ethereum takes no tag or memo');
    // A send inside the platform names no network and takes no tag.
    expect((await tagOn(undefined)).code).toBe('pay.withdrawal_tag_not_taken');
    await nr().save({ ...input({ networkId: 'stellar', tag: 'required' }), ...approval });
    // A network that takes a tag still refuses one: no withdrawal keeps a tag yet, so it is never sent without it.
    expect((await tagOn('stellar')).code).toBe('pay.withdrawal_tag_unsupported');
    // No database: refused as unwired, never let through.
    expect((await refused(refuseWithdrawalTag(null, 'USDT', 'ethereum'))).code).toBe('withdrawal_network_rules.unwired');
  });

});

