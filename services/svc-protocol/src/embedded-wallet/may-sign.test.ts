import { describe, expect, it } from 'vitest';
import {
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  pad,
  parseAbi,
  serializeTransaction,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { protocolEmbeddedWalletMaySignInputSchema } from '@intafaced/contracts/protocol-embedded-wallet-send';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import {
  approve,
  balanceCheck,
  cancellationToSign,
  COMPOSABLE_ABI,
  homeCall,
  invalidateCall,
  removeCall,
  removeManyCall,
  revokeCall,
  startCalls,
  throughAccount,
  transferCall,
  type Call,
} from '@intafaced/onchain-desk-contract/signed';
import type { VenueIntent } from '@intafaced/venue-contracts';
import { USER_SIGNED_TYPES, userSignedTypedData, type UserSignedPrimaryType } from '@intafaced/venue-hyperliquid';
import { practiceTypedData } from '@intafaced/venue-practice';
import { loadArtifact } from '../chain/artifacts.js';
import { EmbeddedWalletRefusedError, MemoryEmbeddedWalletStore } from './embedded.js';
import { signatureCounter } from './may-sign.js';
import {
  maySpend,
  MemoryPaidSignatureStore,
  monthOf,
  paidSignaturesLeft,
  spendPaidSignature,
  type PaidSignatureDeps,
} from './paid-signatures.js';

const at = (n: number): Address => getAddress(pad(`0x${n.toString(16)}`, { size: 20 }));
const [WALLET, ACCOUNT, OTHER, SAFE, KEEPER, MAIN_KEY, PAYEE, STRANGE] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => at(0xa000 + n)) as [
  Address,
  Address,
  Address,
  Address,
  Address,
  Address,
  Address,
  Address,
];
const ORDERS = NETWORK.chainId;
const KEPT = 84532;
const [USDC, WETH] = NETWORK.tokens.map(({ address }) => address);
const { vaultRelayer, poller, composable, accounts } = NETWORK.cow;
const ID = pad('0x77') as Hex;
const PARAMS = { handler: NETWORK.ours.stopOrder, salt: pad('0x05') as Hex, staticInput: '0x00' as Hex };
const uidOf = (owner: Address): Hex => `0x${'cd'.repeat(32)}${owner.slice(2).toLowerCase()}6b49d200`;
const NOW = new Date('2026-12-30T12:00:00.000Z');
const PERSON = '44444444-4444-4444-8444-444444444444';
const personOf = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
const keeperAbi = loadArtifact('AccountKeeper').abi;

interface Tx {
  to: Address;
  data?: Hex;
  value?: bigint;
  chainId?: number;
  nonce?: number;
}
const tx = ({ to, data = '0x', value = 0n, chainId = ORDERS, nonce = 3 }: Tx) => ({
  what: 'transaction' as const,
  chainId,
  unsigned: serializeTransaction({
    type: 'eip1559',
    chainId,
    to,
    value,
    data,
    nonce,
    gas: 90_000n,
    maxFeePerGas: 9n,
    maxPriorityFeePerGas: 1n,
  }) as string,
});
const keeper = (functionName: string, args: readonly unknown[], more: Partial<Tx> = {}) =>
  tx({ to: KEEPER, chainId: KEPT, data: encodeFunctionData({ abi: keeperAbi, functionName, args }), ...more });
const inAccount = (...calls: Call[]) => tx({ to: accounts, data: throughAccount(calls) });
const sent = ({ target, callData }: Call, more: Partial<Tx> = {}) => tx({ to: target, data: callData, ...more });

