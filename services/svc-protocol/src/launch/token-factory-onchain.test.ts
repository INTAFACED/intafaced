import { beforeAll, describe, expect, it } from 'vitest';
import { decodeEventLog, keccak256, toHex, type Address, type Hex } from 'viem';
import { computeTokenAddress, DEFAULT_TOKEN_SALT, templateArtifact, tokenInitCode } from './address.js';
import { parseTokenParams, type TokenParams } from './params.js';
import { deployedCodeMatches, loadArtifact } from '../chain/artifacts.js';
import {
  deployTokenFactory,
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  devSuiteClients,
  type DevChainClients,
} from '../../scripts/dev-chain.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);

if (!reachable && devChainRequired()) {
  throw new Error(
    `REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}. This suite is what proves a launched token lands at ` +
      `the address a creator was shown, holding the code they were promised; it must not be skipped on CI. ` +
      `Start it with: docker compose up -d evm`,
  );
}

const CREATORS: Address[] = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x0000000000000000000000000000000000000001',
  '0xffffffffffffffffffffffffffffffffffffffff',
];

const SALTS: Hex[] = [DEFAULT_TOKEN_SALT, `0x${'11'.repeat(32)}`, `0x${'ff'.repeat(32)}`, keccak256(toHex('intafaced:launch:v1'))];

const PARAM_SETS: TokenParams[] = [
  parseTokenParams({ name: 'Sovereign One', symbol: 'SOV', decimals: 18, totalSupply: '1000000', recipient: CREATORS[0]! }),
  parseTokenParams({ name: 'Zero Decimals', symbol: 'ZED', decimals: 0, totalSupply: '21000000', recipient: CREATORS[1]! }),
  parseTokenParams({ name: 'Fractional', symbol: 'FRAC', decimals: 6, totalSupply: '1234.567891', recipient: CREATORS[0]! }),
  parseTokenParams({ name: 'Ünïcödé Tökén 通貨', symbol: 'ÜNÏ', decimals: 8, totalSupply: '500', recipient: CREATORS[2]! }),
  parseTokenParams({
    name: 'At The Ceiling',
    symbol: 'CEIL',
    decimals: 18,
    totalSupply: '99999999999999999999',
    recipient: CREATORS[3]!,
  }),
];

describe.skipIf(!reachable)('CREATE2 — the TypeScript derivation against the deployed TokenFactory', () => {
  let factory: Address;
  let clients: DevChainClients;
  let abi: ReturnType<typeof loadArtifact>['abi'];

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    ({ factory } = await deployTokenFactory(clients));
    abi = loadArtifact('TokenFactory').abi;
  }, 60_000);

  const read = async (creator: Address, salt: Hex, params: TokenParams): Promise<Address> =>
    (await clients.publicClient.readContract({
      address: factory,
      abi,
      functionName: 'getAddress',
      args: [creator, salt, params],
    })) as Address;

  it.each(CREATORS.flatMap((creator, i) => SALTS.map((userSalt) => ({ creator, userSalt, params: PARAM_SETS[i % PARAM_SETS.length]! }))))(
    'agrees for creator $creator salt $userSalt',
    async ({ creator, userSalt, params }) => {
      const offChain = computeTokenAddress({ factory, creator, userSalt, params });
      const onChain = await read(creator, userSalt, params);
      expect(offChain.toLowerCase()).toBe(onChain.toLowerCase());
    },
  );

  it.each(PARAM_SETS)('builds the same init code as the factory for $symbol', async (params) => {
    const onChain = (await clients.publicClient.readContract({
      address: factory,
      abi,
      functionName: 'initCode',
      args: [params],
    })) as Hex;
    expect(tokenInitCode(params).toLowerCase()).toBe(onChain.toLowerCase());
  });

  it('binds the creator into the salt — two creators never share an address', async () => {
    const params = PARAM_SETS[0]!;
    const a = await read(CREATORS[0]!, DEFAULT_TOKEN_SALT, params);
    const b = await read(CREATORS[1]!, DEFAULT_TOKEN_SALT, params);
    expect(a.toLowerCase()).not.toBe(b.toLowerCase());
  });

  it('gives a different address for every parameter set', async () => {
    const addresses = await Promise.all(
      PARAM_SETS.map(async (params) => (await read(CREATORS[0]!, DEFAULT_TOKEN_SALT, params)).toLowerCase()),
    );
    expect(new Set(addresses).size).toBe(PARAM_SETS.length);
  });

  it('gives one creator a distinct address per userSalt', async () => {
    const params = PARAM_SETS[0]!;
    const addresses = await Promise.all(SALTS.map(async (salt) => (await read(CREATORS[0]!, salt, params)).toLowerCase()));
    expect(new Set(addresses).size).toBe(SALTS.length);
  });
});

