import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { PostgresProjectionStore } from './postgres-store.js';

describe('PostgresProjectionStore.explorerAddressTxs parallel and O(N+M) join', () => {
  it('runs transfers and internal-calls queries concurrently and groups them by tx_hash', async () => {
    let releaseTransfers: (() => void) | undefined;
    let internalStarted = false;
    const txRows = [
      {
        hash: '0xtx1',
        height: '10',
        block_hash: '0xb10',
        tx_index: 1,
        from_address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        to_address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        value_wei: '100',
        created_contract: null,
        receipt_status: 'success',
        revert_reason: null,
        block_time: new Date('2026-01-01T00:00:00Z'),
      },
      {
        hash: '0xtx2',
        height: '9',
        block_hash: '0xb9',
        tx_index: 0,
        from_address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        to_address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        value_wei: '0',
        created_contract: null,
        receipt_status: 'success',
        revert_reason: null,
        block_time: new Date('2026-01-01T00:00:00Z'),
      },
    ];
    const transferRows = [
      {
        tx_hash: '0xtx2',
        token: '0x1111111111111111111111111111111111111111',
        from_address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        to_address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        amount: '500',
        symbol: 'USDC',
        name: 'USD Coin',
        decimals: 6,
      },
    ];
    const callRows = [
      {
        tx_hash: '0xtx1',
        path: '0.1',
        kind: 'call',
        from_address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        to_address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        value_wei: '25',
      },
    ];
    const tag = (strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('WITH mine')) return Promise.resolve(txRows);
      if (text.includes('FROM explorer_transfers')) {
        return new Promise((resolve) => {
          releaseTransfers = () => resolve(transferRows);
        });
      }
      if (text.includes('FROM explorer_internal_txs')) {
        internalStarted = true;
        return Promise.resolve(callRows);
      }
      return Promise.resolve([]);
    };
    const sql: Sql = Object.assign(tag, { array: (v: unknown) => v }) as never;
    const store = new PostgresProjectionStore(sql, 84532);

    const pending = store.explorerAddressTxs({ address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', limit: 20 });
    await Promise.resolve();
    await Promise.resolve();
    expect(internalStarted).toBe(true);
    releaseTransfers?.();
    const res = await pending;
    expect(res).toHaveLength(2);
    expect(res[0]?.transfers).toEqual([]);
    expect(res[0]?.native).toEqual([
      {
        from: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        to: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        amount: 100n,
      },
      {
        from: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        to: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        amount: 25n,
      },
    ]);
    expect(res[1]?.transfers).toHaveLength(1);
    expect(res[1]?.transfers[0]?.amount).toBe(500n);
  });
});
