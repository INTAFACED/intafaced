import { beforeAll, describe, expect, it } from 'vitest';
import { getAddress, hexToSignature, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients, type DevChainClients } from '../../scripts/dev-chain.js';
import { readPqAccount, turnOnPqAccount, turnOnTypedData, type PqAccountChain, type PqAccountSetting } from './pq-account.js';

/** The day's cap on relayer sends is its own test (relay-cap.router.test.ts); here every send is allowed. */
const uncapped = async () => undefined;

// The post-quantum account's turn-on (J-wallet-27 #2) against the real contract: only the wallet's own signature over both
// keys makes its account, once, and nothing can be made without a backup key.
const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC at ${rpcUrl}`);

const MAIN = `0x${'a1'.repeat(32)}` as Hex;
const BACKUP = `0x${'b2'.repeat(32)}` as Hex;

describe.skipIf(!reachable)('PqAccountFactory on chain (J-wallet-27)', () => {
  let clients: DevChainClients;
  let chain: PqAccountChain;
  let setting: PqAccountSetting;
  let chainId: number;
  let sent: unknown[];
  const person = () => privateKeyToAccount(generatePrivateKey());
  type Person = ReturnType<typeof person>;

  /** The relayer: sends exactly what it is handed, and nothing else. */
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
  async function signed(owner: Person, signer: Person = owner, at?: Date) {
    const keys = { mainKey: MAIN, backupKey: BACKUP };
    const { typedData, deadline } = turnOnTypedData({
      setting,
      chainId,
      owner: owner.address,
      keys,
      now: at ?? (await chainNow()),
    });
    const signature = await signer.signTypedData<Record<string, unknown>, string>(typedData);
    return { ...keys, deadline, signature };
  }
  const turnOn = (owner: Person, input: Awaited<ReturnType<typeof signed>>) =>
    turnOnPqAccount({ chain, setting, take: uncapped, post: relayer }, owner.address, input);

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    chain = clients.publicClient;
    chainId = await clients.publicClient.getChainId();
    const deploy = async (name: 'PqSignatureVerifier' | 'PqAccountFactory' | 'TestToken', args: unknown[]) => {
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
    setting = {
      factory: await deploy('PqAccountFactory', [
        await deploy('PqSignatureVerifier', []),
        60n,
        50n * 10n ** 8n,
        await deploy('TestToken', ['TEST USD', 'TESTUSD', 6]),
        6,
      ]),
      relayUrl: 'http://relayer.invalid',
      relaySendsPerDay: 1000,
    };
    sent = [];
  });

  it('makes the wallet’s account from its own signature, and a second turn-on gives the same one and sends nothing', async () => {
    const owner = person();
    expect(await readPqAccount(chain, setting.factory, owner.address)).toBeNull();
    const made = await turnOn(owner, await signed(owner));
    expect(made).toEqual({ address: getAddress(made.address), mainKey: MAIN, backupKey: BACKUP });
    const count = sent.length;
    expect(await turnOn(owner, await signed(owner))).toEqual(made);
    expect(sent).toHaveLength(count);
  });

  it('refuses another wallet’s signature, an expired one, and changed keys; nothing is sent', async () => {
    const owner = person();
    const count = sent.length;
    await expect(turnOn(owner, await signed(owner, person()))).rejects.toThrow(/^protocol\.pq_account_signature:/);
    await expect(turnOn(owner, await signed(owner, owner, new Date(0)))).rejects.toThrow(/^protocol\.pq_account_expired:/);
    await expect(turnOn(owner, { ...(await signed(owner)), mainKey: `0x${'c3'.repeat(32)}` })).rejects.toThrow(
      /^protocol\.pq_account_signature:/,
    );
    // The contract refuses it too: one key standing for both passkeys is no backup.
    await expect(turnOn(owner, { ...(await signed(owner)), backupKey: MAIN })).rejects.toThrow(/^protocol\.pq_account_no_backup:/);
    expect(sent).toHaveLength(count);
    expect(await readPqAccount(chain, setting.factory, owner.address)).toBeNull();
  });

  it('a signature used once on the chain is refused there the second time, whoever sends it', async () => {
    const owner = person();
    const input = await signed(owner);
    await turnOn(owner, input);
    const { r, s, yParity } = hexToSignature(input.signature);
    await expect(
      clients.publicClient.simulateContract({
        address: setting.factory,
        abi: loadArtifact('PqAccountFactory').abi,
        functionName: 'turnOn',
        args: [owner.address, MAIN, BACKUP, BigInt(input.deadline), r, s, yParity + 27],
      }),
    ).rejects.toThrow(/AlreadyOn/);
  });

  it('says so when the relayer is down, or the chain has not reported the account yet', async () => {
    const owner = person();
    const input = await signed(owner);
    const hash = `0x${'00'.repeat(32)}`;
    const down = async () => Promise.reject(new Error('down'));
    await expect(turnOnPqAccount({ chain, setting, take: uncapped, post: down }, owner.address, input)).rejects.toThrow(
      /^protocol\.pq_account_relay_down:/,
    );
    const unseen: PqAccountChain = { ...chain, waitForTransactionReceipt: async () => Promise.reject(new Error('not mined')) };
    const post = async () => ({ status: 200, body: { hash } });
    await expect(turnOnPqAccount({ chain: unseen, setting, take: uncapped, post }, owner.address, input)).rejects.toThrow(
      /^protocol\.pq_account_pending:/,
    );
  });
});
