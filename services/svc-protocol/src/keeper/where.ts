import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import { createPublicClient, erc20Abi, getAddress, http, keccak256, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { deployedCodeMatches, loadArtifact } from '../chain/artifacts.js';
import { OPEN_NOW } from './which-wallet.js';

/** Networks whose coins are worth nothing. The contract has had no outside audit, so no setting offers it anywhere else. */
const TEST_CHAINS: ReadonlySet<number> = new Set([31_337, 84_532, 421_614]);

/** The Safe 1.4.1 code every protected account runs on: what these three addresses have to hold. */
export const SAFE_CODE_HASHES = {
  factory: '0x50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317',
  singleton: '0xb1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff',
  fallbackHandler: '0x7c6007a5d711cea8dfd5d91f5940ec29c7f200fe511eb1fc1397b367af3c42f9',
} as const satisfies Record<string, Hex>;

const KEEPERS = z.record(z.string().regex(/^[1-9]\d{0,15}$/), z.string().regex(/^0x[0-9a-fA-F]{40}$/));

/** Blank is switched off. */
export function keepersFromSetting(value: string | undefined): ReadonlyMap<number, Address> {
  const raw = value?.trim() ?? '';
  if (!raw) return new Map();
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    json = null;
  }
  const parsed = KEEPERS.safeParse(json);
  if (!parsed.success) throw new Error('PROTOCOL_ACCOUNT_KEEPERS must be JSON {"<chainId>": "<address>"}. Refusing to boot.');
  const keepers = Object.entries(parsed.data).map(([id, at]) => [Number(id), getAddress(at)] as const);
  const real = keepers.find(([id]) => !TEST_CHAINS.has(id));
  if (real) throw new Error(`PROTOCOL_ACCOUNT_KEEPERS names chain ${real[0]}, which is not a test network. Refusing to boot.`);
  return new Map(keepers);
}

export interface KeeperChain {
  chainId(): Promise<number>;
  code(at: Address): Promise<Hex | undefined>;
  read(at: Address, name: string): Promise<unknown>;
  token(at: Address): Promise<{ symbol: string; decimals: number }>;
}

const { abi } = loadArtifact('AccountKeeper');

export function keeperChain(url: string): KeeperChain {
  const client = createPublicClient({ transport: http(url, { timeout: 5_000, retryCount: 1 }) });
  return {
    chainId: () => client.getChainId(),
    code: (address) => client.getCode({ address }),
    read: (address, functionName) => client.readContract({ address, abi, functionName }),
    async token(address) {
      const [symbol, decimals] = await Promise.all([
        client.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
        client.readContract({ address, abi: erc20Abi, functionName: 'decimals' }),
      ]);
      return { symbol, decimals };
    },
  };
}

export interface KeeperDeps {
  readonly keepers: ReadonlyMap<number, Address>;
  readonly nodeOf: (chainId: number) => string | undefined;
  /** What the owner's setting counts as a dollar there. */
  readonly dollarsOn: (chainId: number) => ReadonlySet<string>;
  readonly open?: (url: string) => KeeperChain;
}

export function keeperPlaces({ keepers, nodeOf, dollarsOn, open = keeperChain }: KeeperDeps) {
  // Neither the code nor its waits can change once deployed, so a place found ready stays so. Anything else is asked again.
  const ready = new Map<number, ProtectedAccountPlace>();

  async function look(chainId: number, keeper: Address): Promise<ProtectedAccountPlace> {
    const url = nodeOf(chainId);
    if (!url) return { state: 'unread', chainId };
    const chain = open(url);
    if ((await chain.chainId()) !== chainId) return { state: 'unread', chainId };
    if (!deployedCodeMatches(loadArtifact('AccountKeeper'), await chain.code(keeper))) return { state: 'other_code', chainId };
    const parts = await Promise.all(
      Object.entries(SAFE_CODE_HASHES).map(async ([part, hash]) => {
        const code = await chain.code(getAddress(String(await chain.read(keeper, part))));
        return code !== undefined && keccak256(code) === hash;
      }),
    );
    if (parts.includes(false)) return { state: 'other_code', chainId };
    const seconds = async (name: string) => Number(await chain.read(keeper, name));
    const [slow, agreed] = await Promise.all([seconds('slowWait'), seconds('agreedWait')]);
    const [recovery, appeal] = await Promise.all([seconds('recoveryWait'), seconds('appealWait')]);
    const [overrule, silence] = await Promise.all([seconds('overruleWait'), seconds('minSilence')]);
    const [notice, key] = await Promise.all([seconds('heirNotice'), seconds('keyWait')]);
    const dollars = await Promise.all(
      [...dollarsOn(chainId)].map(async (at) => ({ token: getAddress(at), ...(await chain.token(getAddress(at))) })),
    );
    return {
      state: 'ready',
      chainId,
      keeper,
      waits: { slow, agreed, recovery, appeal, overrule, silence, notice, key },
      dollars,
      ...(OPEN_NOW.length ? { lets: [...OPEN_NOW] } : {}),
    };
  }

  return (): Promise<ProtectedAccountPlace[]> =>
    Promise.all(
      [...keepers].map(async ([chainId, keeper]) => {
        const known = ready.get(chainId);
        if (known) return known;
        const place = await look(chainId, keeper).catch((): ProtectedAccountPlace => ({ state: 'unread', chainId }));
        if (place.state === 'ready') ready.set(chainId, place);
        return place;
      }),
    );
}
