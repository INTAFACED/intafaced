import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { confirmDestination, confirmReceivingWallet } from './destination-step-up';

const destination = { merchantId: 'm-1', railId: 'crypto-native', kind: 'crypto', ref: '0xabc' };

function client(answers: Record<string, unknown>) {
  const mutate = vi.fn(async (_service: string, procedure: string, _input?: unknown) => answers[procedure]);
  // A record call is answered by its module and path, so each assertion reads the call as the service receives it.
  const call = (record: { module: string; path: string }, input?: unknown) => mutate(record.module, record.path, input);
  return { api: { mutate, call } as unknown as ApiClient, mutate };
}

describe('confirming a payout destination', () => {
  it('refuses a short code without asking identity', async () => {
    const { api, mutate } = client({});
    const result = await confirmDestination(api, destination, { code: '12345' });
    expect(result).toMatchObject({ ok: false, message: 'Enter the 6 digits from your authenticator app.' });
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe('confirming a receiving wallet', () => {
  const wallet = {
    merchantId: 'm-1',
    family: 'evm' as const,
    extendedPublicKey: 'xpub6DQtdq8yBjiNZxNyghkDYJLTtV4zCreP6KWyugmbRwxQ5444xkbsMmrkgj5UoR1x7T7VWcsdnF3wgiGUJ2XWQ8VDcpVZJp52RZsrMRNVACi',
  };

  it('asks identity for exactly this wallet key and returns the single-use approval', async () => {
    const { api, mutate } = client({
      'stepUp.begin': { ok: true, data: { challengeId: '00000000-0000-4000-8000-000000000004', totp: true, webauthn: null } },
      'stepUp.complete': { ok: true, data: { stepUpApprovalId: 'appr-wallet-1' } },
    });
    const result = await confirmReceivingWallet(api, wallet, { code: ' 654321 ' });
    expect(result).toEqual({ ok: true, data: { stepUpApprovalId: 'appr-wallet-1' } });
    expect(mutate.mock.calls[0]?.slice(0, 3)).toEqual([
      'identity',
      'stepUp.begin',
      {
        scope: 'pay.step_up.receivingWallet.save',
        purpose: 'receivingWallet.save',
        target: wallet.extendedPublicKey,
        fields: wallet,
      },
    ]);
    expect(mutate.mock.calls[1]?.[2]).toEqual({ challengeId: '00000000-0000-4000-8000-000000000004', totpCode: '654321' });
  });

  it('refuses a short code without asking identity', async () => {
    const { api, mutate } = client({});
    const result = await confirmReceivingWallet(api, wallet, { code: '123' });
    expect(result).toMatchObject({ ok: false, message: 'Enter the 6 digits from your authenticator app.' });
    expect(mutate).not.toHaveBeenCalled();
  });
});
