import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import {
  withdrawalAssetOf,
  VenueRefusalError,
  type UserVenueAccount,
  type VenueSigner,
  type WithdrawIntent,
} from '@intafaced/venue-contracts';
import { owesOpeningFee, USDC_SYSTEM_ADDRESS } from './fast-withdrawal.js';
import { typedDataDigest, type HlTypedData, type UserSignedTypedData } from './signing.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue, InMemoryNonceSource, PERP_COLLATERAL_ASSET, type FetchLike } from './venue.js';

const NOW = Date.UTC(2026, 11, 23, 4, 0, 0);
const ownerKey = privateKeyToAccount(keccak256(toHex('intafaced TEST hl wallet fast withdrawal')));
const OWNER = ownerKey.address.toLowerCase();
const STRANGER = '0x00000000000000000000000000000000000057a6';
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: OWNER, subAccount: null };
const signer: VenueSigner = { role: 'owner', address: OWNER };

const HYPER_EVM = 'https://rpc.hyperliquid-testnet.xyz/evm';
const ARBITRUM = 'https://sepolia-rollup.arbitrum.io/rpc';
const BASE = 'https://sepolia.base.org';
const USDC: Record<string, string> = {
  [ARBITRUM]: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d',
  [BASE]: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
};
const CORE_DEPOSIT_WALLET = '0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206';
const TOKEN_MESSENGER = '0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const word = (v: bigint | string) => (typeof v === 'string' ? v.slice(2) : v.toString(16)).padStart(64, '0');
/** A `MessageReceived` as Circle's contract writes it for a withdrawal from Hyperliquid. */
function arrivalLog(of: { from?: string; nonce: string; units?: bigint; burntBy?: string; messenger?: string; block?: number }) {
  const { from = OWNER, nonce, units = 2_000_000n, burntBy = CORE_DEPOSIT_WALLET, messenger = TOKEN_MESSENGER, block = 990 } = of;
  const hook = `${'63'.repeat(24)}00000001${(28).toString(16).padStart(8, '0')}${from.slice(2)}${BigInt(nonce).toString(16).padStart(16, '0')}`;
  const body = `00000001${word(USDC[ARBITRUM]!)}${word(OWNER)}${word(units)}${word(burntBy)}${word(200_000n)}${word(200_000n)}${word(0n)}${hook}`;
  return {
    data: `0x${word(19n)}${word(messenger)}${word(96n)}${word(BigInt(body.length / 2))}${body.padEnd(Math.ceil(body.length / 64) * 64, '0')}`,
    transactionHash: `0x${'ab'.repeat(32)}`,
    blockNumber: toHex(block),
    blockTimestamp: toHex(NOW / 1000 + 9),
  };
}

interface Networks {
  paused: boolean;
  fee: bigint;
  evmDown: boolean;
  logs: Record<string, object[]>;
  paid: bigint | null;
  ledger: object[];
  mode: string;
  /** What the venue was asked for, and the time it is. */
  asked: string[];
  nowMs: number;
  exchange: string[];
  sent: { action: Record<string, unknown> }[];
}

