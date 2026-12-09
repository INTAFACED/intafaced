import { beforeAll, describe, expect, it } from 'vitest';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import {
  bytesToHex,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  keccak256,
  parseAbi,
  parseAbiItem,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadArtifact, type ArtifactName } from '../chain/artifacts.js';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients, type DevChainClients } from '../../scripts/dev-chain.js';
import {
  moveToEvmToSign,
  readPqAccount,
  readWithdrawalAddresses,
  sendMoveToEvm,
  sendPqWithdrawal,
  sendWithdrawalAddress,
  turnOnPqAccount,
  turnOnTypedData,
  withdrawalAddressToSign,
  withdrawToSign,
  type PqAccountChain,
  type PqAccountSetting,
} from './pq-account.js';

/** The day's cap on relayer sends is its own test (relay-cap.router.test.ts); here every send is allowed. */
const uncapped = async () => undefined;

// The post-quantum account's HyperEVM side (J-wallet-27 #9) against the real contracts and the real SLH-DSA verifier. Money
// reaches it only from the account's own venue account, as a spot send to the USDC system address under a post-quantum
// signature over the amount; it leaves only to a listed address whose wait is over, within the same day's limit as the
// venue account, under a post-quantum signature over the address and the amount. The HyperEVM token here is a TEST token
// of 6 decimals, as the stack's TEST USD; what HyperCore credits it with is stood in for by minting it to the account.
const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC at ${rpcUrl}`);

const CORE_WRITER: Address = '0x3333333333333333333333333333333333333333';
const USDC_SYSTEM_ADDRESS: Address = '0x2000000000000000000000000000000000000000';
const RAW_ACTION = parseAbiItem('event RawAction(address indexed user, bytes data)');
const TOKEN_ABI = parseAbi(['function mint(address to, uint256 amount)', 'function balanceOf(address owner) view returns (uint256)']);
const DELAY = 60n;
/** TEST: 50 USDC a day, in the venue's 8-decimal wei. */
const DAY_LIMIT = 50n * 10n ** 8n;
/** One TEST USD in its own 6-decimal units. */
const USD = 10n ** 6n;
const pqKey = (seedByte: number) => slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(seedByte));
const MAIN = pqKey(31);
const BACKUP = pqKey(32);
const STRANGER = pqKey(33);
const sign = (digest: string, key: { secretKey: Uint8Array }) =>
  bytesToHex(slh_dsa_sha2_128s.sign(hexToBytes(digest as Hex), key.secretKey));
const someAddress = () => privateKeyToAccount(generatePrivateKey()).address;

describe.skipIf(!reachable)('PqAccount HyperEVM side on chain (J-wallet-27 #9)', () => {
  let clients: DevChainClients;
  let chain: PqAccountChain;
  let setting: PqAccountSetting;
  let chainId: number;
  let account: Address;
  let token: Address;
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
  const read = () => readWithdrawalAddresses(chain, account);
  const holds = (who: Address) => chain.readContract({ address: token, abi: TOKEN_ABI, functionName: 'balanceOf', args: [who] });
  /** TEST: what HyperCore credits the account's HyperEVM side with, stood in for by minting it there. */
  const credit = async (units: bigint) => {
    const hash = await clients.walletClient.writeContract({
      address: token,
      abi: TOKEN_ABI,
      functionName: 'mint',
      args: [account, units],
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
    });
    await clients.publicClient.waitForTransactionReceipt({ hash });
  };
  const evmPrepare = (to: Address, amount: string) => withdrawToSign({ chain, chainId, account, to, amount, from: 'evm' });
  const evmSend = (input: Omit<Parameters<typeof sendPqWithdrawal>[2], 'from'>) =>
    sendPqWithdrawal(deps(), account, { ...input, from: 'evm' });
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
    token = await deploy('TestToken', ['TEST USD', 'TESTUSD', 6]);
    setting = {
      factory: await deploy('PqAccountFactory', [verifier, DELAY, DAY_LIMIT, token, 6]),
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

  it('a factory refuses a blank HyperEVM token, or one with more decimals than the venue’s 8', async () => {
    const verifier = await deploy('PqSignatureVerifier', []);
    const zero = '0x0000000000000000000000000000000000000000';
    await expect(deploy('PqAccountFactory', [verifier, DELAY, DAY_LIMIT, zero, 6])).rejects.toThrow();
    await expect(deploy('PqAccountFactory', [verifier, DELAY, DAY_LIMIT, token, 9])).rejects.toThrow();
    // The same arguments with a real token and 8 or fewer decimals make one: the refusals above are the token's.
    expect(await deploy('PqAccountFactory', [verifier, DELAY, DAY_LIMIT, token, 8])).toMatch(/^0x[0-9a-fA-F]{40}$/);
  }, 120_000);

  it('moves 10 USDC to the HyperEVM side under the backup passkey: one spot send to the USDC system address, outside the day’s limit', async () => {
    const before = await read();
    expect(before.evmBalance).toBe('0');
    const signed = await moveToEvmToSign({ chain, chainId, account, amount: '10' });
    expect(signed).toMatchObject({ account, amount: '10', amountWei: '1000000000' });
    // The digest is what the signing page recomputes before it signs: the account's own, over every field shown.
    expect(signed.digest).toBe(
      keccak256(
        encodeAbiParameters(
          [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint64' }, { type: 'uint256' }, { type: 'uint256' }],
          [
            keccak256(toHex('INTAFACED post-quantum account v1: move to HyperEVM')),
            BigInt(chainId),
            account,
            1_000_000_000n,
            BigInt(signed.nonce),
            BigInt(signed.deadline),
          ],
        ),
      ),
    );
    const signature = sign(signed.digest, BACKUP);
    const done = await sendMoveToEvm(deps(), account, { amount: '10', deadline: signed.deadline, by: 'backup', signature });
    expect(done).toMatchObject({ account, amount: '10', nonce: signed.nonce });

    // What the account asked the venue for: CoreWriter action 6 (spot send) of USDC (token 0), 10 in 8-decimal wei, to the
    // USDC system address, logged under the account itself.
    const receipt = await clients.publicClient.getTransactionReceipt({ hash: done.txHash as Hex });
    const actions = (await clients.publicClient.getLogs({ address: CORE_WRITER, event: RAW_ACTION, blockHash: receipt.blockHash })).filter(
      (l) => l.transactionHash === receipt.transactionHash,
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]!.args.user?.toLowerCase()).toBe(account.toLowerCase());
    const data = actions[0]!.args.data!;
    expect(data.slice(0, 10)).toBe('0x01000006');
    expect(decodeAbiParameters([{ type: 'address' }, { type: 'uint64' }, { type: 'uint64' }], `0x${data.slice(10)}`)).toEqual([
      USDC_SYSTEM_ADDRESS,
      0n,
      1_000_000_000n,
    ]);
    // The money stays the person's: the day's limit is untouched.
    expect((await read()).leftToday).toBe(before.leftToday);

    // The same signature again: the nonce is spent, so nothing more is asked of the venue.
    const count = sent.length;
    await expect(sendMoveToEvm(deps(), account, { amount: '10', deadline: signed.deadline, by: 'backup', signature })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    expect(sent).toHaveLength(count);
  }, 240_000);

  it('refuses a move the HyperEVM token can’t carry whole, or a stranger’s signature, before anything moves', async () => {
    // 1 wei of the venue's 8 decimals is a hundredth of the 6-decimal token's smallest unit.
    await expect(moveToEvmToSign({ chain, chainId, account, amount: '0.00000001' })).rejects.toThrow(
      /^protocol\.pq_evm_units:.*6 decimals/,
    );
    await expect(moveToEvmToSign({ chain, chainId, account, amount: '0' })).rejects.toThrow(/^protocol\.pq_withdraw_amount:/);
    const signed = await moveToEvmToSign({ chain, chainId, account, amount: '1' });
    const count = sent.length;
    await expect(
      sendMoveToEvm(deps(), account, { amount: '1', deadline: signed.deadline, by: 'main', signature: sign(signed.digest, STRANGER) }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    expect(sent).toHaveLength(count);
  }, 120_000);

  it('withdraws 10 USDC from the HyperEVM side to a waited address: the token moves in that transaction and the day’s limit falls by 10', async () => {
    await credit(10n * USD);
    const before = await read();
    expect(before.evmBalance).toBe('10');
    const signed = await evmPrepare(usable, '10');
    expect(signed).toMatchObject({ from: 'evm', to: usable, amount: '10', amountWei: '1000000000', leftToday: before.leftToday });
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
            keccak256(toHex('INTAFACED post-quantum account v1: withdraw from HyperEVM')),
            BigInt(chainId),
            account,
            usable,
            1_000_000_000n,
            BigInt(signed.nonce),
            BigInt(signed.deadline),
          ],
        ),
      ),
    );
    // A signature over the venue withdrawal of the same address and amount is not one over this: the actions differ.
    const venue = await withdrawToSign({ chain, chainId, account, to: usable, amount: '10' });
    expect(venue.digest).not.toBe(signed.digest);
    const count = sent.length;
    await expect(
      evmSend({ to: usable, amount: '10', deadline: venue.deadline, by: 'main', signature: sign(venue.digest, MAIN) }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    expect(sent).toHaveLength(count);

    const done = await evmSend({ to: usable, amount: '10', deadline: signed.deadline, by: 'main', signature: sign(signed.digest, MAIN) });
    expect(done).toMatchObject({ account, from: 'evm', to: usable, amount: '10', nonce: signed.nonce });
    expect(await holds(usable)).toBe(10n * USD);
    expect(await holds(account)).toBe(0n);
    const after = await read();
    expect(after.evmBalance).toBe('0');
    expect(Number(after.leftToday)).toBe(Number(before.leftToday) - 10);
    // Nothing went through the venue: the HyperEVM side's send is the token's own transfer.
    const receipt = await clients.publicClient.getTransactionReceipt({ hash: done.txHash as Hex });
    const actions = (await clients.publicClient.getLogs({ address: CORE_WRITER, event: RAW_ACTION, blockHash: receipt.blockHash })).filter(
      (l) => l.transactionHash === receipt.transactionHash,
    );
    expect(actions).toHaveLength(0);
  }, 240_000);

  it('refuses a HyperEVM withdrawal to an address not listed or still waiting, over the day’s limit, more than it holds, or not whole units', async () => {
    await credit(5n * USD);
    await expect(evmPrepare(someAddress(), '1')).rejects.toThrow(/^protocol\.pq_address_not_listed:/);
    await expect(evmPrepare(waiting, '1')).rejects.toThrow(/^protocol\.pq_address_waiting:/);
    await expect(evmPrepare(usable, '6')).rejects.toThrow(/^protocol\.pq_evm_short:.*\b5 USDC/);
    await expect(evmPrepare(usable, '0.00000001')).rejects.toThrow(/^protocol\.pq_evm_units:/);
    const left = (await read()).leftToday;
    await credit(100n * USD);
    await expect(evmPrepare(usable, String(Number(left) + 1))).rejects.toThrow(/^protocol\.pq_withdraw_over_limit:/);

    // A stranger's signature over a send it could make: the account refuses it, and nothing moves.
    const signed = await evmPrepare(usable, '5');
    const count = sent.length;
    await expect(
      evmSend({ to: usable, amount: '5', deadline: signed.deadline, by: 'main', signature: sign(signed.digest, STRANGER) }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    expect(sent).toHaveLength(count);
    expect((await read()).leftToday).toBe(left);
  }, 240_000);
});
