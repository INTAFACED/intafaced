import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { BankScamTransferInput, BankScamTransferResult, Context } from '@intafaced/contracts';
import { createSupportRouter } from './router.js';
import { MemorySafetyBook, SafetyCases } from './safety-cases.js';
import { SupportService } from './support-service.js';

const authConfig = {
  secret: 'a-support-scam-report-test-secret-long-enough-xxxx',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const ANN = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const SESSION = '66666666-6666-4666-8666-666666666666';
const NOW = new Date('2026-11-09T08:00:00.000Z');
const ANNS_TRANSFER = 'tr-ann-00000001';

async function ctx(userId: string): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: SESSION, scopes: ['support:read', 'support:write'], tier: 'none', mfa: true },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-scam' };
}

function desk(bank: 'answers' | 'down' = 'answers', policy: string | null = null) {
  const asked: BankScamTransferInput[] = [];
  const transfers = {
    check: async (input: BankScamTransferInput): Promise<BankScamTransferResult> => {
      asked.push(input);
      if (bank === 'down') return { state: 'unavailable' };
      return { state: 'answered', sent: input.userId === ANN && input.transferId === ANNS_TRANSFER };
    },
  };
  const support = new SupportService();
  const safety = new SafetyCases(new MemorySafetyBook(), support, null, () => NOW, transfers, policy);
  const router = createSupportRouter(
    support,
    undefined,
    support,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    null,
    safety,
  );
  return { support, asked, as: async (userId: string) => router.createCaller(await ctx(userId)) };
}

const REPORT = {
  when: 'after_sending',
  amount: '25.5',
  assetId: 'USDT',
  transferId: ANNS_TRANSFER,
  contactedBy: 'phone_call',
  details: 'TEST someone said they were from the bank and asked me to move my money to a safe account.',
} as const;

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (err) {
    return (err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
  }
};

describe('a scam report (J-bank-18 #3)', () => {
  it("refuses a transfer the person did not send, and takes nothing while the bank can't be asked", async () => {
    const { support, as } = desk();
    expect(await codeOf((await as(BOB)).safety.reportScam(REPORT))).toBe('support.scam_transfer_not_yours');
    expect(await codeOf((await as(ANN)).safety.reportScam({ ...REPORT, transferId: 'tr-someone-else' }))).toBe(
      'support.scam_transfer_not_yours',
    );
    expect(await support.listMyTickets({ userId: BOB, limit: 50 })).toEqual([]);
    const down = desk('down');
    expect(await codeOf((await down.as(ANN)).safety.reportScam(REPORT))).toBe('support.scam_transfer_unchecked');
    expect(await down.support.listMyTickets({ userId: ANN, limit: 50 })).toEqual([]);
  });
});
