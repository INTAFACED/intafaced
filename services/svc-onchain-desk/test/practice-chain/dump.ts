import { gunzipSync } from 'node:zlib';
import { fromHex, keccak256, toHex, type Address, type Hex } from 'viem';

/**
 * What Anvil writes down about a network (version 1.5.1), as far as something here reads it or takes it away. It is one block of JSON, packed, and
 * everything not named here goes through as it is.
 */
export interface Account {
  readonly nonce: number;
  readonly balance: Hex;
  readonly code: Hex;
  readonly storage: Readonly<Record<Hex, Hex>>;
}
export interface Dump {
  readonly accounts: Readonly<Record<Address, Account>>;
  readonly blocks: readonly { readonly header: { readonly number: Hex }; readonly transactions: readonly unknown[] }[];
  readonly transactions: readonly { readonly info: { readonly traces: readonly unknown[] } }[];
}
export const unpacked = (state: Hex): Dump => JSON.parse(gunzipSync(Buffer.from(state.slice(2), 'hex')).toString('utf8')) as Dump;

/** Ethereum keeps the marks of its other half here, two more places with every block, and nothing on a network of ours ever reads them. */
export const MARKS: Address = '0x000f3df6d732807ef1319fb7b8bb8522d0beac02';
/** Empty blocks older than these many are forgotten. The service reads on from the last one that it saw, and that one is never so old. */
const EMPTY_BLOCKS = 2_000;

/**
 * Without what grows with every block and what nobody asks for: of 44 MB after sixteen hours, 24 were empty blocks, 17 how each step of 260
 * transactions went, and 2 the marks. Blocks with a transaction stay, with it and what became of it.
 */
export function trimmed(all: Dump): Dump {
  const last = all.blocks.reduce((most, { header }) => Math.max(most, Number(header.number)), 0);
  const { [MARKS]: _, ...accounts } = all.accounts;
  return {
    ...all,
    accounts,
    blocks: all.blocks.filter(({ header, transactions }) => transactions.length > 0 || Number(header.number) > last - EMPTY_BLOCKS),
    transactions: all.transactions.map((one) => ({ ...one, info: { ...one.info, traces: [] } })),
  };
}

const [JUMPDEST, PUSH1, PUSH32, STOP] = [0x5b, 0x60, 0x7f, 0];
/** A contract's code as Anvil keeps it in a past state: with every place that may be jumped to, and running into a stop at its end. */
function analyzed(code: Hex) {
  const bytes = fromHex(code, 'bytes');
  const jumps = new Uint8Array(Math.ceil(bytes.length / 8));
  let [at, last] = [0, STOP];
  while (at < bytes.length) {
    last = bytes[at] ?? STOP;
    if (last === JUMPDEST) jumps[at >> 3] = (jumps[at >> 3] ?? 0) | (1 << (at & 7));
    at += last >= PUSH1 && last <= PUSH32 ? last - PUSH1 + 2 : 1;
  }
  const more = at - bytes.length + (last === STOP && bytes.length > 0 ? 0 : 1);
  return {
    LegacyAnalyzed: {
      bytecode: `${code}${'00'.repeat(more)}`,
      original_len: bytes.length,
      jump_table: { order: 'bitvec::order::Lsb0', head: { width: 8, index: 0 }, bits: bytes.length, data: [...jumps] },
    },
  };
}
const short = (word: Hex): Hex => toHex(BigInt(word));

/** One account in the words of a past state: what is it, and what lies in it. */
export const pastAccount = ({ nonce, balance, code, storage }: Account) => ({
  is: { balance, nonce, code_hash: keccak256(code), code: analyzed(code) },
  holds: Object.fromEntries(Object.entries(storage).map(([slot, value]) => [short(slot as Hex), short(value)])),
});
