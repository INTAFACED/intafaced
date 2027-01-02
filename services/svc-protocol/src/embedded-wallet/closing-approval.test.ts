import { hashTypedData, zeroAddress, type TypedDataDefinition } from 'viem';
import { beforeEach, describe, expect, it } from 'vitest';
import { closesForThem, type ClosesFor } from './closing-approval.js';
import { whilePaused, type Act } from './while-paused.js';

const [ME, WALLET, OURS] = ['44444444-4444-4444-8444-444444444444', `0x${'44'.repeat(20)}`, `0x${'0c'.repeat(20)}`] as const;
const NOW = Date.parse('2026-12-31T12:01:00Z');
const field = (all: string) => all.split(',').map((one) => ({ type: one.split(' ')[0]!, name: one.split(' ')[1]! }));
const approval = (over: Readonly<Record<string, unknown>> = {}): Extract<Act, { is: 'typed' }> => ({
  is: 'typed',
  from: WALLET,
  primaryType: 'HyperliquidTransaction:ApproveAgent',
  types: {
    EIP712Domain: field('string name,string version,uint256 chainId,address verifyingContract'),
    'HyperliquidTransaction:ApproveAgent': field('string hyperliquidChain,address agentAddress,string agentName,uint64 nonce'),
  },
  domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: 421_614, verifyingContract: zeroAddress },
  message: {
    hyperliquidChain: 'Testnet',
    agentAddress: OURS,
    agentName: `trading-session valid_until ${NOW + 300_000}`,
    nonce: String(NOW),
    ...over,
  },
});
const hashOf = ({ domain, types, primaryType, message }: Extract<Act, { is: 'typed' }>) =>
  hashTypedData({ domain, types, primaryType, message } as TypedDataDefinition);

/** What svc-trade made ready for them. */
let ready: string;
let answer: (path: string) => { status: number; body: unknown };
let asked: string[];
const fetchFn: typeof fetch = async (input) => {
  const { pathname } = new URL(String(input));
  asked.push(pathname);
  const { status, body } = answer(pathname);
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
};
const atTrade = { url: 'http://svc-trade:4004', secret: 'TEST secret of thirty-two letters or more', s2s: undefined, fetchFn };
const signs = (act: Act, closesFor?: ClosesFor) =>
  whilePaused({
    pauses: { paused: async () => ({ now: true, changedAt: new Date(NOW - 60_000) }) },
    signIns: { signInOf: async () => null },
    now: () => NOW,
    isCoin: () => false,
    keeperOn: () => undefined,
    tightens: async () => false,
    keptBack: async () => null,
    pays: async () => null,
    ...(closesFor ? { closesFor } : {}),
  })(ME, act, null);

beforeEach(() => {
  ready = hashOf(approval());
  asked = [];
  answer = (path) => {
    const [userId, , digest] = path.split('/').slice(-3);
    return { status: 200, body: { userId, digest, closes: digest === ready } };
  };
});

describe('the permission with which our service closes for somebody whose account is frozen', () => {
  // Catches: a freeze that lets in whatever key a page names, because the switch is off and nobody asked.
  it('isn’t signed while nobody says it is ours: no service to ask, or its switch is off', async () => {
    expect(await signs(approval())).toBe('frozen');
    expect(await signs(approval(), closesForThem({ ...atTrade, url: undefined }))).toBe('frozen');
    ready = 'switched off';
    expect(await signs(approval(), closesForThem(atTrade))).toBe('frozen');
  });

  it('is signed when svc-trade made exactly this ready for this person and this wallet', async () => {
    expect(await signs(approval(), closesForThem(atTrade))).toBeNull();
    expect(asked).toEqual([`/internal/venue/closing-approval/${ME}/${WALLET}/${ready}`]);
  });

  it('isn’t signed with another key, name, end or network in it, nor is anything else on this road', async () => {
    const other = approval();
    for (const act of [
      approval({ agentAddress: `0x${'77'.repeat(20)}` }),
      approval({ agentName: `trading-session valid_until ${NOW + 86_400_000}` }),
      approval({ hyperliquidChain: 'Mainnet' }),
      { ...other, domain: { ...other.domain, chainId: 1 } },
      { ...other, primaryType: 'HyperliquidTransaction:Withdraw' },
    ])
      expect(await signs(act, closesForThem(atTrade))).toBe('frozen');
  });

  it('isn’t signed on an answer that is no clear yes', async () => {
    for (const said of [
      { status: 503, body: { code: 'trade.closing_approval_unavailable' } },
      { status: 200, body: { userId: '55555555-5555-4555-8555-555555555555', digest: ready, closes: true } },
      { status: 200, body: { closes: true } },
    ]) {
      answer = () => said;
      expect(await signs(approval(), closesForThem(atTrade))).toBe('frozen');
    }
  });
});
