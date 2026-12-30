import { describe, expect, it } from 'vitest';
import {
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  hashMessage,
  pad,
  parseAbi,
  serializeTransaction,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { embeddedWalletKey, protocolEmbeddedWalletMaySignInputSchema } from '@intafaced/contracts/protocol-embedded-wallet';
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
  const paid: PaidSignatureDeps = { store, paid: paidStore, ceiling: () => ceiling };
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
  /** What is really used, and what may be soon. */
  const now = async (when = NOW) => {
    const { count, person, open, exits, openExits } = await paidStore.used({ userId: PERSON, month: monthOf(when), at: when, sure: 0 });
    return { made: count, share: person + open, exits: exits + openExits };
  };
  return { maySign, paid, paidStore, join, asked, node, counter, now };
}
const standing = (token: Address, owner: Address, spender: Address, units: bigint) => ({
  [[token, owner, spender].join(':').toLowerCase()]: units,
});
const SPENT = 'wallet.paid_signatures_spent';
const GONE = 'wallet.paid_signatures_gone';
const OPEN = 'wallet.paid_signatures_open';
const out = (left = 19) => ({ counted: true, exitsLeft: left });

const DOMAIN = { name: 'USDC', version: '2', chainId: KEPT, verifyingContract: STRANGE };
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
    'takes one away at a coin the desk doesn’t know': [
      sent(approve(STRANGE, OTHER, 0n), { chainId: KEPT }),
      standing(STRANGE, WALLET, OTHER, 9n),
    ],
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
      expect(await s.maySign(input), 'the same again').toEqual({ counted: false, exitsLeft: 19 });
      expect(await s.now()).toEqual({ made: 40, share: 40, exits: 1 });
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
    'nothing taken away where there is none': [sent(approve(STRANGE, OTHER, 0n)), standing(STRANGE, WALLET, OTHER, 0n)],
    'number 0 of a collection handed to somebody, in the same words': [sent(approve(STRANGE, OTHER, 0n))],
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
    'a friend’s word at another contract': [friend('StandWithOwner', [], {}, STRANGE)],
    'a message': [{ what: 'message', hash: hashMessage('I stop everything') }],
  };
  for (const [what, [input, allowed]] of Object.entries(OTHERS))
    it(`and nothing else goes through there: ${what}`, async () => {
      const s = await stand(allowed ? { allowed } : {});
      expect(await s.maySign(input)).toBe(SPENT);
      expect(await s.now()).toEqual({ made: 40, share: 40, exits: 0 });
      expect((await stand({ spent: 0 })).maySign(input), 'within the share it is counted like anything').resolves.toEqual({
        counted: true,
      });
    });

  it('a permission isn’t lowered on the way to being raised: whatever goes first has to be through', async () => {
    const lower = sent(approve(usdc, poller, 4n));
    expect(await (await stand({ allowed: standing(usdc, WALLET, poller, 9n), on: 2 })).maySign(lower)).toBe(SPENT);
  });

  it('is the person’s own share first, and the chain is asked only behind it', async () => {
    const s = await stand({ spent: 39, allowed: standing(STRANGE, WALLET, OTHER, 9n) });
    expect(await s.maySign(sent(approve(STRANGE, OTHER, 0n)))).toEqual({ counted: true });
    expect(s.asked).toEqual([]);
    expect(await s.maySign(sent(approve(STRANGE, OTHER, 0n), { nonce: 4 }))).toEqual(out());
  });

  it('a node that doesn’t answer is no word about a permission, and says so', async () => {
    const s = await stand();
    s.node.dead = true;
    expect(await s.maySign(sent(approve(STRANGE, OTHER, 0n)))).toBe('wallet.node_down');
    expect(await s.maySign(sent(approve(usdc, vaultRelayer, 0n))), 'at a coin we know nobody has to be asked').toEqual(out());
  });

  it('has an end too, says before it what is left, and is there again the next month', async () => {
    const s = await stand();
    const stop = (nonce: number) => inAccountAt(nonce);
    const inAccountAt = (nonce: number) => tx({ to: accounts, data: throughAccount([removeCall(ID)]), nonce });
    const left = [];
    for (let n = 0; n < 20; n += 1) left.push(await s.maySign(stop(n)));
    expect(left).toEqual(Array.from({ length: 20 }, (_, n) => out(19 - n)));
    expect(await s.maySign(stop(20)), 'none of them is made yet').toBe(OPEN);
    for (let n = 0; n < 20; n += 1) await s.counter.sent(PERSON, stop(n) as never, NOW);
    expect(await s.maySign(stop(20))).toBe(GONE);
    expect(await s.maySign(stop(3)), 'what was counted stays so').toEqual({ counted: false, exitsLeft: 0 });
    expect(await s.maySign(sent(transferCall(usdc, { to: PAYEE, units: 1n })))).toBe(SPENT);
    expect(await s.maySign(stop(20), new Date('2027-01-01T00:00:00.000Z'))).toEqual({ counted: true });
  });

  // Catches: people who, together, use up the month and leave somebody who did nothing without a signature, or anybody without a way out.
  it('nobody can use it up for anybody else, however many they are', async () => {
    const s = await stand({ spent: 0 });
    const people = Array.from({ length: 12 }, (_, n) => n + 1);
    for (const n of people) await s.join(personOf(n), at(0xb000 + n));
    const spend = (n: number, k: number, isExit?: () => Promise<boolean>) =>
      spendPaidSignature(s.paid, { userId: personOf(n), address: at(0xb000 + n), key: `k${k}`, now: NOW, ...(isExit && { isExit }) }).then(
        ({ counted }) => counted,
        (err: EmbeddedWalletRefusedError) => err.code,
      );
    let used = 0;
    for (const n of people) for (let k = 0; k < 40; k += 1) if ((await spend(n, k)) === true) used += 1;
    // 11 are sure for each of thirteen and for three who may still come.
    expect(used).toBe(360 - 4 * 11);
    const mine = (nonce: number) => sent(transferCall(usdc, { to: PAYEE, units: 1n }), { nonce });
    expect(await paidSignaturesLeft(s.paid, { userId: PERSON, now: NOW })).toMatchObject({ left: 11, exits: 20 });
    for (let k = 0; k < 11; k += 1) {
      expect(await s.maySign(mine(k))).toEqual({ counted: true });
      await s.counter.sent(PERSON, mine(k) as never, NOW);
    }
    expect(await s.maySign(mine(11))).toBe(SPENT);
    // And everybody still gets out, whatever the others did.
    for (const n of people) for (let k = 100; k < 120; k += 1) expect(await spend(n, k, async () => true)).toBe(true);
    expect(await s.maySign(inAccount(removeCall(ID)))).toEqual(out());
    await s.join(personOf(99), at(0xc000));
    expect(
      (await spendPaidSignature(s.paid, { userId: personOf(99), address: at(0xc000), key: 'k', now: NOW })).counted,
      'one who came later',
    ).toBe(true);
  });

  it('nobody gets into it with a name', async () => {
    const s = await stand({ spent: 0 });
    const spend = (key: string) => spendPaidSignature(s.paid, { userId: PERSON, address: WALLET, key, now: NOW });
    for (let n = 0; n < 40; n += 1) await spend(`exit:${n}`);
    expect(await s.now()).toEqual({ made: 40, share: 40, exits: 0 });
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

  it('an order, a payment by name and a message, each once', async () => {
    const s = await stand({ spent: 0 });
    for (const input of [order, cancelPay(), { what: 'message', hash: hashMessage('mine') }]) {
      expect(await s.maySign(input)).toEqual({ counted: true });
      expect(await s.maySign(input)).toEqual({ counted: false });
    }
    expect(await s.now()).toEqual({ made: 0, share: 3, exits: 0 });
  });

  it('what the exchange’s own service prepares counts here too: there it is only asked whether there is room', async () => {
    const s = await stand({ spent: 39 });
    const ask = () => maySpend(s.paid, { userId: PERSON, address: WALLET, now: NOW });
    for (let n = 0; n < 60; n += 1) expect(await ask()).toBe(true);
    const venue = typed({
      domain: { ...DOMAIN, name: 'HyperliquidSignTransaction' },
      types: { EIP712Domain, 'HyperliquidTransaction:UsdSend': [{ name: 'amount', type: 'string' }] },
      primaryType: 'HyperliquidTransaction:UsdSend',
      message: { amount: '5' },
    });
    expect(await s.maySign(venue)).toEqual({ counted: true });
    await expect(ask()).rejects.toMatchObject({ code: OPEN });
  });

  // Catches: a passkey turned away, or a request made up, that takes one of the month's signatures from its owner or from the others.
  it('only what was really signed: a place that nobody used is free again after ten minutes', async () => {
    const s = await stand({ spent: 0 });
    const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
    const made = (n: number) => ({ what: 'message', hash: hashMessage(`made up ${n}`) });
    for (let n = 0; n < 40; n += 1) expect(await s.maySign(made(n))).toEqual({ counted: true });
    expect(await s.maySign(made(40))).toBe(OPEN);
    expect(await s.now()).toEqual({ made: 0, share: 40, exits: 0 });
    expect(await s.maySign(made(3), later(9)), 'the same again keeps its place').toEqual({ counted: false });
    expect(await s.maySign(made(40), later(10))).toEqual({ counted: true });
    expect(await s.now(later(10))).toEqual({ made: 0, share: 1, exits: 0 });
    await s.maySign(made(41), later(3_000));
    expect(s.paidStore.rows.size, 'old places are thrown away').toBe(1);
  });

  it('for good once its signature was shown, and by nobody else’s', async () => {
    const key = generatePrivateKey();
    const own = privateKeyToAccount(key);
    const s = await stand({ spent: 0 });
    await s.join(personOf(1), own.address);
    const hash = hashMessage('mine');
    await s.counter.maySign(personOf(1), { what: 'message', hash }, NOW);
    const show = (signature: Hex) =>
      s.counter.signed(personOf(1), { hash, signature }).then(
        (x) => x,
        (err: { code: string }) => err.code,
      );
    expect(await show(await privateKeyToAccount(generatePrivateKey()).signMessage({ message: 'mine' }))).toBe('wallet.send_refused');
    expect(await show(await own.signMessage({ message: 'another' }))).toBe('wallet.send_refused');
    expect(await show(`0x${'00'.repeat(65)}`)).toBe('wallet.send_refused');
    expect(await s.paidStore.count(monthOf(NOW))).toBe(0);
    expect(await show(await own.signMessage({ message: 'mine' }))).toEqual({ counted: true });
    expect(await s.paidStore.count(monthOf(NOW))).toBe(1);
    // One that was never asked for finds no place, and none is made for it.
    expect(
      await s.counter.signed(personOf(1), { hash: hashMessage('other'), signature: await own.signMessage({ message: 'other' }) }),
    ).toEqual({
      counted: false,
    });
    expect(await s.paidStore.count(monthOf(NOW))).toBe(1);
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
    expect(await left(), 'nothing is signed yet').toEqual({ left: 2, exits: 20, again });
    for (const { key } of [...s.paidStore.rows.keys()].map((key) => ({ key }))) await s.paidStore.made(PERSON, [key]);
    expect(await left()).toEqual({ left: 0, exits: 19, again });
    expect(await paidSignaturesLeft({ ...s.paid, ceiling: () => null }, { userId: PERSON, now: NOW })).toBeNull();
  });
});
