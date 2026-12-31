import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, http, keccak256, type Address, type Hex } from 'viem';
import { COW, TOKENS } from '../../src/chain/network.js';

/**
 * The code that runs on the public test network, read from there once and kept in the home folder. It is not in this repository,
 * because CoW's contracts are GPL and LGPL. Every piece must match the hash written here, so it cannot change unnoticed.
 */
export const REAL = {
  ...COW,
  /** CoW's own contract for stops, which other apps use. */
  stopOrder: {
    address: '0x412c36e5011CD2517016D243a2dfB37f73A242E7',
    codeHash: '0x24990eda8ee0c549b0657b76fbe751455d95343fbb17c93df3ca5bb5179503d3',
  },
  /** The list of solvers that may settle: a proxy and its code. */
  solvers: {
    address: '0x2c4c28DDBdAc9C5E7055b4C863b72eA0149D8aFE',
    codeHash: '0x54cbdd610fb6f665de548d5c63ad0a76795d9cb9de844a8e5f4924a663412a8f',
  },
  solversCode: {
    address: '0x9E7Ae8Bdba9AA346739792d219a808884996Db67',
    codeHash: '0xbecbed5faf0a99174af105a9a6959a1375f44b16d71a03739a72fd886837a311',
  },
  /** Runs the customers' hooks before a trade. */
  trampoline: {
    address: '0x60Bf78233f48eC42eE3F101b9a05eC7878728006',
    codeHash: '0x58f74d6a04f9921f6325a9a46c4000b6fecd926c335f087375ff7fa50f8dd7ff',
  },
  weth: { address: TOKENS[1]!.address, codeHash: '0xc864e10689f2da18833652a3b075d43106e87f0f90d95ee64f6f0b33bc026083' },
  /** The code behind Circle's test USDC. */
  usdc: {
    address: '0xDa317C1d3E835dD5F1BE459006471aCAA1289068',
    codeHash: '0xf4898b096a273d86cda13cce6503404da4005565fae6026a94919b231229d85b',
  },
} as const satisfies Record<string, { address: Address; codeHash: Hex }>;
export type RealCode = Record<keyof typeof REAL, Hex>;

const NODES = ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.drpc.org', 'https://1rpc.io/sepolia'];

export async function realCode(): Promise<RealCode> {
  const dir = join(homedir(), '.cache', 'intafaced-onchain-desk');
  const file = join(dir, 'sepolia-code.json');
  let kept: Partial<Record<string, Hex>> = {};
  try {
    kept = JSON.parse(readFileSync(file, 'utf8')) as typeof kept;
  } catch {
    // The first run on this machine.
  }
  const code: Partial<RealCode> = {};
  let fetched = false;
  for (const [name, { address, codeHash }] of Object.entries(REAL) as [keyof typeof REAL, { address: Address; codeHash: Hex }][]) {
    const here = kept[codeHash];
    if (here !== undefined && keccak256(here) === codeHash) {
      code[name] = here;
      continue;
    }
    for (const url of NODES) {
      const read = await createPublicClient({ transport: http(url, { timeout: 20_000, retryCount: 1 }) })
        .getCode({ address })
        .catch(() => undefined);
      if (read === undefined || keccak256(read) !== codeHash) continue;
      code[name] = kept[codeHash] = read;
      fetched = true;
      break;
    }
    if (code[name] === undefined)
      throw new Error(`could not read the real code of ${name} from any node, and it is not on this machine yet`);
  }
  if (fetched) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify(kept));
    renameSync(`${file}.${process.pid}`, file);
  }
  return code as RealCode;
}