describe.skipIf(!reachable)('the predicted address is where the token actually lands', () => {
  let factory: Address;
  let clients: DevChainClients;
  let abi: ReturnType<typeof loadArtifact>['abi'];
  const tokenAbi = loadArtifact('SovereignToken').abi;

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    ({ factory } = await deployTokenFactory(clients));
    abi = loadArtifact('TokenFactory').abi;
  }, 60_000);

  const launch = async (userSalt: Hex, params: TokenParams) => {
    const hash = await clients.walletClient.writeContract({
      address: factory,
      abi,
      functionName: 'createToken',
      args: [userSalt, params],
      account: clients.walletClient.account!,
      chain: clients.walletClient.chain,
    });
    return clients.publicClient.waitForTransactionReceipt({ hash });
  };

  it('has no code before deployment and the exact compiled template after', async () => {
    const creator = clients.deployer;
    const params = parseTokenParams({
      name: 'Landing Check',
      symbol: 'LAND',
      decimals: 18,
      totalSupply: '1000000',
      recipient: '0x00000000000000000000000000000000000000a1',
    });
    const userSalt = keccak256(toHex('landing-check'));
    const predicted = computeTokenAddress({ factory, creator, userSalt, params });

    const before = await clients.publicClient.getCode({ address: predicted });
    expect(before ?? '0x').toBe('0x');

    const receipt = await launch(userSalt, params);
    expect(receipt.status).toBe('success');

    const after = await clients.publicClient.getCode({ address: predicted });
    expect(after, 'the token did not land at the predicted address').toBeDefined();
    expect(after).not.toBe('0x');

    expect(deployedCodeMatches(templateArtifact(), after)).toBe(true);

    expect(after!.toLowerCase()).not.toBe(templateArtifact().deployedBytecode.toLowerCase());
    expect(Object.keys(templateArtifact().immutableReferences ?? {}).length, 'the template lost its immutables').toBe(3);
  }, 60_000);

  it('does not match a different contract deployed on the same chain', async () => {
    const factoryRuntime = await clients.publicClient.getCode({ address: factory });
    expect(factoryRuntime).toBeDefined();
    expect(deployedCodeMatches(templateArtifact(), factoryRuntime)).toBe(false);
    expect(deployedCodeMatches(templateArtifact(), '0x')).toBe(false);
    expect(deployedCodeMatches(templateArtifact(), null)).toBe(false);
  }, 60_000);

  it('mints the entire supply to the recipient, and nothing to the creator', async () => {
    const creator = clients.deployer;
    const recipient: Address = '0x00000000000000000000000000000000000000b2';
    const params = parseTokenParams({
      name: 'Supply Check',
      symbol: 'SUP',
      decimals: 6,
      totalSupply: '1234.567891',
      recipient,
    });
    const userSalt = keccak256(toHex('supply-check'));
    const token = computeTokenAddress({ factory, creator, userSalt, params });

    await launch(userSalt, params);

    const read = async (functionName: string, args: readonly unknown[] = []) =>
      clients.publicClient.readContract({ address: token, abi: tokenAbi, functionName, args });

    expect(await read('totalSupply')).toBe(1_234_567_891n);
    expect(await read('balanceOf', [recipient])).toBe(1_234_567_891n);
    expect(await read('balanceOf', [creator]), 'the creator paid gas and must hold nothing').toBe(0n);
    expect(await read('initialHolder')).toBe(recipient);
    expect(await read('name')).toBe('Supply Check');
    expect(await read('symbol')).toBe('SUP');
    expect(await read('decimals')).toBe(6);
  }, 60_000);

  it('deploys bytecode containing no mint, owner, pause or upgrade selector', async () => {
    const creator = clients.deployer;
    const params = parseTokenParams({
      name: 'Authority Check',
      symbol: 'AUTH',
      decimals: 18,
      totalSupply: '1',
      recipient: creator,
    });
    const userSalt = keccak256(toHex('authority-check'));
    const token = computeTokenAddress({ factory, creator, userSalt, params });
    await launch(userSalt, params);

    const runtime = ((await clients.publicClient.getCode({ address: token })) ?? '0x').toLowerCase();
    expect(runtime).not.toBe('0x');

    const forbidden = [
      'mint(address,uint256)',
      'mint(uint256)',
      'burn(uint256)',
      'owner()',
      'transferOwnership(address)',
      'renounceOwnership()',
      'pause()',
      'unpause()',
      'upgradeTo(address)',
      'setFee(uint256)',
      'blacklist(address)',
    ];
    for (const sig of forbidden) {
      const selector = keccak256(toHex(sig)).slice(2, 10);
      expect(runtime.includes(selector), `runtime contains the selector for ${sig}`).toBe(false);
    }

    expect(runtime.includes(keccak256(toHex('totalSupply()')).slice(2, 10))).toBe(true);
  }, 60_000);

  it('reverts on a second launch with identical parameters', async () => {
    const params = parseTokenParams({
      name: 'Collision Check',
      symbol: 'COL',
      decimals: 18,
      totalSupply: '1000',
      recipient: clients.deployer,
    });
    const userSalt = keccak256(toHex('collision-check'));

    expect((await launch(userSalt, params)).status).toBe('success');
    await expect(launch(userSalt, params)).rejects.toThrow(/TokenAlreadyDeployed|reverted/i);
  }, 60_000);

  it('records the creator, and reports 0x0 for a token it did not deploy', async () => {
    const params = parseTokenParams({
      name: 'Provenance Check',
      symbol: 'PROV',
      decimals: 18,
      totalSupply: '77',
      recipient: clients.deployer,
    });
    const userSalt = keccak256(toHex('provenance-check'));
    const token = computeTokenAddress({ factory, creator: clients.deployer, userSalt, params });
    await launch(userSalt, params);

    expect(
      (
        (await clients.publicClient.readContract({
          address: factory,
          abi,
          functionName: 'creatorOf',
          args: [token],
        })) as string
      ).toLowerCase(),
    ).toBe(clients.deployer.toLowerCase());

    expect(await clients.publicClient.readContract({ address: factory, abi, functionName: 'creatorOf', args: [factory] })).toBe(
      '0x0000000000000000000000000000000000000000',
    );
  }, 60_000);

  it('emits TokenCreated with the launched parameters', async () => {
    const params = parseTokenParams({
      name: 'Event Check',
      symbol: 'EVT',
      decimals: 9,
      totalSupply: '42',
      recipient: '0x00000000000000000000000000000000000000c3',
    });
    const userSalt = keccak256(toHex('event-check'));
    const token = computeTokenAddress({ factory, creator: clients.deployer, userSalt, params });

    const receipt = await launch(userSalt, params);
    const log = receipt.logs.find((entry) => entry.address.toLowerCase() === factory.toLowerCase());
    expect(log, 'no log from the factory').toBeDefined();

    const decoded = decodeEventLog({ abi, data: log!.data, topics: log!.topics }) as {
      eventName: string;
      args: Record<string, unknown>;
    };
    expect(decoded.eventName).toBe('TokenCreated');
    expect((decoded.args.token as string).toLowerCase()).toBe(token.toLowerCase());
    expect((decoded.args.creator as string).toLowerCase()).toBe(clients.deployer.toLowerCase());
    expect(decoded.args.recipient).toBe(params.recipient);
    expect(decoded.args.name).toBe('Event Check');
    expect(decoded.args.symbol).toBe('EVT');
    expect(decoded.args.decimals).toBe(9);
    expect(decoded.args.totalSupply).toBe(42_000_000_000n);
  }, 60_000);

  it('refuses decimals above 18 at the contract, not only at the API', async () => {
    const beyondPolicy = {
      name: 'Too Precise',
      symbol: 'TP',
      decimals: 19,
      totalSupply: 1_000n,
      recipient: clients.deployer,
    };
    await expect(
      clients.walletClient.writeContract({
        address: factory,
        abi,
        functionName: 'createToken',
        args: [keccak256(toHex('too-precise')), beyondPolicy],
        account: clients.walletClient.account!,
        chain: clients.walletClient.chain,
      }),
    ).rejects.toThrow(/DecimalsTooHigh|reverted/i);
  }, 60_000);
});
