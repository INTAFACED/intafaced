import { describe, expect, it } from 'vitest';
import { parseReceipt } from './receipt';

const LOG = { address: '0xaa', topics: ['0x01'], data: '0x' };

describe('what the chain says about a transaction', () => {
  // Catches: a reverted transfer read as one that went through, so the page says that money moved.
  it('tells a reverted one from one that went through', () => {
    expect(parseReceipt({ status: '0x1', blockNumber: '0x10', logs: [LOG] })).toMatchObject({
      status: 'success',
      blockNumber: 16n,
      logs: [LOG],
    });
    expect(parseReceipt({ status: '0x0', blockNumber: '0x10', logs: [] })).toMatchObject({ status: 'reverted', blockNumber: 16n });
  });

  // Catches: a transaction nobody has included yet told as done or as failed.
  it('knows nothing of one the chain has no answer for', () => {
    for (const raw of [null, undefined, {}, { status: null }, { status: '0x2' }]) expect(parseReceipt(raw)).toBeNull();
  });

  it('reads no money out of a record that is no log', () => {
    expect(parseReceipt({ status: '0x1', logs: [LOG, null, { address: '0xaa' }, 'x'] })?.logs).toEqual([LOG]);
    expect(parseReceipt({ status: '0x1', logs: 'x' })).toMatchObject({ logs: [], blockNumber: null });
  });
});
