import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestClient, custom, isHex, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { devChainReachable, devChainRequired, devRpcUrl, devSuiteClients } from '../../scripts/dev-chain.js';
import { ensureNewestDollars } from './test-dollars.js';
import { loadArtifact } from './artifacts.js';
import before from './test-dollars-before.json' with { type: 'json' };

const chainUp = await devChainReachable();

describe.skipIf(!chainUp && !devChainRequired())('the TEST dollars on a chain that was made before they took signed payments', () => {
  const { abi, bytecode } = loadArtifact('TestToken');
  const token = { address: toHex(randomBytes(20)), name: 'TEST USD', symbol: 'TESTUSD', decimals: 6 };
  const payer = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey()).address;
  let clients: Awaited<ReturnType<typeof devSuiteClients>>;

  const read = (functionName: string, ...args: unknown[]) =>
    clients.publicClient.readContract({ address: token.address, abi, functionName, args });
  const write = async (functionName: string, ...args: unknown[]) => {
    const { publicClient, walletClient } = clients;
    const call = { address: token.address, abi, functionName, args, account: walletClient.account!, chain: walletClient.chain };
    const { status } = await publicClient.waitForTransactionReceipt({ hash: await walletClient.writeContract(call) });
    if (status !== 'success') throw new Error(`${functionName} was refused`);
  };
  const everything = () =>
    Promise.all([
      read('name'),
      read('symbol'),
      read('decimals'),
      read('totalSupply'),
      read('balanceOf', payer.address),
      read('balanceOf', clients.deployer),
      read('allowance', clients.deployer, other),
      read('nonces', payer.address),
      read('DOMAIN_SEPARATOR'),
    ]);

  beforeAll(async () => {
    if (!chainUp) throw new Error(`REQUIRE_EVM_CHAIN=1 but no RPC at ${devRpcUrl()}`);
    clients = await devSuiteClients(import.meta.url);
    const { publicClient, walletClient } = clients;
    const args = [token.name, token.symbol, token.decimals];
    const hash = await walletClient.deployContract({
      abi,
      bytecode: isHex(before.bytecode) ? before.bytecode : '0x',
      args,
      account: walletClient.account!,
      chain: walletClient.chain,
    });
    const { contractAddress } = await publicClient.waitForTransactionReceipt({ hash });
    const code = contractAddress ? await publicClient.getCode({ address: contractAddress }) : undefined;
    if (code === undefined) throw new Error('the TEST dollars of before could not be made');
    await createTestClient({ mode: 'anvil', transport: custom(publicClient) }).setCode({ address: token.address, bytecode: code });
    await write('mint', payer.address, 25_000_001n);
    await write('mint', clients.deployer, 7n);
    await write('approve', other, 3n);
  });

  it('keep every balance and allowance, and take each signed payment once from then on', async () => {
    const was = await everything();
    expect(was.slice(3, 7)).toEqual([25_000_008n, 25_000_001n, 7n, 3n]);
    await expect(read('authorizationState', payer.address, toHex(1, { size: 32 }))).rejects.toThrow();

    expect(await ensureNewestDollars(clients.publicClient, { abi, bytecode }, [token])).toEqual(['TESTUSD']);
    expect(await everything()).toEqual(was);
    // The next start finds it done.
    expect(await ensureNewestDollars(clients.publicClient, { abi, bytecode }, [token])).toEqual([]);

    const nonce = toHex(randomBytes(32));
    const { timestamp } = await clients.publicClient.getBlock();
    const message = { from: payer.address, to: other, value: 5_000_000n, validAfter: 0n, validBefore: timestamp + 3_600n, nonce };
    const signature = await payer.signTypedData({
      domain: { name: token.name, version: '1', chainId: await clients.publicClient.getChainId(), verifyingContract: token.address },
      types: {
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      primaryType: 'TransferWithAuthorization',
      message,
    });
    const pay = (value: bigint) =>
      write('transferWithAuthorization', message.from, message.to, value, message.validAfter, message.validBefore, nonce, signature);
    await expect(pay(6_000_000n)).rejects.toThrow();
    await pay(5_000_000n);
    await expect(pay(5_000_000n)).rejects.toThrow();
    expect([await read('balanceOf', payer.address), await read('balanceOf', other)]).toEqual([20_000_001n, 5_000_000n]);
  });

  it('a place without a token gets none', async () => {
    expect(await ensureNewestDollars(clients.publicClient, { abi, bytecode }, [{ ...token, address: toHex(randomBytes(20)) }])).toEqual([]);
  });
});
