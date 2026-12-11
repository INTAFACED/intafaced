import { beforeAll, describe, expect, it } from 'vitest';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import {
  bytesToHex,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  keccak256,
  parseAbiItem,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadArtifact, type ArtifactName } from '../chain/artifacts.js';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients, type DevChainClients } from '../../scripts/dev-chain.js';
import {
  readPqAccount,
  readWithdrawalAddresses,
  sendPqWithdrawal,
  sendWithdrawalAddress,
  turnOnPqAccount,
  turnOnTypedData,
  usdcOfWei,
  weiOfUsdc,
  withdrawalAddressToSign,
  withdrawToSign,
  type PqAccountChain,
  type PqAccountSetting,
} from './pq-account.js';

/** The day's cap on relayer sends is its own test (relay-cap.router.test.ts); here every send is allowed. */
const uncapped = async () => undefined;

// The post-quantum account's withdrawal (J-wallet-27 #6) against the real contracts and the real SLH-DSA verifier: money
// leaves only as the venue's USDC, only to a listed address whose wait is over, only within the day's limit, and only
// under a post-quantum signature from one of the account's two keys over the address, the amount, this chain, this
// account, the next nonce and an unexpired deadline. The send is CoreWriter action 6 (spot send) from the account itself.
const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC at ${rpcUrl}`);

const CORE_WRITER: Address = '0x3333333333333333333333333333333333333333';
const RAW_ACTION = parseAbiItem('event RawAction(address indexed user, bytes data)');
const DELAY = 60n;
/** TEST: 50 USDC a day, in the venue's 8-decimal wei. */
const DAY_LIMIT = 50n * 10n ** 8n;
const pqKey = (seedByte: number) => slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(seedByte));
const MAIN = pqKey(21);
const BACKUP = pqKey(22);
const STRANGER = pqKey(23);
const sign = (digest: string, key: { secretKey: Uint8Array }) =>
  bytesToHex(slh_dsa_sha2_128s.sign(hexToBytes(digest as Hex), key.secretKey));
const someAddress = () => privateKeyToAccount(generatePrivateKey()).address;

describe('the venue USDC amounts a withdrawal signs (J-wallet-27 #6)', () => {
  it('reads a decimal as 8-decimal wei and back, and refuses what the venue cannot hold', () => {
    expect(weiOfUsdc('20')).toBe(2_000_000_000n);
    expect(weiOfUsdc('0.00000001')).toBe(1n);
    expect(weiOfUsdc('12.5')).toBe(1_250_000_000n);
    expect(usdcOfWei(1_250_000_000n)).toBe('12.5');
    expect(usdcOfWei(DAY_LIMIT)).toBe('50');
    expect(usdcOfWei(0n)).toBe('0');
    for (const bad of ['0', '0.0', '-1', '1.123456789', '01', '1e3', '', '184467440738', '.5']) expect(weiOfUsdc(bad)).toBeNull();
  });
});

describe.skipIf(!reachable)('PqAccount withdrawal on chain (J-wallet-27 #6)', () => {
  let clients: DevChainClients;
  let chain: PqAccountChain;
  let setting: PqAccountSetting;
  let chainId: number;
  let account: Address;
  let sent: unknown[];
  /** A listed address whose wait is over, and one still waiting. */
  let usable: Address;
  let waiting: Address;
  const relay = async (_url: string, body: unknown) => {
    sent.push(body);
    const { to, data } = body as { to: Address; data: Hex };
    const hash = await clients.walletClient.sendTransaction({
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
      to,
      data,
    });
    return { status: 200, body: { hash } };
  };
  const deploy = async (name: ArtifactName, args: unknown[]) => {
    const { abi, bytecode } = loadArtifact(name);
    const hash = await clients.walletClient.deployContract({
      abi,
      bytecode,
      args,
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
    });
    const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`${name} deploy reverted`);
    return receipt.contractAddress!;
  };
  const deps = () => ({ chain, setting, take: uncapped, post: relay });
  const prepare = (to: Address, amount: string) => withdrawToSign({ chain, chainId, account, to, amount });
  const send = (input: Parameters<typeof sendPqWithdrawal>[2]) => sendPqWithdrawal(deps(), account, input);
  const left = async () => (await readWithdrawalAddresses(chain, account)).leftToday;
  const list = async (to: Address) => {
    const signed = await withdrawalAddressToSign({ chain, chainId, account, action: 'add', to });
    await sendWithdrawalAddress(deps(), account, {
      action: 'add',
      to,
      deadline: signed.deadline,
      by: 'main',
      signature: sign(signed.digest, MAIN),
    });
  };

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    chain = clients.publicClient;
    chainId = await clients.publicClient.getChainId();
    const writer = loadArtifact('TestCoreWriter');
    await clients.publicClient.request({ method: 'anvil_setCode', params: [CORE_WRITER, writer.deployedBytecode] } as never);
    const verifier = await deploy('PqSignatureVerifier', []);
    setting = {
      factory: await deploy('PqAccountFactory', [verifier, DELAY, DAY_LIMIT, await deploy('TestToken', ['TEST USD', 'TESTUSD', 6]), 6]),
      relayUrl: 'http://relayer.invalid',
      relaySendsPerDay: 1000,
    };
    sent = [];
    const owner = privateKeyToAccount(generatePrivateKey());
    const keys = { mainKey: bytesToHex(MAIN.publicKey), backupKey: bytesToHex(BACKUP.publicKey) };
    const now = new Date(Number((await clients.publicClient.getBlock()).timestamp) * 1000);
    const { typedData, deadline } = turnOnTypedData({ setting, chainId, owner: owner.address, keys, now });
    const signature = await owner.signTypedData<Record<string, unknown>, string>(typedData);
    await turnOnPqAccount(deps(), owner.address, { ...keys, deadline, signature });
    account = getAddress((await readPqAccount(chain, setting.factory, owner.address))!.address);
    usable = someAddress();
    await list(usable);
    await clients.publicClient.request({ method: 'evm_increaseTime', params: [toHex(Number(DELAY) + 1)] } as never);
    await clients.publicClient.request({ method: 'evm_mine', params: [] } as never);
    waiting = someAddress();
    await list(waiting);
  }, 240_000);

  it('a factory refuses a blank day’s limit (0)', async () => {
    const verifier = await deploy('PqSignatureVerifier', []);
    await expect(
      deploy('PqAccountFactory', [verifier, DELAY, 0n, await deploy('TestToken', ['TEST USD', 'TESTUSD', 6]), 6]),
    ).rejects.toThrow();
  }, 120_000);

  it('sends 20 USDC to a waited address under the backup passkey: one spot send from the account, the day’s limit less 20', async () => {
    const list = await readWithdrawalAddresses(chain, account);
    expect(list.dayLimit).toBe('50');
    expect(list.leftToday).toBe('50');
    const signed = await prepare(usable, '20');
    expect(signed).toMatchObject({ to: usable, amount: '20', amountWei: '2000000000', leftToday: '50' });
    // The digest is what the signing page recomputes before it signs: the account's own, over every field shown.
    expect(signed.digest).toBe(
      keccak256(
        encodeAbiParameters(
          [
            { type: 'bytes32' },
            { type: 'uint256' },
            { type: 'address' },
            { type: 'address' },
            { type: 'uint64' },
            { type: 'uint256' },
            { type: 'uint256' },
          ],
          [
            keccak256(toHex('INTAFACED post-quantum account v1: withdraw')),
            BigInt(chainId),
            account,
            usable,
            2_000_000_000n,
            BigInt(signed.nonce),
            BigInt(signed.deadline),
          ],
        ),
      ),
    );
    const signature = sign(signed.digest, BACKUP);
    const done = await send({ to: usable, amount: '20', deadline: signed.deadline, by: 'backup', signature });
    expect(done).toMatchObject({ account, to: usable, amount: '20', nonce: signed.nonce });
    expect(BigInt(done.sentAt)).toBeGreaterThan(0n);

    // What the account asked the venue for, in that transaction: CoreWriter action 6 (spot send) of USDC (token 0),
    // 20 in 8-decimal wei, to the waited address, logged under the account itself.
    const receipt = await clients.publicClient.getTransactionReceipt({ hash: done.txHash as Hex });
    const logs = await clients.publicClient.getLogs({
      address: CORE_WRITER,
      event: RAW_ACTION,
      blockHash: receipt.blockHash,
    });
    const actions = logs.filter((l) => l.transactionHash === receipt.transactionHash);
    expect(actions).toHaveLength(1);
    expect(actions[0]!.args.user?.toLowerCase()).toBe(account.toLowerCase());
    const data = actions[0]!.args.data!;
    expect(data.slice(0, 10)).toBe('0x01000006');
    expect(decodeAbiParameters([{ type: 'address' }, { type: 'uint64' }, { type: 'uint64' }], `0x${data.slice(10)}`)).toEqual([
      usable,
      0n,
      2_000_000_000n,
    ]);
    expect(await left()).toBe('30');

    // The same signature again: the nonce is spent, so nothing more moves.
    const count = sent.length;
    await expect(send({ to: usable, amount: '20', deadline: signed.deadline, by: 'backup', signature })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    expect(sent).toHaveLength(count);
    expect(await left()).toBe('30');
  }, 240_000);

  it('refuses before anything is signed: an address not listed, one still waiting, more than is left today, and no amount', async () => {
    await expect(prepare(someAddress(), '1')).rejects.toThrow(/^protocol\.pq_address_not_listed:/);
    await expect(prepare(waiting, '1')).rejects.toThrow(/^protocol\.pq_address_waiting:/);
    const leftNow = await left();
    await expect(prepare(usable, usdcOfWei(weiOfUsdc(leftNow)! + 10n ** 8n))).rejects.toThrow(
      /^protocol\.pq_withdraw_over_limit:.*USDC left/,
    );
    for (const amount of ['0', '-1', '1.123456789'])
      await expect(prepare(usable, amount)).rejects.toThrow(/^protocol\.pq_withdraw_amount:/);
  }, 120_000);

  it('the account itself refuses a stranger’s signature, a changed amount or address, and more than is left today; nothing is sent', async () => {
    const before = await left();
    const signed = await prepare(usable, '5');
    const good = sign(signed.digest, MAIN);
    const count = sent.length;
    await expect(
      send({ to: usable, amount: '5', deadline: signed.deadline, by: 'main', signature: sign(signed.digest, STRANGER) }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    // Signed for 5: the relayer cannot make it 6, or send it to another listed address, or have the backup key claim it.
    await expect(send({ to: usable, amount: '6', deadline: signed.deadline, by: 'main', signature: good })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    await expect(send({ to: usable, amount: '5', deadline: signed.deadline, by: 'backup', signature: good })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    // To an address not listed, and to one still waiting: refused by the account before it reads the signature.
    await expect(send({ to: someAddress(), amount: '5', deadline: signed.deadline, by: 'main', signature: good })).rejects.toThrow(
      /^protocol\.pq_address_not_listed:/,
    );
    await expect(send({ to: waiting, amount: '5', deadline: signed.deadline, by: 'main', signature: good })).rejects.toThrow(
      /^protocol\.pq_address_waiting:/,
    );
    expect(sent).toHaveLength(count);
    expect(await left()).toBe(before);

    // Two withdrawals signed while the day had room for both alone: the first goes, the second is over the limit.
    const room = weiOfUsdc(before)!;
    const most = usdcOfWei(room);
    const all = await prepare(usable, most);
    const allSig = sign(all.digest, MAIN);
    const small = await prepare(usable, '1');
    // `small` names the same nonce as `all`; sending `all` first spends it, so `small` is refused by the limit first.
    await send({ to: usable, amount: most, deadline: all.deadline, by: 'main', signature: allSig });
    expect(await left()).toBe('0');
    const after = sent.length;
    await expect(
      send({ to: usable, amount: '1', deadline: small.deadline, by: 'main', signature: sign(small.digest, MAIN) }),
    ).rejects.toThrow(/^protocol\.pq_withdraw_over_limit:.*\b0 USDC left/);
    expect(sent).toHaveLength(after);
  }, 360_000);
});
