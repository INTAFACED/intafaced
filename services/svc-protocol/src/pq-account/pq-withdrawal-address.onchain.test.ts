import { beforeAll, describe, expect, it } from 'vitest';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, encodeAbiParameters, getAddress, hexToBytes, keccak256, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadArtifact, type ArtifactName } from '../chain/artifacts.js';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients, type DevChainClients } from '../../scripts/dev-chain.js';
import {
  readPqAccount,
  readWithdrawalAddresses,
  sendWithdrawalAddress,
  turnOnPqAccount,
  turnOnTypedData,
  withdrawalAddressToSign,
  type PqAccountChain,
  type PqAccountSetting,
  type WithdrawalAddressAction,
} from './pq-account.js';

/** The day's cap on relayer sends is its own test (relay-cap.router.test.ts); here every send is allowed. */
const uncapped = async () => undefined;

// The post-quantum account's withdrawal addresses (J-wallet-27 #5) against the real contracts and the real SLH-DSA
// verifier: an address is added or cancelled only under a post-quantum signature from one of the account's two keys, over
// the action, this chain, this account, the address, the next nonce and an unexpired deadline; a new one is usable only
// once the factory's wait has passed, and can be cancelled before then.
const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC at ${rpcUrl}`);

const CORE_WRITER: Address = '0x3333333333333333333333333333333333333333';
const DELAY = 60n;
const pqKey = (seedByte: number) => slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(seedByte));
const MAIN = pqKey(11);
const BACKUP = pqKey(12);
const STRANGER = pqKey(13);
const sign = (digest: string, key: { secretKey: Uint8Array }) =>
  bytesToHex(slh_dsa_sha2_128s.sign(hexToBytes(digest as Hex), key.secretKey));
const someAddress = () => privateKeyToAccount(generatePrivateKey()).address;

describe.skipIf(!reachable)('PqAccount withdrawal addresses on chain (J-wallet-27 #5)', () => {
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
  const prepare = (action: WithdrawalAddressAction, to: Address) => withdrawalAddressToSign({ chain, chainId, account, action, to });
  const send = (input: Parameters<typeof sendWithdrawalAddress>[2]) =>
    sendWithdrawalAddress({ chain, setting, take: uncapped, post: relayer }, account, input);
  const listed = async () => (await readWithdrawalAddresses(chain, account)).addresses;
  const chainSeconds = async () => (await clients.publicClient.getBlock()).timestamp;

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    chain = clients.publicClient;
    chainId = await clients.publicClient.getChainId();
    const writer = loadArtifact('TestCoreWriter');
    await clients.publicClient.request({ method: 'anvil_setCode', params: [CORE_WRITER, writer.deployedBytecode] } as never);
    const verifier = await deploy('PqSignatureVerifier', []);
    setting = {
      factory: await deploy('PqAccountFactory', [
        verifier,
        DELAY,
        50n * 10n ** 8n,
        await deploy('TestToken', ['TEST USD', 'TESTUSD', 6]),
        6,
      ]),
      relayUrl: 'http://relayer.invalid',
      relaySendsPerDay: 1000,
    };
    sent = [];
    const owner = privateKeyToAccount(generatePrivateKey());
    const keys = { mainKey: bytesToHex(MAIN.publicKey), backupKey: bytesToHex(BACKUP.publicKey) };
    const now = new Date(Number(await chainSeconds()) * 1000);
    const { typedData, deadline } = turnOnTypedData({ setting, chainId, owner: owner.address, keys, now });
    const signature = await owner.signTypedData<Record<string, unknown>, string>(typedData);
    await turnOnPqAccount({ chain, setting, take: uncapped, post: relayer }, owner.address, { ...keys, deadline, signature });
    account = getAddress((await readPqAccount(chain, setting.factory, owner.address))!.address);
  }, 120_000);

  it('a factory refuses a wait shorter than a minute', async () => {
    const verifier = await deploy('PqSignatureVerifier', []);
    await expect(
      deploy('PqAccountFactory', [verifier, 59n, 50n * 10n ** 8n, await deploy('TestToken', ['TEST USD', 'TESTUSD', 6]), 6]),
    ).rejects.toThrow();
  }, 120_000);

  it('adds an address under the backup passkey: usable only after the wait, as the chain reports it', async () => {
    const to = someAddress();
    const signed = await prepare('add', to);
    // The digest is what the signing page recomputes before it signs: the account's own, over every field shown.
    expect(signed.digest).toBe(
      keccak256(
        encodeAbiParameters(
          [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
          [
            keccak256(toHex('INTAFACED post-quantum account v1: add withdrawal address')),
            BigInt(chainId),
            account,
            to,
            BigInt(signed.nonce),
            BigInt(signed.deadline),
          ],
        ),
      ),
    );
    expect(signed.delaySeconds).toBe(String(DELAY));
    const after = await send({ action: 'add', to, deadline: signed.deadline, by: 'backup', signature: sign(signed.digest, BACKUP) });
    const entry = after.addresses.find((a) => a.address === to);
    expect(entry).toBeDefined();
    // Usable exactly the wait after the block that added it.
    expect(BigInt(entry!.usableAt) - (await chainSeconds())).toBe(DELAY);
    expect(after.delaySeconds).toBe(String(DELAY));
  }, 120_000);

  it('cancels an address before its wait is over, under the main passkey; it is gone from the list', async () => {
    const to = someAddress();
    const add = await prepare('add', to);
    await send({ action: 'add', to, deadline: add.deadline, by: 'main', signature: sign(add.digest, MAIN) });
    const cancel = await prepare('cancel', to);
    expect(cancel.digest).not.toBe(add.digest);
    const after = await send({ action: 'cancel', to, deadline: cancel.deadline, by: 'main', signature: sign(cancel.digest, MAIN) });
    expect(after.addresses.some((a) => a.address === to)).toBe(false);
    // Off the list, it can be added again: the wait starts over.
    const again = await prepare('add', to);
    await send({ action: 'add', to, deadline: again.deadline, by: 'main', signature: sign(again.digest, MAIN) });
    expect((await listed()).filter((a) => a.address === to)).toHaveLength(1);
  }, 240_000);

  it('refuses a stranger’s signature, an add signature used to cancel, another address, a used one and a late one; nothing changes', async () => {
    const to = someAddress();
    const signed = await prepare('add', to);
    const good = sign(signed.digest, MAIN);
    const count = sent.length;
    const before = await listed();
    await expect(
      send({ action: 'add', to, deadline: signed.deadline, by: 'main', signature: sign(signed.digest, STRANGER) }),
    ).rejects.toThrow(/^protocol\.pq_signature:/);
    await expect(send({ action: 'add', to, deadline: signed.deadline, by: 'backup', signature: good })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    await expect(send({ action: 'add', to: someAddress(), deadline: signed.deadline, by: 'main', signature: good })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    expect(sent).toHaveLength(count);
    expect(await listed()).toEqual(before);
    await send({ action: 'add', to, deadline: signed.deadline, by: 'main', signature: good });
    // The add signature can't cancel it: the action is signed.
    await expect(send({ action: 'cancel', to, deadline: signed.deadline, by: 'main', signature: good })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    // Used once, then never again: refused as already listed, and after a cancel, by the spent nonce.
    await expect(send({ action: 'add', to, deadline: signed.deadline, by: 'main', signature: good })).rejects.toThrow(
      /^protocol\.pq_address_listed:/,
    );
    const cancel = await prepare('cancel', to);
    await send({ action: 'cancel', to, deadline: cancel.deadline, by: 'main', signature: sign(cancel.digest, MAIN) });
    await expect(send({ action: 'add', to, deadline: signed.deadline, by: 'main', signature: good })).rejects.toThrow(
      /^protocol\.pq_signature:/,
    );
    // Past its deadline: refused by the account's own clock.
    const late = await prepare('add', someAddress());
    const lateSignature = sign(late.digest, MAIN);
    await clients.publicClient.request({ method: 'evm_increaseTime', params: [toHex(16 * 60)] } as never);
    await clients.publicClient.request({ method: 'evm_mine', params: [] } as never);
    const sentBefore = sent.length;
    await expect(send({ action: 'add', to: late.to, deadline: late.deadline, by: 'main', signature: lateSignature })).rejects.toThrow(
      /^protocol\.pq_account_expired:/,
    );
    expect(sent).toHaveLength(sentBefore);
  }, 360_000);

  it('refuses before anything is signed: adding a listed address, cancelling one not listed, the zero address and the account itself', async () => {
    const [first] = await listed();
    await expect(prepare('add', first!.address as Address)).rejects.toThrow(/^protocol\.pq_address_listed:/);
    await expect(prepare('cancel', someAddress())).rejects.toThrow(/^protocol\.pq_address_not_listed:/);
    await expect(prepare('add', '0x0000000000000000000000000000000000000000')).rejects.toThrow(/^protocol\.pq_address_invalid:/);
    await expect(prepare('add', account)).rejects.toThrow(/^protocol\.pq_address_invalid:/);
  });
});