/** `allowed`: what the chain says a spender may take, by token, owner and spender. Undefined: a contract that doesn't know the question. */
async function stand({ ceiling = 400, spent = 40, allowed = {} as Record<string, bigint>, on = 3 } = {}) {
  const store = new MemoryEmbeddedWalletStore();
  const join = (userId: string, address: Address, test = false) =>
    store.insert({
      userId,
      idempotencyKey: embeddedWalletKey(userId),
      provider: test ? 'test' : 'turnkey',
      providerWalletId: `sub/${userId}`,
      address,
      test,
      createdAt: NOW,
    });
  await join(PERSON, WALLET);
  const paidStore = new MemoryPaidSignatureStore();
  const limit = { is: ceiling as number | null };
  const paid: PaidSignatureDeps = { store, paid: paidStore, ceiling: () => limit.is };
  const asked: string[] = [];
  const word = (n: bigint) => pad(`0x${n.toString(16)}`, { size: 32 });
  const node = { dead: false };
  const post = async (_url: string, body: string) => {
    const { method, params } = JSON.parse(body) as { method: string; params: [{ to: Address; data: Hex }] };
    asked.push(method);
    if (node.dead) throw new Error('nobody answers');
    if (method === 'eth_getTransactionCount') return { result: `0x${on.toString(16)}` };
    const { to, data } = params[0];
    if (to.toLowerCase() === accounts.toLowerCase()) return { result: encodeAbiParameters([{ type: 'address' }], [ACCOUNT]) };
    const [owner, spender] = [`0x${data.slice(34, 74)}`, `0x${data.slice(98, 138)}`];
    const now = allowed[[to, owner, spender].join(':').toLowerCase()];
    return now === undefined ? { error: { code: 3, message: 'execution reverted' } } : { result: word(now) };
  };
  const counter = signatureCounter({
    store,
    nodes: () => ({ kind: 'set', urls: new Map([ORDERS, KEPT].map((id) => [id, 'http://node'])) }),
    post,
    paid,
    keeperOn: (chainId) => (chainId === KEPT ? KEEPER : null),
    isOwnKey: async (userId, chainId, key) => userId === PERSON && chainId === KEPT && key === MAIN_KEY,
    staysHere: async () => null,
  });
  for (let n = 0; n < spent; n += 1) await spendPaidSignature(paid, { userId: PERSON, address: WALLET, key: `before:${n}`, now: NOW });
  const maySign = async (input: unknown, now = NOW) => {
    try {
      return await counter.maySign(PERSON, protocolEmbeddedWalletMaySignInputSchema.parse(input), now);
    } catch (err) {
      if (err instanceof EmbeddedWalletRefusedError) return err.code;
      throw err;
    }
  };
  /** What this person has used, of each kind. */
  const now = async (when = NOW) => {
    const of = async (exits: boolean) => (await paidStore.used({ userId: PERSON, month: monthOf(when), sure: 0, exits })).person;
    return { share: await of(false), exits: await of(true) };
  };
  return { maySign, paid, paidStore, join, asked, node, counter, limit, now };
}
const standing = (token: Address, owner: Address, spender: Address, units: bigint) => ({
  [[token, owner, spender].join(':').toLowerCase()]: units,
});
const SPENT = 'wallet.paid_signatures_spent';
const GONE = 'wallet.paid_signatures_gone';
const out = (left = 19) => ({ counted: true, exitsLeft: left });

