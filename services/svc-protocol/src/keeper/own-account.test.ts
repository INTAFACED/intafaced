import { createPublicClient, custom, encodeFunctionResult, getAddress, zeroAddress, type Address } from 'viem';
import { expect, it, vi } from 'vitest';
import { loadArtifact } from '../chain/artifacts.js';
import { ownAccount } from './own-account.js';

const { abi } = loadArtifact('AccountKeeper');
const [KEEPER, MINE, FRIENDS, NONE] = ['6e', '5a', 'f1', '00'].map((two) => getAddress(`0x${two.repeat(20)}`)) as [
  Address,
  Address,
  Address,
  Address,
];
const [KEY, OTHER] = [getAddress(`0x${'ab'.repeat(20)}`), getAddress(`0x${'cd'.repeat(20)}`)];
const [ME, CHAIN] = ['44444444-4444-4444-8444-444444444444', 84_532];

const account = (owner: Address) => {
  const parts = abi.flatMap((one) =>
    one.type === 'function' && one.name === 'accountOf'
      ? one.outputs.flatMap((output) => ('components' in output ? [...output.components] : []))
      : [],
  );
  const empty = (type: string) => (type.endsWith('[]') ? [] : type === 'address' ? zeroAddress : type === 'bool' ? false : 0n);
  return Object.fromEntries(parts.map(({ name = '', type }) => [name, name === 'owner' ? owner : empty(type)]));
};
/** The contract answers for every address. Of one that is no protected account it names nobody. */
const network = (owners: Readonly<Record<Address, Address>>) =>
  vi.fn(async ({ method, params }: { method: string; params: [{ to: string; data: string }] }) => {
    if (method !== 'eth_call' || getAddress(params[0].to) !== KEEPER) throw new Error('not asked here');
    const owner = owners[getAddress(`0x${params[0].data.slice(-40)}`)] ?? zeroAddress;
    return encodeFunctionResult({ abi, functionName: 'accountOf', result: account(owner) });
  });
const stand = (key: string | null, request = network({ [MINE]: KEY, [FRIENDS]: OTHER })) => {
  const client = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) });
  const own = ownAccount({ keyOf: async () => key, at: (chainId) => (chainId === CHAIN ? { client, keeper: KEEPER } : null) });
  return { request, is: (to: string, chainId = CHAIN) => own(ME, { chainId, to }) };
};

it('is theirs when the key that owns it now is the one it is known by, and nothing else is', async () => {
  const { is } = stand(KEY.toLowerCase());
  expect(await is(MINE.toLowerCase())).toBe(true);
  // One that a friend owns, an address with no such account, and another network.
  for (const to of [FRIENDS, KEY, NONE, 'nowhere']) expect(await is(to.toLowerCase()), to).toBe(false);
  expect(await is(MINE, 1)).toBe(false);
});

it('isn’t theirs any more once another key owns it', async () => {
  expect(await stand(KEY.toLowerCase(), network({ [MINE]: OTHER })).is(MINE)).toBe(false);
});

it('asks the network nothing for whoever has no such account, and takes no answer for a no', async () => {
  const { is, request } = stand(null);
  expect(await is(MINE)).toBe(false);
  expect(request).not.toHaveBeenCalled();
  const silent = vi.fn().mockRejectedValue(new Error('no answer'));
  expect(await stand(KEY.toLowerCase(), silent).is(MINE)).toBe(false);
});
