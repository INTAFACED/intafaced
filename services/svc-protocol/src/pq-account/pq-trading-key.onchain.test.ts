import { beforeAll, describe, expect, it } from 'vitest';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, encodeAbiParameters, getAddress, hexToBytes, keccak256, parseAbiItem, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadArtifact, type ArtifactName } from '../chain/artifacts.js';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients, type DevChainClients } from '../../scripts/dev-chain.js';
import {
  approvePqTradingKey,
  readPqAccount,
  tradingKeyToSign,
  turnOnPqAccount,
  turnOnTypedData,
  type PqAccountChain,
  type PqAccountSetting,
} from './pq-account.js';

/** The day's cap on relayer sends is its own test (relay-cap.router.test.ts); here every send is allowed. */
const uncapped = async () => undefined;

// A trading key's approval (J-wallet-27 #4) against the real contracts and the real SLH-DSA verifier: only a post-quantum
// signature from one of the account's two keys, over this key, its name, this chain, this account, the next nonce and an
// unexpired deadline, makes the account tell the venue (CoreWriter action 9); a signature is good once.
const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC at ${rpcUrl}`);

const CORE_WRITER: Address = '0x3333333333333333333333333333333333333333';
const RAW_ACTION = parseAbiItem('event RawAction(address indexed user, bytes data)');
const pqKey = (seedByte: number) => slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(seedByte));
const MAIN = pqKey(1);
const BACKUP = pqKey(2);
const STRANGER = pqKey(3);
const sign = (digest: string, key: { secretKey: Uint8Array }) =>
  bytesToHex(slh_dsa_sha2_128s.sign(hexToBytes(digest as Hex), key.secretKey));

describe.skipIf(!reachable)('PqAccount.approveTradingKey on chain (J-wallet-27 #4)', () => {
  let clients: DevChainClients;
  let chain: PqAccountChain;
  let setting: PqAccountSetting;
  let chainId: number;
  let account: Address;
  let sent: unknown[];
  const relayer = async (_url: string, body: unknown) => {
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
  const chainNow = async () => new Date(Number((await clients.publicClient.getBlock()).timestamp) * 1000);
  const deploy = async (name: ArtifactName, args: unknown[]) => {
    const { abi, bytecode } = loadArtifact(name);
    const hash = await clients.walletClient.deployContract({
      abi,
      bytecode,
      args,
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
    });
    return (await clients.publicClient.waitForTransactionReceipt({ hash })).contractAddress!;
  };
  const prepare = async (key: Address, hours = 8) =>
    tradingKeyToSign({
      chain,
      chainId,
      account,
      key,
      validUntil: String((await chainNow()).getTime() + hours * 3_600_000),
      now: await chainNow(),
    });
  const approve = (input: Parameters<typeof approvePqTradingKey>[2]) =>
    approvePqTradingKey({ chain, setting, take: uncapped, post: relayer }, account, input);

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    chain = clients.publicClient;
    chainId = await clients.publicClient.getChainId();
    const writer = loadArtifact('TestCoreWriter');
    await clients.publicClient.request({ method: 'anvil_setCode', params: [CORE_WRITER, writer.deployedBytecode] } as never);
    const verifier = await deploy('PqSignatureVerifier', []);
    setting = {
      factory: await deploy('PqAccountFactory', [verifier, 60n, 50n * 10n ** 8n, await deploy('TestToken', ['TEST USD', 'TESTUSD', 6]), 6]),
      relayUrl: 'http://relayer.invalid',
      relaySendsPerDay: 1000,
    };
    sent = [];
    const owner = privateKeyToAccount(generatePrivateKey());
    const keys = { mainKey: bytesToHex(MAIN.publicKey), backupKey: bytesToHex(BACKUP.publicKey) };
    const { typedData, deadline } = turnOnTypedData({ setting, chainId, owner: owner.address, keys, now: await chainNow() });
    const signature = await owner.signTypedData<Record<string, unknown>, string>(typedData);
    await turnOnPqAccount({ chain, setting, take: uncapped, post: relayer }, owner.address, { ...keys, deadline, signature });
    account = getAddress((await readPqAccount(chain, setting.factory, owner.address))!.address);
  }, 120_000);

  it('approves the key the main passkey signed for: the venue is told (CoreWriter action 9) under the signed name', async () => {
    const key = privateKeyToAccount(generatePrivateKey()).address;
    const signed = await prepare(key);
    // The digest is what the signing page recomputes before it signs: the account's own, over every field shown.
    expect(signed.digest).toBe(
      keccak256(
        encodeAbiParameters(
          [
            { type: 'bytes32' },
            { type: 'uint256' },
            { type: 'address' },
            { type: 'address' },
            { type: 'bytes32' },
            { type: 'uint256' },
            { type: 'uint256' },
          ],
          [
            keccak256(toHex('INTAFACED post-quantum account v1: approve trading key')),
            BigInt(chainId),
            account,
            key,
            keccak256(toHex(signed.name)),
            BigInt(signed.nonce),
            BigInt(signed.deadline),
          ],
        ),
      ),
    );
    expect(signed.name).toMatch(/^pq-trading valid_until \d{13}$/);
    const from = await clients.publicClient.getBlockNumber();
    const approved = await approve({ ...signed, by: 'main', signature: sign(signed.digest, MAIN) });
    expect(approved).toEqual({ account, key, name: signed.name, nonce: signed.nonce });
    const [log] = await clients.publicClient.getLogs({ address: CORE_WRITER, event: RAW_ACTION, fromBlock: from + 1n });
    expect(log?.args.user).toBe(account);
    expect(log?.args.data).toBe(
      `0x01000009${encodeAbiParameters([{ type: 'address' }, { type: 'string' }], [key, signed.name]).slice(2)}`.toLowerCase(),
    );
    // The post-quantum check is about 2M gas: it fits a transaction with room to spare, and a slower HyperEVM block.
    const receipt = await clients.publicClient.getTransactionReceipt({ hash: log!.transactionHash! });
    expect(receipt.gasUsed).toBeLessThan(3_500_000n);
  }, 120_000);

  it('approves with the backup passkey too, and the next key under the same name is the next nonce', async () => {
    const key = privateKeyToAccount(generatePrivateKey()).address;
    const signed = await prepare(key);
    const approved = await approve({ ...signed, by: 'backup', signature: sign(signed.digest, BACKUP) });
    expect(approved.key).toBe(key);
    expect(Number(approved.nonce)).toBeGreaterThan(0);
  }, 120_000);

  it('refuses a signature by another key, the wrong passkey named, a changed name, a used signature and a late one; nothing is sent', async () => {
    const key = privateKeyToAccount(generatePrivateKey()).address;
    const signed = await prepare(key);
    const good = sign(signed.digest, MAIN);
    const count = sent.length;
    await expect(approve({ ...signed, by: 'main', signature: sign(signed.digest, STRANGER) })).rejects.toThrow(/^protocol\.pq_signature:/);
    await expect(approve({ ...signed, by: 'backup', signature: good })).rejects.toThrow(/^protocol\.pq_signature:/);
    // A longer approval than the one signed: the name carries the expiry, so it is another message.
    const longer = signed.name.replace(/\d+$/, (ms) => String(Number(ms) + 86_400_000));
    await expect(approve({ ...signed, name: longer, by: 'main', signature: good })).rejects.toThrow(/^protocol\.pq_signature:/);
    // Another key under the same signature.
    const other = privateKeyToAccount(generatePrivateKey()).address;
    await expect(approve({ ...signed, key: other, by: 'main', signature: good })).rejects.toThrow(/^protocol\.pq_signature:/);
    expect(sent).toHaveLength(count);
    // Used once, then never again: the nonce it named is spent.
    await approve({ ...signed, by: 'main', signature: good });
    await expect(approve({ ...signed, by: 'main', signature: good })).rejects.toThrow(/^protocol\.pq_signature:/);
    // Past its deadline: refused by the account's own clock.
    const late = await prepare(privateKeyToAccount(generatePrivateKey()).address);
    const lateSignature = sign(late.digest, MAIN);
    await clients.publicClient.request({ method: 'evm_increaseTime', params: [toHex(16 * 60)] } as never);
    await clients.publicClient.request({ method: 'evm_mine', params: [] } as never);
    const before = sent.length;
    await expect(approve({ ...late, by: 'main', signature: lateSignature })).rejects.toThrow(/^protocol\.pq_account_expired:/);
    expect(sent).toHaveLength(before);
  }, 240_000);

  it('refuses an approval that ends in the past or more than 180 days ahead, before anything is signed', async () => {
    const key = privateKeyToAccount(generatePrivateKey()).address;
    const now = await chainNow();
    await expect(tradingKeyToSign({ chain, chainId, account, key, validUntil: String(now.getTime() - 1), now })).rejects.toThrow(
      /^protocol\.pq_trading_key_expiry:/,
    );
    await expect(
      tradingKeyToSign({ chain, chainId, account, key, validUntil: String(now.getTime() + 181 * 86_400_000), now }),
    ).rejects.toThrow(/^protocol\.pq_trading_key_expiry:/);
  });
});
