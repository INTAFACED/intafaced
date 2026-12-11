import { beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex, type Address, type Hex } from 'viem';
import { computeAccountAddress, DEFAULT_USER_SALT, minimalProxyInitCode } from './address.js';
import { loadArtifact } from '../chain/artifacts.js';
import {
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  devSuiteClients,
  deployAccountSuite,
  type DevChainClients,
} from '../../scripts/dev-chain.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);

if (!reachable && devChainRequired()) {
  throw new Error(
    `REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}. The CREATE2 cross-check is the one test that ` +
      `proves an address shown to a user is the address the factory will deploy to; it must not be skipped on CI. ` +
      `Start it with: docker compose up -d evm`,
  );
}

const ENTRYPOINT: Address = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';

const OWNERS: Address[] = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x0000000000000000000000000000000000000001',
  '0xffffffffffffffffffffffffffffffffffffffff',
  '0x00000000000000000000000000000000000000ff',
];

const SALTS: Hex[] = [
  DEFAULT_USER_SALT,
  `0x${'11'.repeat(32)}`,
  `0x${'ff'.repeat(32)}`,
  `0x${'00'.repeat(31)}01`,
  keccak256(toHex('intafaced:named-space:trading')),
];

describe.skipIf(!reachable)('CREATE2 — the TypeScript derivation against the deployed factory', () => {
  let factory: Address;
  let implementation: Address;
  let read: (owner: Address, salt: Hex) => Promise<Address>;

  beforeAll(async () => {
    const clients = await devSuiteClients(import.meta.url, rpcUrl);

    const suite = await deployAccountSuite(clients, ENTRYPOINT);
    factory = suite.factory;
    implementation = suite.implementation;

    const abi = loadArtifact('AccountFactory').abi;
    read = async (owner, salt) =>
      (await clients.publicClient.readContract({ address: factory, abi, functionName: 'getAddress', args: [owner, salt] })) as Address;
  }, 60_000);

  it.each(OWNERS.flatMap((owner) => SALTS.map((userSalt) => ({ owner, userSalt }))))(
    'agrees for owner $owner salt $userSalt',
    async ({ owner, userSalt }) => {
      const offChain = computeAccountAddress({ factory, implementation, owner, userSalt });
      const onChain = await read(owner, userSalt);
      expect(offChain.toLowerCase()).toBe(onChain.toLowerCase());
    },
  );
});

describe.skipIf(!reachable)('the predicted address is where the account actually lands', () => {
  let factory: Address;
  let implementation: Address;
  let clients: DevChainClients;

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    const suite = await deployAccountSuite(clients, ENTRYPOINT);
    factory = suite.factory;
    implementation = suite.implementation;
  }, 60_000);

  it('has no code before deployment and the user own account after', async () => {
    const owner: Address = '0x00000000000000000000000000000000000000A1';
    const abi = loadArtifact('AccountFactory').abi;
    const predicted = computeAccountAddress({ factory, implementation, owner, userSalt: DEFAULT_USER_SALT });

    const before = await clients.publicClient.getCode({ address: predicted });
    expect(before ?? '0x').toBe('0x');

    const hash = await clients.walletClient.writeContract({
      address: factory,
      abi,
      functionName: 'createAccount',
      args: [owner, DEFAULT_USER_SALT],
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
    });
    const receipt = await clients.publicClient.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');

    const after = await clients.publicClient.getCode({ address: predicted });
    expect(after, 'the account did not land at the predicted address').toBeDefined();
    expect(after).not.toBe('0x');

    const onChainOwner = await clients.publicClient.readContract({
      address: predicted,
      abi: loadArtifact('SmartAccount').abi,
      functionName: 'owner',
    });
    expect((onChainOwner as string).toLowerCase()).toBe(owner.toLowerCase());
    expect((onChainOwner as string).toLowerCase()).not.toBe(clients.deployer.toLowerCase());
  }, 60_000);

  it('deploys exactly the minimal proxy this repo derives addresses from', async () => {
    const owner = OWNERS[2]!;
    const abi = loadArtifact('AccountFactory').abi;
    const predicted = computeAccountAddress({ factory, implementation, owner, userSalt: DEFAULT_USER_SALT });

    const hash = await clients.walletClient.writeContract({
      address: factory,
      abi,
      functionName: 'createAccount',
      args: [owner, DEFAULT_USER_SALT],
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
    });
    await clients.publicClient.waitForTransactionReceipt({ hash });

    const runtime = (await clients.publicClient.getCode({ address: predicted })) ?? '0x';
    const initCode = minimalProxyInitCode(implementation);
    expect(runtime.toLowerCase()).toBe(`0x${initCode.slice(2 + 20).toLowerCase()}`);
    expect(runtime.toLowerCase()).toContain(implementation.slice(2).toLowerCase());
  }, 60_000);

  it('returns the existing account instead of reverting on a second createAccount', async () => {
    const owner = OWNERS[3]!;
    const abi = loadArtifact('AccountFactory').abi;
    const args = [owner, DEFAULT_USER_SALT] as const;

    for (const _attempt of [1, 2]) {
      const hash = await clients.walletClient.writeContract({
        address: factory,
        abi,
        functionName: 'createAccount',
        args,
        account: clients.walletClient.account!,
        chain: clients.walletClient.chain,
      });
      expect((await clients.publicClient.waitForTransactionReceipt({ hash })).status).toBe('success');
    }

    const isDeployed = await clients.publicClient.readContract({ address: factory, abi, functionName: 'isDeployed', args });
    expect(isDeployed).toBe(true);
  }, 60_000);
});
