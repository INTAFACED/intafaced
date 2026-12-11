import fc from 'fast-check';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { BRIDGE_TOO_MANY_WAITING } from '@intafaced/contracts/protocol-bridge';
import { TEST_BRIDGE_ROUTES } from './routes.js';
import {
  MAX_WAITING_PER_WALLET,
  bridgeIntentId,
  startTransfer,
  type BridgeTransferRecord,
  type BridgeTransfersDeps,
  type BridgeTransferStore,
} from './transfers.js';

/*
 * The waiting cap under concurrent starts, as a property (the defect class order-lifecycle-race): a wallet's tabs start
 * bridge transfers at the same moment, each store read and write landing in an order fast-check's scheduler picks. The
 * store is a model of the contract the Postgres store keeps (one row per wallet and key; a new row counted against the
 * cap and inserted as one step), so every interleaving the database can produce is one the scheduler can try. Whatever
 * the order:
 *   - the wallet never holds more than MAX_WAITING_PER_WALLET transfers waiting for their burn;
 *   - every new key is stored while there is room, so the wallet fills exactly to the cap and no further;
 *   - a start is answered its row exactly when its key is stored, and is otherwise refused as too many waiting;
 *   - one key is one row, however many tabs sent it.
 */

const WALLET = getAddress('0x00000000000000000000000000000000000a11ce');
const TOKEN = getAddress('0x000000000000000000000000000000000000b41d');
const START = { wallet: WALLET, fromChainId: 84532, toChainId: 31337, asset: 'TUSDC', amount: '1.5' };

/** The store, each read and write taking effect only when the scheduler lets it. */
function scheduledStore(s: fc.Scheduler, prefilled: number): BridgeTransferStore & { rows: BridgeTransferRecord[] } {
  const rows: BridgeTransferRecord[] = [];
  let n = 0;
  const add = (row: Omit<BridgeTransferRecord, 'id' | 'state' | 'burnTx' | 'attestation' | 'createdAt'>) => {
    const stored: BridgeTransferRecord = {
      ...row,
      id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
      state: 'awaiting_burn',
      burnTx: null,
      attestation: null,
      createdAt: new Date(Date.UTC(2026, 10, 21, 12, n)),
    };
    rows.push(stored);
    return { ...stored };
  };
  for (let i = 0; i < prefilled; i++)
    add({
      ...START,
      wallet: WALLET,
      key: `held-${i}`,
      intentId: bridgeIntentId(WALLET, `held-${i}`),
      token: 'TUSDC',
      amountUnits: 1_500_000n,
    });
  const waiting = () => rows.filter((r) => r.wallet === WALLET && r.state === 'awaiting_burn').length;
  const later = <T>(label: string, effect: () => T): Promise<T> => s.schedule(Promise.resolve(label), label).then(effect);
  return {
    rows,
    insert: (row, maxWaiting) =>
      later(`insert ${row.key}`, () => {
        const prior = rows.find((r) => r.wallet === row.wallet && r.key === row.key);
        if (prior) return { ...prior };
        if (waiting() >= maxWaiting) return 'full' as const;
        return add(row);
      }),
    findByKey: (wallet, key) => later(`find ${key}`, () => rows.find((r) => r.wallet === wallet && r.key === key) ?? null),
    get: (wallet, id) => later(`get ${id}`, () => rows.find((r) => r.wallet === wallet && r.id === id) ?? null),
    list: (wallet) => later('list', () => rows.filter((r) => r.wallet === wallet).map((r) => ({ ...r }))),
    countWaiting: () => later('count', waiting),
    advance: () => later('advance', () => false),
  };
}

describe('bridge transfers: concurrent starts against the waiting cap', () => {
  // Catches: a start that counts the wallet's waiting transfers in one store call and inserts in another, so two tabs
  // both read one below the cap and both insert. Types and lint pass it, and example tests run their starts in one
  // fixed order, where the count and insert never interleave; only a scheduler trying the orders finds it.
  it('never holds more than the cap waiting, fills to it, and answers each start its row or refuses it, in any order', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.scheduler(),
        fc.integer({ min: 0, max: MAX_WAITING_PER_WALLET }),
        // Keys: new ones, and some already held, several tabs at once sending the same key.
        fc.array(
          fc.oneof(
            fc.integer({ min: 0, max: 7 }).map((i) => `tab-${i}`),
            fc.constantFrom('held-0', 'held-1'),
          ),
          {
            minLength: 1,
            maxLength: 8,
          },
        ),
        async (s, prefilled, keys) => {
          const starts = keys.filter((k) => !k.startsWith('held-') || Number(k.slice(5)) < prefilled);
          fc.pre(starts.length > 0);
          const store = scheduledStore(s, prefilled);
          const deps: BridgeTransfersDeps = {
            routes: () => structuredClone(TEST_BRIDGE_ROUTES) as never,
            provider: () => ({
              tokens: { TUSDC: { address: TOKEN, decimals: 6 } },
              chain: () => ({
                burned: async () => false,
                minted: async () => false,
                burnTx: async () => null,
                transaction: async () => null,
              }),
              attestation: async () => ({ status: 'pending' as const }),
            }),
            store,
          };
          const results = await s.waitFor(Promise.allSettled(starts.map((clientKey) => startTransfer(deps, { ...START, clientKey }))));

          const waiting = store.rows.filter((r) => r.state === 'awaiting_burn').length;
          const fresh = new Set(starts.filter((k) => k.startsWith('tab-')));
          expect(waiting).toBeLessThanOrEqual(MAX_WAITING_PER_WALLET);
          expect(waiting).toBe(prefilled + Math.min(fresh.size, MAX_WAITING_PER_WALLET - prefilled));
          expect(new Set(store.rows.map((r) => r.key)).size).toBe(store.rows.length);
          results.forEach((result, i) => {
            const stored = store.rows.find((r) => r.key === starts[i]);
            if (stored) expect(result).toMatchObject({ status: 'fulfilled', value: { id: stored.id, state: 'awaiting_burn' } });
            else expect(result).toMatchObject({ status: 'rejected', reason: { code: BRIDGE_TOO_MANY_WAITING } });
          });
        },
      ),
      { numRuns: 200, includeErrorInReport: true },
    );
  });
});
