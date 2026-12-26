import { hexToBigInt, numberToHex, type Address, type Hex } from 'viem';
import type { Contract } from './world.js';
import { Reverted } from './world.js';

/** The chain's own memory of the hashes of its last 8,191 blocks (EIP-2935). Asked with a block's number as 32 bytes. */
export const BLOCK_HASHES: Address = '0x0000f90827f1c53a10cb7a02335b175320002935';
export const REMEMBERED = 8_191;

export const blockHashes: Contract<null> = {
  address: BLOCK_HASHES,
  code: '0x3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500',
  start: () => null,
  copy: () => null,
  run(call): Hex {
    if ((call.data.length - 2) / 2 !== 32) throw new Reverted(null);
    const asked = hexToBigInt(call.data);
    const now = BigInt(call.number);
    // Neither the block it is asked at, nor one that is too old.
    if (asked > now - 1n || now - asked > BigInt(REMEMBERED)) throw new Reverted(null);
    return call.hashOf(Number(asked)) ?? numberToHex(0, { size: 32 });
  },
};
