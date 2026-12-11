import { beforeAll, describe, expect, it } from 'vitest';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, encodeAbiParameters, getAddress, hexToBytes, keccak256, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadArtifact, type ArtifactName } from '../chain/artifacts.js';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients, type DevChainClients } from '../../scripts/dev-chain.js';
import {
  readPqAccount,
  removePasskeyToSign,
  sendWithdrawalAddress,
  sendRemovePasskey,
  turnOnPqAccount,
  turnOnTypedData,
  withdrawalAddressToSign,
  type PqAccountChain,
  type PqAccountSetting,
} from './pq-account.js';

/** The day's cap on relayer sends is its own test (relay-cap.router.test.ts); here every send is allowed. */
const uncapped = async () => undefined;

// Removing one of the post-quantum account's two passkeys (J-wallet-27 #8) against the real contracts and the real SLH-DSA
// verifier: only the other passkey's signature removes one, over the removed key, which one it is, this chain, this account,
// the next nonce and an unexpired deadline; a removed key signs nothing from then on, so the last key can never go.
const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC at ${rpcUrl}`);

const CORE_WRITER: Address = '0x3333333333333333333333333333333333333333';
const ZERO_KEY = `0x${'0'.repeat(64)}`;
const pqKey = (seedByte: number) => slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(seedByte));
const MAIN = pqKey(21);
const BACKUP = pqKey(22);
const STRANGER = pqKey(23);
const sign = (digest: string, key: { secretKey: Uint8Array }) =>
  bytesToHex(slh_dsa_sha2_128s.sign(hexToBytes(digest as Hex), key.secretKey));
const someAddress = () => privateKeyToAccount(generatePrivateKey()).address;

describe.skipIf(!reachable)('PqAccount passkey removal on chain (J-wallet-27 #8)', () => {
  let clients: DevChainClients;
  let chain: PqAccountChain;
  let setting: PqAccountSetting;
  let chainId: number;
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
  const relay = () => ({ chain, setting, take: uncapped, post: relayer });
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
  const chainSeconds = async () => (await clients.publicClient.getBlock()).timestamp;
  /** A fresh account of a fresh owner, made from MAIN and BACKUP. */
  async function freshAccount(): Promise<Address> {
    const owner = privateKeyToAccount(generatePrivateKey());
    const keys = { mainKey: bytesToHex(MAIN.publicKey), backupKey: bytesToHex(BACKUP.publicKey) };
    const now = new Date(Number(await chainSeconds()) * 1000);
    const { typedData, deadline } = turnOnTypedData({ setting, chainId, owner: owner.address, keys, now });
    const signature = await owner.signTypedData<Record<string, unknown>, string>(typedData);
    await turnOnPqAccount(relay(), owner.address, { ...keys, deadline, signature });
    return getAddress((await readPqAccount(chain, setting.factory, owner.address))!.address);
  }
  const prepare = (account: Address, remove: 'main' | 'backup') => removePasskeyToSign({ chain, chainId, account, remove });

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
  }, 120_000);

  it('the backup passkey removes the first: the key reads as gone, and the first passkey approves nothing from then on', async () => {
    const account = await freshAccount();
    const signed = await prepare(account, 'main');
    expect(signed.key).toBe(bytesToHex(MAIN.publicKey));
    // The digest is what the signing page recomputes before it signs: the account's own, over every field shown.
    expect(signed.digest).toBe(
      keccak256(
        encodeAbiParameters(
          [
            { type: 'bytes32' },
            { type: 'uint256' },
            { type: 'address' },
            { type: 'bytes32' },
            { type: 'bool' },
            { type: 'uint256' },
            { type: 'uint256' },
          ],
          [
            keccak256(toHex('INTAFACED post-quantum account v1: remove passkey')),
            BigInt(chainId),
            account,
            bytesToHex(MAIN.publicKey),
            false,
            BigInt(signed.nonce),
            BigInt(signed.deadline),
          ],
        ),
      ),
    );
    const after = await sendRemovePasskey(relay(), account, {
      remove: 'main',
      deadline: signed.deadline,
      by: 'backup',
      signature: sign(signed.digest, BACKUP),
    });
    expect(after).toEqual({ address: account, mainKey: ZERO_KEY, backupKey: bytesToHex(BACKUP.publicKey) });

    // The first passkey's signature is refused by name; the backup's still works.
    const to = someAddress();
    const add = await withdrawalAddressToSign({ chain, chainId, account, action: 'add', to });
    const count = sent.length;
    await expect(
      sendWithdrawalAddress(relay(), account, { action: 'add', to, deadline: add.deadline, by: 'main', signature: sign(add.digest, MAIN) }),
    ).rejects.toThrow(/^protocol\.pq_passkey_removed:/);
    expect(sent).toHaveLength(count);
    const listed = await sendWithdrawalAddress(relay(), account, {
      action: 'add',
      to,
      deadline: add.deadline,
      by: 'backup',
      signature: sign(add.digest, BACKUP),
    });
    expect(listed.addresses.map((a) => a.address)).toEqual([to]);

    // The last key can't go: neither passkey's removal can be prepared now.
    await expect(prepare(account, 'main')).rejects.toThrow(/^protocol\.pq_passkey_removed:/);
    await expect(prepare(account, 'backup')).rejects.toThrow(/^protocol\.pq_passkey_removed:/);
  }, 360_000);

  it('refuses a passkey signing its own removal, a stranger’s signature, the other key’s removal signed over, a used one and a late one; nothing changes', async () => {
    const account = await freshAccount();
    const both = { address: account, mainKey: bytesToHex(MAIN.publicKey), backupKey: bytesToHex(BACKUP.publicKey) };
    const signed = await prepare(account, 'main');
    const count = sent.length;
    // Its own removal: refused before anything is sent, whichever key signed.
    await expect(
      sendRemovePasskey(relay(), account, { remove: 'main', deadline: signed.deadline, by: 'main', signature: sign(signed.digest, MAIN) }),
    ).rejects.toThrow(/^protocol\.pq_passkey_self:/);
    // A stranger's, and the first passkey's own signature handed in as the backup's: not the backup's.
    await expect(
      sendRemovePasskey(relay(), account, {
        remove: 'main',
        deadline: signed.deadline,
        by: 'backup',
        signature: sign(signed.digest, STRANGER),
      }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    await expect(
      sendRemovePasskey(relay(), account, {
        remove: 'main',
        deadline: signed.deadline,
        by: 'backup',
        signature: sign(signed.digest, MAIN),
      }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    // The backup's signature over removing the first can't remove the backup: which key is signed.
    const good = sign(signed.digest, BACKUP);
    await expect(
      sendRemovePasskey(relay(), account, { remove: 'backup', deadline: signed.deadline, by: 'main', signature: good }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    expect(sent).toHaveLength(count);
    expect(await readPqAccount(chain, setting.factory, (await ownerOf(account)) as Address)).toEqual(both);

    // Past its deadline: refused by the account's own clock, and nothing is sent.
    await clients.publicClient.request({ method: 'evm_increaseTime', params: [toHex(16 * 60)] } as never);
    await clients.publicClient.request({ method: 'evm_mine', params: [] } as never);
    await expect(
      sendRemovePasskey(relay(), account, { remove: 'main', deadline: signed.deadline, by: 'backup', signature: good }),
    ).rejects.toThrow(/^protocol\.pq_account_expired:/);
    expect(sent).toHaveLength(count);

    // The first passkey removes the backup: either may go, by the other's hand. Used once, never again.
    const backup = await prepare(account, 'backup');
    const byMain = sign(backup.digest, MAIN);
    const after = await sendRemovePasskey(relay(), account, { remove: 'backup', deadline: backup.deadline, by: 'main', signature: byMain });
    expect(after).toEqual({ ...both, backupKey: ZERO_KEY });
    await expect(
      sendRemovePasskey(relay(), account, { remove: 'backup', deadline: backup.deadline, by: 'main', signature: byMain }),
    ).rejects.toThrow(/^protocol\.pq_passkey_removed:/);
  }, 360_000);

  /** The account's owner, as the account itself records it. */
  async function ownerOf(account: Address) {
    return chain.readContract({
      address: account,
      abi: [{ type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }],
      functionName: 'owner',
    });
  }
});
