import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryChain, UnconfiguredChain } from '../../rails/chain-port.js';
import type { NetworkState } from '../../registries/policy.js';
import { CustodyDepositService } from './service.js';

/** Customer deposit addresses against a real Postgres, and through the signed routes. TEST figures only. */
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
    .withDatabase('intafaced_custody_deposits_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const ALICE = 'user-alice';

const network = (over: Partial<NetworkState> = {}): NetworkState =>
  ({
    networkId: 'ethereum',
    displayName: 'Ethereum',
    assetCodes: ['USDT'],
    confirmationsRequired: 12,
    enabled: true,
    feeEstimateSource: 'fixed',
    feeEstimateAmount: '1',
    ...over,
  }) as NetworkState;

describe('custody deposit addresses (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let networks: NetworkState[] = [];
  let chain: MemoryChain | UnconfiguredChain = new MemoryChain();

  async function setting(asset = 'USDT', net = 'ethereum', over: { minimum?: string; enabled?: boolean; haltNote?: string } = {}) {
    await db.sql`
      INSERT INTO pay.custody_deposit_settings (asset_id, network_id, label, minimum_deposit, estimated_arrival_minutes, enabled, halt_note, set_by)
      VALUES (${asset}, ${net}, 'Ethereum', ${over.minimum ?? '10'}, 5, ${over.enabled ?? true}, ${over.haltNote ?? null}, 'test-profile')`;
  }

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);
  beforeEach(async () => {
    networks = [network()];
    chain = new MemoryChain();
    await db.sql`TRUNCATE pay.custody_deposit_settings, pay.custody_deposit_addresses, pay.custody_deposit_setting_events`;
  }, 30_000);

  describe('address', () => {
    it('returns the row that won when a first call loses the insert race on the address index (#8526)', async () => {
      await setting();
      // Two first calls for one person both pass the read and insert at once. Postgres checks the (network, address) index
      // before the key ON CONFLICT names, so the loser gets a unique violation there. This replays that order for real: the
      // other call's row commits, then this call's insert meets a real violation of the address index.
      const racing = new Proxy(db.sql, {
        apply(target, thisArg, args: [TemplateStringsArray, ...unknown[]]) {
          const [strings, ...values] = args;
          if (!strings.join('?').includes('INSERT INTO pay.custody_deposit_addresses')) return Reflect.apply(target, thisArg, args);
          const derived = values[4] as string;
          return (async () => {
            await db.sql`
              INSERT INTO pay.custody_deposit_addresses (user_id, asset_id, network_id, address_index, address)
              VALUES (${ALICE}, 'USDT', 'ethereum', 0, ${derived})`;
            return db.sql`
              INSERT INTO pay.custody_deposit_addresses (user_id, asset_id, network_id, address_index, address)
              VALUES ('race-loser-probe', 'USDT', 'ethereum', 0, ${derived})`;
          })();
        },
      });
      const svc = new CustodyDepositService({ sql: racing, chain, registries: { listRoutableNetworks: async () => networks } });
      expect(await svc.address({ userId: ALICE, assetId: 'USDT', networkId: 'ethereum' })).toEqual({
        state: 'issued',
        address: { address: 'addr_usdt_deposit-user:user-alice', memo: null, qrPayload: null },
      });
      const rows = await db.sql<Array<{ user_id: string }>>`SELECT user_id FROM pay.custody_deposit_addresses`;
      expect(rows.map((r) => r.user_id)).toEqual([ALICE]);
    });
  });
});
