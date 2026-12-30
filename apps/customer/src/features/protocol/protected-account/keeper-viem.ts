/** What the contract of the protected accounts takes, and what is signed for it. In a file of its own, because `viem` comes with it. */
import { bytesToHex, encodeFunctionData, getAddress, keccak256, parseAbi, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** The same as `AccountKeeper.sol`. `keeper-viem.test.ts` holds every call to the bytes that the compiled contract takes. */
const abi = parseAbi([
  'struct Limit { uint128 perDay; uint128 perPayee; }',
  'struct Start { address daily; address heir; uint32 silence; address[] guardians; uint8 threshold; address[] tokens; Limit[] limits; }',
  'function make(Start s) returns (address safe)',
  'function pay(address safe, address token, address to, uint256 amount)',
  'function paySlowly(address safe, address token, address to, uint256 amount)',
  'function setLimit(address safe, address token, Limit wanted)',
  'function setCap(address safe, address token, address payee, uint128 perDay)',
  'function setDaily(address safe, address daily)',
  'function setGuardians(address safe, address[] guardians, uint8 threshold)',
  'function setHeir(address safe, address heir, uint32 silence)',
  'function setOwner(address safe, address newOwner)',
  'function leave(address safe, address to)',
  'function alive(address safe)',
  'function stop(address safe)',
  'function recover(address safe, address newOwner, uint256 deadline, address[] signers, bytes[] signatures)',
  'function take(address safe)',
  'function inherit(address safe)',
]);

const NOBODY = '0x0000000000000000000000000000000000000000';
/** The zero address stands for the network's own coin, and for nobody. */
export { NOBODY };
export interface Start {
  readonly daily: string;
  readonly guardians: readonly string[];
  readonly threshold: number;
  readonly heir: string | null;
  readonly silence: number;
  readonly limits: readonly { readonly token: string; readonly perDay: bigint; readonly perPayee: bigint }[];
}
/** Ascending, as the contract takes them, so that nobody is named twice. */
const ascending = (all: readonly string[]) =>
  all.map((one) => getAddress(one)).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));

export type KeeperCall =
  | { readonly do: 'make'; readonly start: Start }
  | { readonly do: 'pay' | 'pay slowly'; readonly safe: string; readonly token: string; readonly to: string; readonly amount: bigint }
  | { readonly do: 'limit'; readonly safe: string; readonly token: string; readonly perDay: bigint; readonly perPayee: bigint }
  | { readonly do: 'cap'; readonly safe: string; readonly token: string; readonly payee: string; readonly perDay: bigint }
  | { readonly do: 'daily'; readonly safe: string; readonly daily: string | null }
  | { readonly do: 'guardians'; readonly safe: string; readonly guardians: readonly string[]; readonly threshold: number }
  | { readonly do: 'heir'; readonly safe: string; readonly heir: string | null; readonly silence: number }
  | { readonly do: 'owner'; readonly safe: string; readonly owner: string }
  | { readonly do: 'leave'; readonly safe: string; readonly to: string }
  | { readonly do: 'alive' | 'stop' | 'take' | 'inherit'; readonly safe: string }
  | {
      readonly do: 'recover';
      readonly safe: string;
      readonly newOwner: string;
      readonly deadline: number;
      readonly signatures: readonly { readonly signer: string; readonly signature: string }[];
    };

const isHex = (value: string): value is `0x${string}` => /^0x[0-9a-fA-F]*$/.test(value);
const hexOf = (value: string): `0x${string}` => {
  if (!isHex(value)) throw new Error('not a hex text');
  return value;
};