function venueOn(over: Partial<Networks> = {}, notTo?: readonly number[], shareReads = false) {
  const on: Networks = {
    paused: false,
    fee: 200_000n,
    evmDown: false,
    logs: {},
    paid: 1_800_000n,
    ledger: [{ time: 1, hash: `0x${'11'.repeat(32)}`, delta: { type: 'accountActivationGas', amount: '1.0' } }],
    mode: 'default',
    asked: [],
    nowMs: NOW,
    exchange: [],
    sent: [],
    ...over,
  };
  const answer = (value: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(value) });
  const venueFetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    if (url.endsWith('/exchange')) {
      on.sent.push(body as { action: Record<string, unknown> });
      return { ok: true, status: 200, text: async () => on.exchange.shift() ?? '{"status":"ok","response":{"type":"default"}}' };
    }
    const said: Record<string, unknown> = { userNonFundingLedgerUpdates: on.ledger, allMids: { HYPE: '60' }, userAbstraction: on.mode };
    on.asked.push(body.type as string);
    if (!((body.type as string) in said)) throw new Error(`no answer for ${String(body.type)}`);
    return answer(said[body.type as string]);
  };
  const chainFetch: FetchLike = async (url, init) => {
    const { method, params } = JSON.parse(init.body) as {
      method: string;
      params: { data?: string; fromBlock?: string; toBlock?: string }[];
    };
    const result = (value: unknown) => answer({ jsonrpc: '2.0', id: 1, result: value });
    if (url === HYPER_EVM) {
      if (on.evmDown) throw new Error('unreachable');
      if (method === 'eth_gasPrice') return result(toHex(100_000_000n));
      return result(`0x${word(params[0]!.data!.length === 10 ? (on.paused ? 1n : 0n) : on.fee)}`);
    }
    switch (method) {
      case 'eth_getBlockByNumber': {
        const n = (params[0] as unknown) === 'latest' ? 1000 : Number(params[0]);
        return result({ number: toHex(n), timestamp: toHex(NOW / 1000 + 10 - (1000 - n)) });
      }
      case 'eth_getLogs': {
        const [from, to] = [Number(params[0]!.fromBlock), Number(params[0]!.toBlock)];
        const inRange = (l: object) =>
          Number((l as { blockNumber: string }).blockNumber) >= from && Number((l as { blockNumber: string }).blockNumber) <= to;
        return result((on.logs[url] ?? []).filter(inRange));
      }
      case 'eth_getTransactionReceipt':
        return result({
          status: '0x1',
          logs:
            on.paid === null
              ? []
              : [{ address: USDC[url], topics: [TRANSFER, `0x${word(0n)}`, `0x${word(OWNER)}`], data: `0x${word(on.paid)}` }],
        });
      default:
        throw new Error(`no answer for ${method}`);
    }
  };
  const venue = () =>
    new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: venueFetch,
      fastWithdrawals: chainFetch,
      ...(notTo ? { fastWithdrawalsNotTo: notTo } : {}),
      clock: () => new Date(on.nowMs),
      nonceSource: new InMemoryNonceSource(),
      warn: () => undefined,
      shareReads,
    });
  return { on, venue: venue(), restarted: venue };
}

const withdrawal = (over: Partial<WithdrawIntent> = {}): WithdrawIntent => ({
  kind: 'withdraw',
  asset: withdrawalAssetOf({}, PERP_COLLATERAL_ASSET),
  amount: a('2'),
  destination: OWNER,
  withdrawalKey: 'venue-withdraw:test:1',
  route: { chainId: 421_614, networkFee: a('0.2'), openingFee: a('0') },
  ...over,
});
const left = (nonce: string) => ({
  time: NOW + 1_000,
  hash: `0x${'22'.repeat(32)}`,
  delta: {
    type: 'send',
    user: OWNER,
    destination: USDC_SYSTEM_ADDRESS,
    sourceDex: '',
    destinationDex: 'spot',
    token: 'USDC',
    amount: '2.0',
    fee: '0.0022',
    feeToken: 'USDC',
    nonce: Number(nonce),
  },
});
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'taken',
    (e: unknown) => (e instanceof VenueRefusalError ? e.refusal.code : e),
  );