/** Circle's dollar on Base Sepolia, and the one on the practice network of our own machines, which has the same number. */
const DOLLAR = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const OUR_DOLLAR = '0x000000000000000000000000000000000000d011';
const DOMAIN = { name: 'USDC', version: '2', chainId: KEPT, verifyingContract: DOLLAR };
const EIP712Domain = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const typed = (value: object) => ({ what: 'typed data' as const, json: JSON.stringify(value) });
const cancelPay = (over: object = {}, message: object = {}) =>
  typed({
    domain: DOMAIN,
    types: {
      EIP712Domain,
      CancelAuthorization: [
        { name: 'authorizer', type: 'address' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'CancelAuthorization',
    message: { authorizer: WALLET, nonce: ID, ...message },
    ...over,
  });
const friend = (primaryType: string, extra: { name: string; type: string }[], message: object, verifyingContract = KEEPER) =>
  typed({
    domain: { name: 'INTAFACED protected account', version: '1', chainId: KEPT, verifyingContract },
    types: {
      EIP712Domain,
      [primaryType]: [
        { name: 'account', type: 'address' },
        ...extra,
        { name: 'claim', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType,
    message: { account: SAFE, claim: '1', deadline: '1800000000', ...message },
  });

describe('a person whose share is used up can still get out', () => {
  const [usdc, weth] = [USDC!, WETH!];
  const revoke = revokeCall(PARAMS, { epoch: 1n, wallet: WALLET, account: ACCOUNT });
  const home = [
    homeCall({ epoch: 0n, wallet: WALLET, account: ACCOUNT }),
    balanceCheck(NETWORK.ours.repeatOrder, { token: usdc, account: ACCOUNT, units: 5n }),
    removeCall(ID),
    transferCall(usdc, { to: WALLET, units: 5n }),
  ];
  const ENDS: Record<string, [unknown, Record<string, bigint>?]> = {
    'takes a permission away': [sent(approve(usdc, vaultRelayer, 0n))],
    'takes one away at the dollar of another network': [sent(approve(DOLLAR, OTHER, 0n), { chainId: KEPT })],
    'lowers one at that dollar': [sent(approve(DOLLAR, OTHER, 4n), { chainId: KEPT }), standing(DOLLAR, WALLET, OTHER, 9n)],
    'lowers one to what the others need': [sent(approve(usdc, poller, 4n)), standing(usdc, WALLET, poller, 9n)],
    'makes a signed order impossible': [sent(invalidateCall(uidOf(WALLET)))],
    'ends a stop': [inAccount(removeCall(ID), revoke)],
    'ends a stop and lowers what its account allows': [
      inAccount(removeCall(ID), revoke, approve(usdc, vaultRelayer, 4n)),
      standing(usdc, ACCOUNT, vaultRelayer, 9n),
    ],
    'ends everything': [inAccount(approve(usdc, vaultRelayer, 0n), approve(weth, vaultRelayer, 0n), removeCall(ID), removeManyCall)],
    'brings money home': [inAccount(...home)],
    'stops a claim': [keeper('stop', [SAFE, 0n, [], []])],
    'stops a claim with friends': [keeper('stop', [SAFE, 1_800_000_000n, [OTHER], ['0x1234']])],
    'says that they are there': [keeper('alive', [SAFE])],
    'takes the everyday wallet’s say away': [keeper('setDaily', [SAFE, zeroAddress])],
    'lets nothing of a coin out at once': [keeper('setLimit', [SAFE, usdc, { perDay: 0n, perPayee: 0n }])],
    'lets nothing go to somebody': [keeper('setCap', [SAFE, usdc, PAYEE, 0n])],
    'takes all of it into this wallet': [keeper('leave', [SAFE, WALLET])],
    'gives their main key the network’s fee': [tx({ to: MAIN_KEY, chainId: KEPT, value: 10n ** 15n })],
    'cancels an order': [typed(cancellationToSign(uidOf(WALLET)))],
    'takes a payment by name back': [cancelPay()],
    'takes one back on our own practice network': [cancelPay({ domain: { ...DOMAIN, verifyingContract: OUR_DOLLAR } })],
    'claims a friend’s account, from which nothing leaves then': [
      friend(
        'Recover',
        [
          { name: 'newOwner', type: 'address' },
          { name: 'overrules', type: 'bool' },
        ],
        { newOwner: OTHER, overrules: false },
      ),
    ],
    'stands with a friend against a claim': [friend('StandWithOwner', [], {})],
  };
  for (const [what, [input, allowed]] of Object.entries(ENDS))
    it(what, async () => {
      const s = await stand(allowed ? { allowed } : {});
      expect(await s.maySign(input)).toEqual(out());
      expect(await s.maySign(input), 'the same again is signed again, and paid for again').toEqual(out(18));
      expect(await s.now()).toEqual({ share: 40, exits: 2 });
    });

  const max = 2n ** 256n - 1n;
  const start = startCalls({ params: PARAMS, epoch: 1n, wallet: WALLET, account: ACCOUNT, sellToken: usdc, allow: null });
  const raw = (calls: { target: Address; value?: bigint; callData: Hex; isDelegateCall?: boolean }[]) =>
    tx({
      to: accounts,
      data: encodeFunctionData({
        abi: parseAbi([
          'struct Call { address target; uint256 value; bytes callData; bool allowFailure; bool isDelegateCall; }',
          'function executeOwnHooks(Call[] calls) payable returns (address proxy)',
        ]),
        functionName: 'executeOwnHooks',
        args: [calls.map((one) => ({ value: 0n, allowFailure: false, isDelegateCall: false, ...one }))],
      }),
    });
  const OTHERS: Record<string, [unknown, Record<string, bigint>?]> = {
    'a permission': [sent(approve(usdc, vaultRelayer, 1n)), standing(usdc, WALLET, vaultRelayer, 0n)],
    'a permission as high as it is': [sent(approve(usdc, vaultRelayer, 5n)), standing(usdc, WALLET, vaultRelayer, 5n)],
    'a permission for everything': [sent(approve(usdc, vaultRelayer, max)), standing(usdc, WALLET, vaultRelayer, max - 1n)],
    'number 0 of a collection handed to somebody, in the same words': [sent(approve(STRANGE, OTHER, 0n))],
    // Catches: a contract nobody knows that is believed about itself.
    'the same words at a contract that says itself that they only take away': [
      sent(approve(STRANGE, OTHER, 0n)),
      standing(STRANGE, WALLET, OTHER, max),
    ],
    'and on another network': [sent(approve(STRANGE, OTHER, 0n), { chainId: KEPT }), standing(STRANGE, WALLET, OTHER, max)],
    'and with a number': [sent(approve(STRANGE, OTHER, 12_345n), { chainId: KEPT }), standing(STRANGE, WALLET, OTHER, max)],
    'a coin of one network on another': [sent(approve(weth, OTHER, 0n), { chainId: KEPT })],
    'a permission taken away with coins beside it': [sent(approve(usdc, vaultRelayer, 0n), { value: 1n })],
    'a permission taken away with more behind it': [sent({ target: usdc, callData: `${approve(usdc, vaultRelayer, 0n).callData}00` })],
    'a payment': [sent(transferCall(usdc, { to: PAYEE, units: 0n }))],
    'coins to somebody': [tx({ to: PAYEE, value: 1n })],
    'coins to somebody where main keys are': [tx({ to: PAYEE, chainId: KEPT, value: 1n })],
    'a lot of coins to their main key': [tx({ to: MAIN_KEY, chainId: KEPT, value: 10n ** 16n + 1n })],
    'coins to their main key with a call': [tx({ to: MAIN_KEY, chainId: KEPT, value: 1n, data: '0x00' })],
    'coins to their main key on another network': [tx({ to: MAIN_KEY, value: 1n })],
    'nothing at all': [tx({ to: PAYEE })],
    'a new stop': [inAccount(...start)],
    'a new stop behind the end of another': [inAccount(removeCall(ID), ...start)],
    'the account’s money to somebody behind an end': [inAccount(removeCall(ID), transferCall(usdc, { to: PAYEE, units: 5n }))],
    'more from the account behind an end': [
      inAccount(removeCall(ID), approve(usdc, vaultRelayer, 10n)),
      standing(usdc, ACCOUNT, vaultRelayer, 9n),
    ],
    'more from the account, when only the wallet allows that': [
      inAccount(removeCall(ID), approve(usdc, vaultRelayer, 4n)),
      standing(usdc, WALLET, vaultRelayer, 9n),
    ],
    'an end with coins': [raw([{ ...removeCall(ID), value: 1n }])],
    'an end in somebody else’s code': [raw([{ ...removeCall(ID), isDelegateCall: true }])],
    'an end and a call to nobody knows whom': [raw([removeCall(ID), { target: STRANGE, callData: removeCall(ID).callData }])],
    'only a look': [inAccount(balanceCheck(NETWORK.ours.repeatOrder, { token: usdc, account: ACCOUNT, units: 5n }))],
    'no calls': [inAccount()],
    'an order agreed to by number': [
      inAccount({
        target: composable,
        callData: encodeFunctionData({ abi: COMPOSABLE_ABI, functionName: 'setRoot', args: [ID, { location: 0n, data: '0x' }] }),
      }),
    ],
    'the end of somebody else’s fetching': [inAccount(revokeCall(PARAMS, { epoch: 1n, wallet: OTHER, account: ACCOUNT }))],
    'somebody else’s order made impossible': [sent(invalidateCall(uidOf(OTHER)))],
    'the end of an order at another contract': [tx({ to: STRANGE, data: invalidateCall(uidOf(WALLET)).callData })],
    'the end of an order on another network': [sent(invalidateCall(uidOf(WALLET)), { chainId: KEPT })],
    'a payment out of protected money': [keeper('pay', [SAFE, usdc, PAYEE, 0n])],
    'another everyday wallet': [keeper('setDaily', [SAFE, OTHER])],
    'a limit of one': [keeper('setLimit', [SAFE, usdc, { perDay: 0n, perPayee: 1n }])],
    'a cap of one': [keeper('setCap', [SAFE, usdc, PAYEE, 1n])],
    'another owner': [keeper('setOwner', [SAFE, OTHER])],
    'all of it to somebody': [keeper('leave', [SAFE, OTHER])],
    'a stop with coins': [keeper('stop', [SAFE, 0n, [], []], { value: 1n })],
    'a stop where nobody keeps accounts': [keeper('stop', [SAFE, 0n, [], []], { chainId: ORDERS })],
    'a stop at another contract': [keeper('stop', [SAFE, 0n, [], []], { to: STRANGE })],
    'the end of somebody else’s order': [typed(cancellationToSign(uidOf(OTHER)))],
    'the end of an order for another contract': [
      typed({ ...cancellationToSign(uidOf(WALLET)), domain: { ...cancellationToSign(uidOf(WALLET)).domain, verifyingContract: STRANGE } }),
    ],
    'a payment by name': [
      typed({
        domain: DOMAIN,
        types: {
          EIP712Domain,
          TransferWithAuthorization: [
            { name: 'from', type: 'address' },
            { name: 'nonce', type: 'bytes32' },
          ],
        },
        primaryType: 'TransferWithAuthorization',
        message: { from: WALLET, nonce: ID },
      }),
    ],
    'something else under the name of an end': [
      cancelPay({
        types: {
          EIP712Domain,
          CancelAuthorization: [
            { name: 'authorizer', type: 'address' },
            { name: 'nonce', type: 'bytes32' },
            { name: 'pay', type: 'uint256' },
          ],
        },
        message: { authorizer: WALLET, nonce: ID, pay: '5' },
      }),
    ],
    'somebody else’s payment taken back': [cancelPay({}, { authorizer: OTHER })],
    'a payment taken back where money is real': [cancelPay({ domain: { ...DOMAIN, chainId: 1 } })],
    'the same words at a contract nobody knows': [cancelPay({ domain: { ...DOMAIN, verifyingContract: STRANGE } })],
    'and at one that has another name': [cancelPay({ domain: { ...DOMAIN, name: 'A router', version: '9' } })],
    'and at none': [
      cancelPay({
        domain: { name: 'USDC', version: '2', chainId: KEPT },
        types: {
          EIP712Domain: EIP712Domain.slice(0, 3),
          CancelAuthorization: [
            { name: 'authorizer', type: 'address' },
            { name: 'nonce', type: 'bytes32' },
          ],
        },
      }),
    ],
    'a friend’s word at another contract': [friend('StandWithOwner', [], {}, STRANGE)],
    'a message': [{ what: 'message', message: 'I stop everything' }],
  };
  for (const [what, [input, allowed]] of Object.entries(OTHERS))
    it(`and nothing else goes through there: ${what}`, async () => {
      const s = await stand(allowed ? { allowed } : {});
      expect(await s.maySign(input)).toBe(SPENT);
      expect(await s.now()).toEqual({ share: 40, exits: 0 });
      expect((await stand({ spent: 0 })).maySign(input), 'within the share it is counted like anything').resolves.toEqual({
        counted: true,
      });
    });

  it('a permission isn’t lowered on the way to being raised: whatever goes first has to be through', async () => {
    const lower = sent(approve(usdc, poller, 4n));
    expect(await (await stand({ allowed: standing(usdc, WALLET, poller, 9n), on: 2 })).maySign(lower)).toBe(SPENT);
  });

  it('is the person’s own share first, and the chain is asked only behind it', async () => {
    const s = await stand({ spent: 39, allowed: standing(usdc, WALLET, OTHER, 9n) });
    expect(await s.maySign(sent(approve(usdc, OTHER, 4n)))).toEqual({ counted: true });
    expect(s.asked).toEqual([]);
    expect(await s.maySign(sent(approve(usdc, OTHER, 4n)))).toEqual(out());
    expect(s.asked).not.toEqual([]);
  });

  it('a node that doesn’t answer is no word about a permission, and says so', async () => {
    const s = await stand();
    s.node.dead = true;
    expect(await s.maySign(sent(approve(usdc, OTHER, 4n)))).toBe('wallet.node_down');
    expect(await s.maySign(sent(approve(usdc, vaultRelayer, 0n))), 'about nothing at all nobody has to be asked').toEqual(out());
  });

  it('has an end too, says before it what is left, and is there again the next month', async () => {
    const s = await stand();
    const stop = (nonce: number) => inAccountAt(nonce);
    const inAccountAt = (nonce: number) => tx({ to: accounts, data: throughAccount([removeCall(ID)]), nonce });
    const left = [];
    for (let n = 0; n < 20; n += 1) left.push(await s.maySign(stop(n)));
    expect(left).toEqual(Array.from({ length: 20 }, (_, n) => out(19 - n)));
    expect(await s.maySign(stop(20))).toBe(GONE);
    for (let n = 0; n < 20; n += 1) await s.counter.sent(PERSON, stop(n) as never, NOW);
    expect(await s.now(), 'what was counted goes in without being counted again').toEqual({ share: 40, exits: 20 });
    expect(await s.maySign(sent(transferCall(usdc, { to: PAYEE, units: 1n })))).toBe(SPENT);
    expect(await s.maySign(stop(20), new Date('2027-01-01T00:00:00.000Z'))).toEqual({ counted: true });
  });

  // Catches: people who, together, use up the month and leave somebody who did nothing without a signature, or anybody without a way out. And the
  // other way round: ways out that use up more than the provider sells in a month.
  it('nobody can use it up for anybody else, however many they are, and all of it together is never more than the month has', async () => {
    const s = await stand({ spent: 0 });
    const people = Array.from({ length: 12 }, (_, n) => n + 1);
    for (const n of people) await s.join(personOf(n), at(0xb000 + n));
    const spend = (n: number, k: number, isExit?: () => Promise<boolean>) =>
      spendPaidSignature(s.paid, { userId: personOf(n), address: at(0xb000 + n), key: `k${k}`, now: NOW, ...(isExit && { isExit }) }).then(
        ({ counted }) => counted,
        (err: EmbeddedWalletRefusedError) => err.code,
      );
    const all = () => s.paidStore.count(monthOf(NOW));
    for (const n of people) for (let k = 0; k < 40; k += 1) await spend(n, k);
    // Thirteen people, and three who may still come: of the 320 ten are sure for each, and of the 80 to end things five.
    expect(await all()).toBe(320 - 4 * 10);
    for (const n of people) for (let k = 100; k < 121; k += 1) await spend(n, k, async () => true);
    expect(await all(), 'and ways out took nothing of it').toBe(320 - 4 * 10 + (80 - 4 * 5));
    expect(await paidSignaturesLeft(s.paid, { userId: PERSON, now: NOW })).toMatchObject({ left: 10, exits: 5 });
    const mine = (nonce: number) => sent(transferCall(usdc, { to: PAYEE, units: 1n }), { nonce });
    for (let k = 0; k < 10; k += 1) expect(await s.maySign(mine(k))).toEqual({ counted: true });
    expect(await s.maySign(mine(10))).toBe(SPENT);
    for (let k = 0; k < 5; k += 1) expect(await s.maySign(inAccount(removeCall(ID)))).toEqual(out(4 - k));
    expect(await s.maySign(inAccount(removeCall(ID)))).toBe(GONE);
    // Three more come, and find what was sure for them. Then the month is full to the last one.
    for (const n of [97, 98, 99]) {
      await s.join(personOf(n), at(0xb000 + n));
      for (let k = 0; k < 40; k += 1) await spend(n, k);
      for (let k = 100; k < 121; k += 1) await spend(n, k, async () => true);
      expect((await s.paidStore.used({ userId: personOf(n), month: monthOf(NOW), sure: 0, exits: true })).person).toBeGreaterThan(0);
    }
    expect(await all()).toBeLessThanOrEqual(400);
  });

  it('nobody gets into it with a name', async () => {
    const s = await stand({ spent: 0 });
    const spend = (key: string) => spendPaidSignature(s.paid, { userId: PERSON, address: WALLET, key, now: NOW });
    for (let n = 0; n < 40; n += 1) await spend(`exit:${n}`);
    expect(await s.now()).toEqual({ share: 40, exits: 0 });
    await expect(spend('exit:40')).rejects.toMatchObject({ code: SPENT });
    for (const more of [{ exit: true }, { isExit: true }, { why: 'stop' }])
      expect(protocolEmbeddedWalletMaySignInputSchema.safeParse({ ...sent(approve(usdc, vaultRelayer, 1n)), ...more }).success).toBe(false);
  });
});

describe('what is paid for is counted', () => {
  const order = typed({
    domain: { ...DOMAIN, name: 'Gnosis Protocol' },
    types: { EIP712Domain, Order: [{ name: 'sellAmount', type: 'uint256' }] },
    primaryType: 'Order',
    message: { sellAmount: '5' },
  });

  // Catches: a signature that was made and never counted, because its answer or the word about it got lost, or because nobody waited for it.
  it('an order, a payment by name and a message, for good before it is signed, and each time that it is', async () => {
    const s = await stand({ spent: 0 });
    for (const input of [order, cancelPay(), { what: 'message', message: 'mine' }]) {
      expect(await s.maySign(input)).toEqual({ counted: true });
      expect(await s.maySign(input)).toEqual({ counted: true });
    }
    expect(await s.now()).toEqual({ share: 6, exits: 0 });
    const later = new Date(NOW.getTime() + 11 * 60_000);
    for (let n = 6; n < 40; n += 1) expect(await s.maySign({ what: 'message', message: String(n) }, later)).toEqual({ counted: true });
    expect(await s.maySign({ what: 'message', message: 'one more' }, new Date(later.getTime() + 11 * 60_000))).toBe(SPENT);
  });

  it('what the exchange’s own service prepares counts here too: there it is only asked whether there is room', async () => {
    const s = await stand({ spent: 39 });
    const ask = () => maySpend(s.paid, { userId: PERSON, address: WALLET, now: NOW });
    for (let n = 0; n < 60; n += 1) expect(await ask()).toBe(true);
    const venue = typed({
      domain: { ...DOMAIN, name: 'HyperliquidSignTransaction' },
      types: {
        EIP712Domain,
        'HyperliquidTransaction:UsdSend': [
          { name: 'hyperliquidChain', type: 'string' },
          { name: 'amount', type: 'string' },
        ],
      },
      primaryType: 'HyperliquidTransaction:UsdSend',
      message: { hyperliquidChain: 'Testnet', amount: '5' },
    });
    expect(await s.maySign(venue)).toEqual({ counted: true });
    await expect(ask()).rejects.toMatchObject({ code: SPENT });
  });

  // Catches: two places that judge the same thing differently, and a way out that is one because somebody calls it so.
  it('both know the same ways out of an exchange when the share is used up, by what is signed and by nothing else', async () => {
    const s = await stand();
    const asJson = (intent: VenueIntent) =>
      JSON.stringify(
        practiceTypedData('intafaced-practice', KEPT, {
          account: { venueId: 'intafaced-practice', owner: WALLET, subAccount: null },
          signer: { role: 'owner', address: WALLET },
          intent,
          nonce: '1',
        }),
      );
    const prepares = (json?: string) =>
      s.counter.mayPrepare({ userId: PERSON, address: WALLET, now: NOW, json }).catch((err: EmbeddedWalletRefusedError) => err.code);
    const many = Array.from({ length: 400 }, (_, n) => ({ symbol: 'BTC-PERP', venueClientOrderId: pad(`0x${n.toString(16)}`) }));
    const outs = [asJson({ kind: 'revoke_agent', agentAddress: OTHER }), asJson({ kind: 'cancel_orders', orders: many })];
    for (const [n, json] of outs.entries()) {
      expect(await prepares(json)).toBe(true);
      expect(await s.maySign({ what: 'typed data', json })).toEqual(out(19 - n));
    }
    const other = asJson({ kind: 'approve_agent', agentAddress: OTHER, agentName: 'runs', validUntil: null });
    for (const json of [other, other.replace('"kind":"approve_agent"', '"kind":"revoke_agent"')]) {
      expect(await prepares(json)).toBe(SPENT);
      expect(await s.maySign({ what: 'typed data', json })).toBe(SPENT);
    }
    expect(await prepares()).toBe(SPENT);
    expect(await s.now(), 'preparing counts nothing').toEqual({ share: 40, exits: 2 });
  });

  // Catches: signatures that go out after the month's limit was taken away, because they were counted before.
  // Catches: a signature for the real exchange, which names no contract and so looked like one for practice.
  it('nothing for an exchange where money is real, whatever it is called', async () => {
    const { maySign, now } = await stand({ spent: 0 });
    const signed = (type: UserSignedPrimaryType, hyperliquidChain: string) => {
      const ours = { hyperliquidChain: 'Testnet', signatureChainId: '0x66eee', destination: WALLET, amount: '1', time: 1 };
      const more = { agentAddress: OTHER, agentName: 'runs', nonce: 1 };
      const one = userSignedTypedData(type, USER_SIGNED_TYPES[type], { ...ours, ...more } as never);
      return typed({ ...one, message: { ...one.message, hyperliquidChain } });
    };
    const order = (source: string) =>
      typed({
        domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: zeroAddress },
        types: {
          Agent: [
            { name: 'source', type: 'string' },
            { name: 'connectionId', type: 'bytes32' },
          ],
        },
        primaryType: 'Agent',
        message: { source, connectionId: `0x${'1'.repeat(64)}` },
      });
    for (const type of ['HyperliquidTransaction:Withdraw', 'HyperliquidTransaction:ApproveAgent'] as const)
      for (const chain of ['Mainnet', 'testnet']) expect(await maySign(signed(type, chain))).toBe('wallet.send_real_network');
    for (const source of ['a', 'B']) expect(await maySign(order(source))).toBe('wallet.send_real_network');
    expect(await now()).toEqual({ share: 0, exits: 0 });
    expect(await maySign(signed('HyperliquidTransaction:ApproveAgent', 'Testnet'))).toEqual({ counted: true });
    expect(await maySign(order('b'))).toEqual({ counted: true });
  });
  it('without a limit nothing goes out, also not what was counted before', async () => {
    const s = await stand({ spent: 0 });
    const one = tx({ to: PAYEE, value: 5n });
    expect(await s.maySign(one)).toEqual({ counted: true });
    const goes = () => s.counter.sent(PERSON, { chainId: ORDERS, unsigned: one.unsigned as Hex }, NOW);
    await goes();
    expect(await s.now()).toEqual({ share: 1, exits: 0 });
    s.limit.is = null;
    await expect(goes()).rejects.toMatchObject({ code: 'wallet.paid_signature_ceiling_unset' });
  });

  it('only what can be read', async () => {
    const s = await stand({ spent: 0 });
    const good = sent(approve(USDC!, vaultRelayer, 0n));
    const signed = serializeTransaction(
      { type: 'eip1559', chainId: ORDERS, to: PAYEE, gas: 1n, maxFeePerGas: 1n, nonce: 0 },
      { r: pad('0x01'), s: pad('0x01'), yParity: 0 },
    );
    const refused = [
      typed({ primaryType: 'Order' }),
      { what: 'typed data', json: 'not json' },
      { ...good, unsigned: '0x02c0' },
      { ...good, unsigned: `${good.unsigned}00` },
      { ...good, unsigned: signed },
      { ...good, chainId: KEPT },
    ];
    for (const input of refused) expect(await s.maySign(input), JSON.stringify(input).slice(0, 90)).toBe('wallet.send_refused');
    expect(await s.paidStore.count(monthOf(NOW))).toBe(0);
  });

  it('a person’s page can say what is left', async () => {
    const s = await stand({ spent: 38 });
    const left = () => paidSignaturesLeft(s.paid, { userId: PERSON, now: NOW });
    const again = '2027-01-01T00:00:00.000Z';
    expect(await left()).toEqual({ left: 2, exits: 20, again });
    await s.maySign(order);
    await s.maySign(cancelPay());
    await s.maySign(inAccount(removeCall(ID)));
    expect(await left()).toEqual({ left: 0, exits: 19, again });
    expect(await paidSignaturesLeft({ ...s.paid, ceiling: () => null }, { userId: PERSON, now: NOW })).toBeNull();
  });
});

// Catches: a browser that somebody left open gives the key away, or lets another passkey in.
it('lets the key out only right after signing in, never while the account is frozen, and counts nothing for it', async () => {
  const paid = new MemoryPaidSignatureStore();
  const signedInAt = new Date(NOW.getTime() - 60_000);
  let frozen = false;
  const store = new MemoryEmbeddedWalletStore();
  const row = { userId: PERSON, idempotencyKey: embeddedWalletKey(PERSON), provider: 'turnkey', providerWalletId: 'TEST/wallet' } as const;
  await store.insert({ ...row, address: WALLET, test: false, createdAt: NOW });
  const counter = signatureCounter({
    store,
    nodes: () => ({ kind: 'set', urls: new Map() }),
    post: async () => ({ result: '0x' }),
    paid: { store, paid, ceiling: () => 1 },
    keeperOn: () => null,
    isOwnKey: async () => false,
    staysHere: async (_, act, ticket) =>
      frozen ? 'frozen' : act.is === 'key' && !(ticket && ticket.at.getTime() - signedInAt.getTime() < 600_000) ? 'sign in again' : null,
  });
  const ask = (at: Date, sessionId?: string) =>
    counter.maySign(PERSON, { what: 'key' }, at, sessionId).catch((err: unknown) => (err as EmbeddedWalletRefusedError).code);
  const SESSION = '22222222-2222-4222-8222-222222222222';
  expect(await ask(NOW, SESSION)).toEqual({ counted: false });
  expect(await ask(NOW)).toBe('wallet.key_sign_in_again');
  expect(await ask(new Date(NOW.getTime() + 600_000), SESSION)).toBe('wallet.key_sign_in_again');
  frozen = true;
  expect(await ask(NOW, SESSION)).not.toEqual({ counted: false });
  expect(paid.rows.size).toBe(0);
});