export function callData(call: KeeperCall): `0x${string}` {
  const at = getAddress;
  switch (call.do) {
    case 'make': {
      const { daily, heir, silence, guardians, threshold, limits } = call.start;
      const tokens = limits.map((one) => at(one.token));
      const start = {
        daily: at(daily),
        heir: at(heir ?? NOBODY),
        silence,
        guardians: ascending(guardians),
        threshold,
        tokens,
        limits: limits.map(({ perDay, perPayee }) => ({ perDay, perPayee })),
      };
      return encodeFunctionData({ abi, functionName: 'make', args: [start] });
    }
    case 'pay':
    case 'pay slowly': {
      const functionName = call.do === 'pay' ? 'pay' : 'paySlowly';
      return encodeFunctionData({ abi, functionName, args: [at(call.safe), at(call.token), at(call.to), call.amount] });
    }
    case 'limit': {
      const { perDay, perPayee } = call;
      return encodeFunctionData({ abi, functionName: 'setLimit', args: [at(call.safe), at(call.token), { perDay, perPayee }] });
    }
    case 'cap':
      return encodeFunctionData({ abi, functionName: 'setCap', args: [at(call.safe), at(call.token), at(call.payee), call.perDay] });
    case 'daily':
      return encodeFunctionData({ abi, functionName: 'setDaily', args: [at(call.safe), at(call.daily ?? NOBODY)] });
    case 'guardians':
      return encodeFunctionData({ abi, functionName: 'setGuardians', args: [at(call.safe), ascending(call.guardians), call.threshold] });
    case 'heir':
      return encodeFunctionData({ abi, functionName: 'setHeir', args: [at(call.safe), at(call.heir ?? NOBODY), call.silence] });
    case 'owner':
      return encodeFunctionData({ abi, functionName: 'setOwner', args: [at(call.safe), at(call.owner)] });
    case 'leave':
      return encodeFunctionData({ abi, functionName: 'leave', args: [at(call.safe), at(call.to)] });
    case 'alive':
    case 'stop':
    case 'take':
    case 'inherit':
      return encodeFunctionData({ abi, functionName: call.do, args: [at(call.safe)] });
    case 'recover': {
      const signed = [...call.signatures].sort((a, b) => (a.signer.toLowerCase() < b.signer.toLowerCase() ? -1 : 1));
      const signers = signed.map((one) => at(one.signer));
      const signatures = signed.map((one) => hexOf(one.signature));
      return encodeFunctionData({
        abi,
        functionName: 'recover',
        args: [at(call.safe), at(call.newOwner), BigInt(call.deadline), signers, signatures],
      });
    }
  }
}

export interface Recovery {
  readonly chainId: number;
  readonly keeper: string;
  readonly account: string;
  readonly newOwner: string;
  readonly round: string;
  readonly deadline: number;
}
/** What a guardian signs, as their wallet shows it. */
export const recoveryTyped = ({ chainId, keeper, account, newOwner, round, deadline }: Recovery) => ({
  domain: { name: 'INTAFACED protected account', version: '1', chainId, verifyingContract: getAddress(keeper) },
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    Recover: [
      { name: 'account', type: 'address' },
      { name: 'newOwner', type: 'address' },
      { name: 'round', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  primaryType: 'Recover',
  message: { account: getAddress(account), newOwner: getAddress(newOwner), round, deadline: String(deadline) },
});

/** No I, L, O and U: they are read as something else. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/**
 * Twelve letters that two people read to each other, to hear that both have the same request before them. Sixty bits: somebody who wants a key of
 * their own with the same twelve has to try for longer than such a request is good.
 */
export function wordOf({ chainId, account, newOwner, deadline }: Omit<Recovery, 'round' | 'keeper'>): string {
  const hash = BigInt(keccak256(toHex(`${chainId}:${account}:${newOwner}:${deadline}`.toLowerCase())));
  const letters = Array.from({ length: 12 }, (_, i) => LETTERS[Number((hash >> BigInt(i * 5)) & 31n)]);
  return [0, 3, 6, 9].map((from) => letters.slice(from, from + 3).join('')).join('-');
}

export interface Ready {
  readonly chainId: number;
  readonly keeper: string;
  readonly data: `0x${string}`;
  readonly nonce: number;
  readonly gas: string;
  readonly maxFeePerGas: string;
  readonly maxPriorityFeePerGas: string;
}
export const addressOfKey = async (key: Uint8Array): Promise<string> => privateKeyToAccount(bytesToHex(key)).address;
/** One call to the contract, signed. What comes out can do that one thing, once, and nothing else. */
export async function signCall(key: Uint8Array, ready: Ready): Promise<{ signed: `0x${string}`; hash: `0x${string}` }> {
  const signed = await privateKeyToAccount(bytesToHex(key)).signTransaction({
    type: 'eip1559',
    chainId: ready.chainId,
    to: getAddress(ready.keeper),
    data: ready.data,
    value: 0n,
    nonce: ready.nonce,
    gas: BigInt(ready.gas),
    maxFeePerGas: BigInt(ready.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(ready.maxPriorityFeePerGas),
  });
  return { signed, hash: keccak256(signed) };
}
export const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
