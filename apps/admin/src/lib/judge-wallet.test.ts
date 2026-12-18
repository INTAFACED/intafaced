import { describe, expect, it, vi } from 'vitest';
import { signRuling } from './judge-wallet';

const JUDGE = `0x${'a1'.repeat(20)}`;
const call = { chainId: 84532, to: `0x${'e5'.repeat(20)}`, data: '0x1234', value: '0', summary: 'rule' } as const;

function wallet(answers: Record<string, unknown>) {
  const request = vi.fn(async ({ method }: { method: string; params?: readonly unknown[] }) => {
    const answer = { eth_requestAccounts: [JUDGE], eth_chainId: '0x14a34', eth_call: '0x', ...answers }[method];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { request, sends: () => request.mock.calls.filter(([c]) => c.method === 'eth_sendTransaction') };
}

describe('a judge signs a ruling in their own wallet (project-state#4984)', () => {
  // Catches: a ruling sent on another network, or from a wallet the judge contract refuses, or shown signed when it reverted.
  it('sends exactly the call svc-p2p built, and only from a judge on the right chain', async () => {
    const good = wallet({ eth_sendTransaction: '0xabc', eth_getTransactionReceipt: { status: '0x1' } });
    expect(await signRuling(good, call)).toEqual({ ok: true, hash: '0xabc' });
    expect(good.sends()).toEqual([
      [{ method: 'eth_sendTransaction', params: [{ from: JUDGE, to: call.to, data: call.data, value: '0x0' }] }],
    ]);

    const stranger = wallet({ eth_call: new Error('execution reverted') });
    const elsewhere = wallet({ eth_chainId: '0x1' });
    for (const refused of [stranger, elsewhere]) {
      expect(await signRuling(refused, call)).toMatchObject({ ok: false, why: expect.stringContaining('Nothing was signed') });
      expect(refused.sends()).toEqual([]);
    }
    const reverted = wallet({ eth_sendTransaction: '0xabc', eth_getTransactionReceipt: { status: '0x0' } });
    expect(await signRuling(reverted, call)).toMatchObject({ ok: false });
  });
});
