import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { loadArtifact } from '../chain/artifacts.js';
import { keeperPlaces, keepersFromSetting, type KeeperChain } from './where.js';

const KEEPER: Address = '0x00000000000000000000000000000000000A11cE';
const CHAIN = 84_532;
const DOLLAR = '0x0000000000000000000000000000000000005dc0';
const dollarsOn = () => new Set<string>();
const safe = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Record<
  string,
  { address: Address; code: Hex }
>;
const PARTS = ['factory', 'singleton', 'fallbackHandler'];
const WAITS: Record<string, bigint> = {
  slowWait: 60n,
  agreedWait: 20n,
  recoveryWait: 90n,
  appealWait: 70n,
  overruleWait: 150n,
  minSilence: 120n,
  heirNotice: 100n,
  keyWait: 100_000n,
};

function chain(change: Partial<KeeperChain> = {}): KeeperChain {
  return {
    chainId: async () => CHAIN,
    code: async (at) =>
      at === KEEPER
        ? loadArtifact('AccountKeeper').deployedBytecode
        : PARTS.map((part) => safe[part]!).find((part) => part.address.toLowerCase() === at.toLowerCase())?.code,
    read: async (_, name) => WAITS[name] ?? safe[name]!.address,
    token: async () => ({ symbol: 'USDC', decimals: 6 }),
    ...change,
  };
}
const placesOn = (open: () => KeeperChain, url: string | undefined = 'http://node') =>
  keeperPlaces({ keepers: new Map([[CHAIN, KEEPER]]), nodeOf: () => url, dollarsOn: () => new Set([DOLLAR]), open });

describe('where a protected account can be made', () => {
  it('is nowhere while the setting is blank', async () => {
    expect(keepersFromSetting(undefined).size).toBe(0);
    expect(keepersFromSetting('  ').size).toBe(0);
    expect(await keeperPlaces({ keepers: keepersFromSetting(''), nodeOf: () => 'http://node', dollarsOn })()).toEqual([]);
  });

  it('refuses to start on a network whose money is real, and on a setting it cannot read', () => {
    expect(keepersFromSetting(`{"84532":"${KEEPER}","421614":"${KEEPER}"}`).size).toBe(2);
    for (const real of [1, 10, 8453, 42161, 999]) expect(() => keepersFromSetting(`{"${real}":"${KEEPER}"}`)).toThrow(/not a test network/);
    for (const bad of ['x', '[]', '{"84532":"0x12"}', '{"base":"0x00000000000000000000000000000000000A11cE"}'])
      expect(() => keepersFromSetting(bad)).toThrow(/must be JSON/);
  });

  it('gives the address and its waits when the code there is ours', async () => {
    expect(await placesOn(() => chain())()).toEqual([
      {
        state: 'ready',
        chainId: CHAIN,
        keeper: KEEPER,
        waits: { slow: 60, agreed: 20, recovery: 90, appeal: 70, overrule: 150, silence: 120, notice: 100, key: 100_000 },
        dollars: [{ token: '0x0000000000000000000000000000000000005DC0', symbol: 'USDC', decimals: 6 }],
        lets: ['heir'],
      },
    ]);
  });

  it('never gives an address with other code behind it, in the contract or in the Safe under it', async () => {
    const honest = chain();
    const cases: Partial<KeeperChain>[] = [
      { code: async (at) => (at === KEEPER ? '0x6001' : honest.code(at)) },
      { code: async (at) => (at === KEEPER ? undefined : honest.code(at)) },
      ...PARTS.map((part) => ({
        code: async (at: Address) => (at.toLowerCase() === safe[part]!.address.toLowerCase() ? ('0x6001' as Hex) : honest.code(at)),
      })),
    ];
    for (const change of cases) expect(await placesOn(() => chain(change))()).toEqual([{ state: 'other_code', chainId: CHAIN }]);
  });

  it('says unread when the node is missing, silent or on another network, and asks again the next time', async () => {
    const unread = [{ state: 'unread', chainId: CHAIN }];
    expect(await keeperPlaces({ keepers: new Map([[CHAIN, KEEPER]]), nodeOf: () => undefined, dollarsOn })()).toEqual(unread);
    expect(await placesOn(() => chain({ chainId: async () => 1 }))()).toEqual(unread);
    expect(await placesOn(() => chain({ token: () => Promise.reject(new Error('no such coin')) }))()).toEqual(unread);
    let down = true;
    const places = placesOn(() => chain(down ? { code: () => Promise.reject(new Error('down')) } : {}));
    expect(await places()).toEqual(unread);
    down = false;
    expect((await places())[0]!.state).toBe('ready');
    down = true;
    expect((await places())[0]!.state).toBe('ready');
  });
});