describe('a fast withdrawal', () => {
  it('is signed for the network and wallet the person chose, from the balance the account keeps, and never takes less than its fee', async () => {
    const { venue } = venueOn();
    const message = async (intent: WithdrawIntent, on = venue) =>
      ((await on.prepare(account, signer, intent)).typedData as UserSignedTypedData).message;
    expect(await message(withdrawal())).toMatchObject({
      hyperliquidChain: 'Testnet',
      token: 'USDC',
      amount: '2',
      sourceDex: '',
      destinationRecipient: OWNER,
      destinationChainId: 3n,
      data: '0x',
    });
    const toBase = { chainId: 84_532, networkFee: a('0.2'), openingFee: a('0') };
    const unified = venueOn({ mode: 'unifiedAccount' }).venue;
    expect(await message(withdrawal({ asset: withdrawalAssetOf({}, 'USDC'), route: toBase }), unified)).toMatchObject({
      sourceDex: 'spot',
      destinationChainId: 6n,
    });
    expect(await codeOf(venue.prepare(account, signer, withdrawal({ route: { ...toBase, chainId: 1 } })))).toBe('not_offered');
    expect(await codeOf(venue.prepare(account, signer, withdrawal({ amount: a('0.2') })))).toBe('venue_rejected');
  });

  it('a repeat of the same signed bytes that the venue already took is never a refusal, which would invite a second withdrawal', async () => {
    const { on, venue } = venueOn();
    const prepared = await venue.prepare(account, signer, withdrawal());
    const signature = await ownerKey.sign({ hash: typedDataDigest(prepared.typedData as HlTypedData) });
    const signed = { digest: prepared.digest, signature, signedBy: OWNER };
    expect(await venue.submit(prepared, signed)).toMatchObject({ definite: true, accepted: true });
    on.exchange.push(JSON.stringify({ status: 'err', response: `Invalid nonce: duplicate nonce ${prepared.nonce}` }));
    expect(await venue.submit(prepared, signed)).toEqual({ definite: false, reason: 'already_submitted' });
    expect(on.sent.map((s) => s.action.nonce)).toEqual([Number(prepared.nonce), Number(prepared.nonce)]);
  });

  it('has arrived only once its own transaction moved the money into the wallet', async () => {
    const nonce = String(NOW);
    const { on, venue, restarted } = venueOn();
    expect((await venue.withdrawal(account, nonce)).value).toBeNull();
    on.ledger = [left(nonce)];
    const read = async (on = venue) => (await on.withdrawal(account, nonce)).value;
    expect(await read()).toMatchObject({ status: 'pending', leftAt: new Date(NOW + 1_000), networkFee: { known: false } });

    const notOurs = [
      arrivalLog({ nonce, burntBy: STRANGER }),
      arrivalLog({ nonce, messenger: STRANGER }),
      arrivalLog({ nonce, from: STRANGER }),
    ];
    on.logs = { [ARBITRUM]: [...notOurs, arrivalLog({ nonce: String(NOW + 1) })] };
    expect((await read())?.status).toBe('pending');
    on.logs = { [ARBITRUM]: [arrivalLog({ nonce })] };
    on.paid = null;
    expect((await read())?.status).toBe('pending');
    on.paid = 1_799_999n;
    expect((await read())?.status).toBe('pending');

    on.paid = 1_800_000n;
    expect(await read()).toMatchObject({
      status: 'done',
      destination: OWNER,
      txHash: `0x${'ab'.repeat(32)}`,
      arrivesOn: { chainId: 421_614 },
    });
    expect(await read()).toMatchObject({
      amount: a('2'),
      fee: { known: true, value: a('0.0022') },
      networkFee: { known: true, value: a('0.2') },
    });

    on.logs = { [BASE]: [arrivalLog({ nonce })] };
    expect(await read(restarted())).toMatchObject({ status: 'done', arrivesOn: { chainId: 84_532, network: 'Base Sepolia' } });
  });

  it('is offered with the fee, the opening fee and the time read now, and not at all while Circle has it paused or a figure is missing', async () => {
    const fast = async (over: Partial<Networks>) => (await venueOn(over).venue.withdrawalTerms(PERP_COLLATERAL_ASSET, account)).value;
    const lately = [0, 1, 2].map((i) => arrivalLog({ from: STRANGER, nonce: String(NOW - i * 1_000) }));
    const open = (await fast({ fee: 310_000n, logs: { [ARBITRUM]: lately } })).fast!;
    expect(open.map((r) => [r.network, formatAmount(r.networkFee), formatAmount(r.openingFee), r.arrivalSeconds])).toEqual([
      ['Arbitrum Sepolia', '0.31', '0', 10],
      ['Base Sepolia', '0.31', '0', 10],
    ]);
    expect((await fast({ ledger: [] })).fast!.map((r) => [formatAmount(r.openingFee), r.arrivalSeconds])).toEqual([
      ['1', null],
      ['1', null],
    ]);
    const standing = { networkFee: { known: true, value: a('1') }, arrivalSeconds: 300 };
    expect(await fast({ paused: true })).toMatchObject({ ...standing, fast: [] });
    expect(await fast({ evmDown: true })).toMatchObject({ ...standing, fast: null });
  });

  // Catches: the whole list of moves read every minute for one yes or no, out of the minute everybody at this address shares; and a fee shown
  // for minutes after it was paid from here.
  it('the list of moves is read once for a paid opening fee, and every five minutes or after a withdrawal while it is owed', async () => {
    const { on, venue } = venueOn({ ledger: [] }, undefined, true);
    const lists = () => on.asked.filter((type) => type === 'userNonFundingLedgerUpdates').length;
    const feeAfter = async (minutes: number) => {
      on.nowMs += minutes * 60_000;
      return formatAmount((await venue.withdrawalTerms(PERP_COLLATERAL_ASSET, account)).value.fast![0]!.openingFee);
    };
    for (const minutes of [0, 1, 1, 1, 1]) expect(await feeAfter(minutes)).toBe('1');
    expect(lists()).toBe(1);
    expect(await feeAfter(1)).toBe('1');
    expect(lists()).toBe(2);

    const prepared = await venue.prepare(
      account,
      signer,
      withdrawal({ route: { chainId: 421_614, networkFee: a('0.2'), openingFee: a('1') } }),
    );
    const signature = await ownerKey.sign({ hash: typedDataDigest(prepared.typedData as HlTypedData) });
    expect(await venue.submit(prepared, { digest: prepared.digest, signature, signedBy: OWNER })).toMatchObject({ accepted: true });
    on.ledger = [{ time: 1, hash: `0x${'11'.repeat(32)}`, delta: { type: 'accountActivationGas', amount: '1.0' } }];
    for (const minutes of [0, 1, 10, 60, 600]) expect(await feeAfter(minutes)).toBe('0');
    expect(lists()).toBe(3);
  });

  it('is not offered to a network left out, whose money the app could not show, and one sent there before is still followed', async () => {
    const nonce = String(NOW);
    const { venue } = venueOn({ ledger: [left(nonce)], logs: { [BASE]: [arrivalLog({ nonce })] } }, [84_532]);
    const fast = (await venue.withdrawalTerms(PERP_COLLATERAL_ASSET, account)).value.fast!;
    expect(fast.map((r) => r.chainId)).toEqual([421_614]);
    expect(venue.venue.withdrawalNetworks!.map((n) => n.chainId)).toEqual([421_614, 421_614]);
    expect((await venue.withdrawal(account, nonce)).value).toMatchObject({ status: 'done', arrivesOn: { chainId: 84_532 } });
  });

  it('the opening fee is owed until the account, or whoever funded it, has paid it once', () => {
    const sent = (from: string, to: string, fee: string, type = 'send') => ({ delta: { type, user: from, destination: to, fee } });
    expect(owesOpeningFee([{ delta: { type: 'deposit', usdc: '5.0' } }, sent(STRANGER, OWNER, '0.0')], OWNER)).toBe(true);
    expect(owesOpeningFee([sent(OWNER, OWNER, '0.0')], OWNER)).toBe(true);
    expect(owesOpeningFee([sent(STRANGER, OWNER, '1.0', 'internalTransfer')], OWNER)).toBe(false);
    expect(owesOpeningFee([sent(OWNER, STRANGER, '1.0')], OWNER)).toBe(false);
    expect(owesOpeningFee([{ delta: { type: 'withdraw', usdc: '9.0', fee: '1.0' } }], OWNER)).toBe(false);
  });
});
