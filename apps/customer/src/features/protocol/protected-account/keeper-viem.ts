/** What the contract of the protected accounts takes, and what is signed for it. In a file of its own, because `viem` comes with it. */
import { bytesToHex, encodeFunctionData, getAddress, keccak256, parseAbi, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** The same as `AccountKeeper.sol`. `keeper-viem.test.ts` holds every call to the bytes that the compiled contract takes. */
const abi = parseAbi([
  'struct Limit { uint128 perDay; uint128 perPayee; }',
  'struct Start { address daily; address heir; uint32 silence; address[] guardians; uint8 threshold; uint8 overrule; address[] tokens; Limit[] limits; }',
  'struct Terms { address token; uint128 perDay; uint128 total; uint48 until; address[] payees; }',
  'function make(Start s, uint256 number) returns (address safe)',
  'function allow(address safe, address who, Terms terms)',
  'function setDailyWith(address safe, address daily, Terms terms)',
  'function pay(address safe, address token, address to, uint256 amount)',
  'function paySlowly(address safe, address token, address to, uint256 amount)',
  'function setLimit(address safe, address token, Limit wanted)',
  'function setCap(address safe, address token, address payee, uint128 perDay)',
  'function setDaily(address safe, address daily)',
  'function setGuardians(address safe, address[] guardians, uint8 threshold, uint8 overrule)',
  'function setHeir(address safe, address heir, uint32 silence)',
  'function setOwner(address safe, address newOwner)',
  'function leave(address safe, address to)',
  'function alive(address safe)',
  'function stopAll(address safe)',
  'function stop(address safe, uint256 deadline, address[] signers, bytes[] signatures)',
  'function recover(address safe, address newOwner, bool overrules, uint256 deadline, address[] signers, bytes[] signatures)',
  'function take(address safe, Start s)',
  'function accept(address safe)',
  'function inherit(address safe)',
  'function agree(address safe, bytes32 id, bytes call, address guardian, uint256 deadline, bytes signature)',
]);

const NOBODY = '0x0000000000000000000000000000000000000000';
/** The zero address stands for the network's own coin, and for nobody. */
export { NOBODY };
export interface Start {
  readonly daily: string | null;
  readonly guardians: readonly string[];
  readonly threshold: number;
  /** So many of them overrule the main key. Zero: it always has the last word. */
  readonly overrule: number;
  readonly heir: string | null;
  readonly silence: number;
  readonly limits: readonly { readonly token: string; readonly perDay: bigint; readonly perPayee: bigint }[];
}
/** What somebody may take without asking. `until` in seconds. No `payees`: to any address. */
export interface Terms {
  readonly token: string;
  readonly perDay: bigint;
  readonly total: bigint;
  readonly until: number;
  readonly payees: readonly string[];
}
interface Signed {
  readonly signer: string;
  readonly signature: string;
}
/** Ascending, as the contract takes them, so that nobody is named twice. */
const ascending = (all: readonly string[]) =>
  all.map((one) => getAddress(one)).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));

export type KeeperCall =
  /** `number`: any of one's own. Each makes one account, so the same call never makes two. When its address is in use already, another one does it. */
  | { readonly do: 'make'; readonly start: Start; readonly number: bigint }
  /** By the key that guardians named, or the heir's: what it says here is all that is set afterwards. */
  | { readonly do: 'take'; readonly safe: string; readonly start: Start }
  | { readonly do: 'pay' | 'pay slowly'; readonly safe: string; readonly token: string; readonly to: string; readonly amount: bigint }
  | { readonly do: 'limit'; readonly safe: string; readonly token: string; readonly perDay: bigint; readonly perPayee: bigint }
  | { readonly do: 'cap'; readonly safe: string; readonly token: string; readonly payee: string; readonly perDay: bigint }
  | { readonly do: 'daily'; readonly safe: string; readonly daily: string | null }
  /** An everyday wallet with terms of its own. It pays nothing of any other coin then. */
  | { readonly do: 'daily with'; readonly safe: string; readonly daily: string; readonly terms: Terms }
  /** Gives an allowance, or another one in its place. Nothing a day ends it. */
  | { readonly do: 'allow'; readonly safe: string; readonly who: string; readonly terms: Terms }
  | {
      readonly do: 'guardians';
      readonly safe: string;
      readonly guardians: readonly string[];
      readonly threshold: number;
      readonly overrule: number;
    }
  | { readonly do: 'heir'; readonly safe: string; readonly heir: string | null; readonly silence: number }
  | { readonly do: 'owner'; readonly safe: string; readonly owner: string }
  | { readonly do: 'leave'; readonly safe: string; readonly to: string }
  | { readonly do: 'alive' | 'accept' | 'inherit'; readonly safe: string }
  /** A guardian agrees to what waits under this name, with the whole call in it. They send it themselves, so it needs no signature beside that. */
  | {
      readonly do: 'agree';
      readonly safe: string;
      readonly id: string;
      readonly call: string;
      readonly guardian: string;
      /** The contract takes it until then and no later. In seconds. */
      readonly deadline: number;
    }
  /** Ends the everyday wallet, every allowance and all that waits. The owner and the everyday wallet itself can do it. */
  | { readonly do: 'stop all'; readonly safe: string }
  /** The words of guardians count only against a claim that overrules the main key. Otherwise it takes none, and no deadline. */
  | { readonly do: 'stop'; readonly safe: string; readonly deadline: number; readonly signatures: readonly Signed[] }
  | {
      readonly do: 'recover';
      readonly safe: string;
      readonly newOwner: string;
      readonly overrules: boolean;
      readonly deadline: number;
      readonly signatures: readonly Signed[];
    };

const isHex = (value: string): value is `0x${string}` => /^0x[0-9a-fA-F]*$/.test(value);
const hexOf = (value: string): `0x${string}` => {
  if (!isHex(value)) throw new Error('not a hex text');
  return value;
};

const startOf = ({ daily, heir, silence, guardians, threshold, overrule, limits }: Start) => ({
  daily: getAddress(daily ?? NOBODY),
  heir: getAddress(heir ?? NOBODY),
  silence,
  guardians: ascending(guardians),
  threshold,
  overrule,
  tokens: limits.map((one) => getAddress(one.token)),
  limits: limits.map(({ perDay, perPayee }) => ({ perDay, perPayee })),
});
const termsOf = ({ token, payees, ...terms }: Terms) => ({
  ...terms,
  token: getAddress(token),
  payees: payees.map((one) => getAddress(one)),
});
const signedBy = (all: readonly Signed[]) => {
  const inOrder = [...all].sort((a, b) => (a.signer.toLowerCase() < b.signer.toLowerCase() ? -1 : 1));
  return { signers: inOrder.map((one) => getAddress(one.signer)), signatures: inOrder.map((one) => hexOf(one.signature)) };
};

export function callData(call: KeeperCall): `0x${string}` {
  const at = getAddress;
  switch (call.do) {
    case 'make':
      return encodeFunctionData({ abi, functionName: 'make', args: [startOf(call.start), call.number] });
    case 'take':
      return encodeFunctionData({ abi, functionName: 'take', args: [at(call.safe), startOf(call.start)] });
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
    case 'daily with':
      return encodeFunctionData({ abi, functionName: 'setDailyWith', args: [at(call.safe), at(call.daily), termsOf(call.terms)] });
    case 'allow':
      return encodeFunctionData({ abi, functionName: 'allow', args: [at(call.safe), at(call.who), termsOf(call.terms)] });
    case 'guardians':
      return encodeFunctionData({
        abi,
        functionName: 'setGuardians',
        args: [at(call.safe), ascending(call.guardians), call.threshold, call.overrule],
      });
    case 'heir':
      return encodeFunctionData({ abi, functionName: 'setHeir', args: [at(call.safe), at(call.heir ?? NOBODY), call.silence] });
    case 'owner':
      return encodeFunctionData({ abi, functionName: 'setOwner', args: [at(call.safe), at(call.owner)] });
    case 'leave':
      return encodeFunctionData({ abi, functionName: 'leave', args: [at(call.safe), at(call.to)] });
    case 'alive':
    case 'accept':
    case 'inherit':
      return encodeFunctionData({ abi, functionName: call.do, args: [at(call.safe)] });
    case 'agree': {
      const args = [at(call.safe), hexOf(call.id), hexOf(call.call), at(call.guardian), BigInt(call.deadline), '0x'] as const;
      return encodeFunctionData({ abi, functionName: 'agree', args });
    }
    case 'stop all':
      return encodeFunctionData({ abi, functionName: 'stopAll', args: [at(call.safe)] });
    case 'recover': {
      const { signers, signatures } = signedBy(call.signatures);
      const args = [at(call.safe), at(call.newOwner), call.overrules, BigInt(call.deadline), signers, signatures] as const;
      return encodeFunctionData({ abi, functionName: 'recover', args });
    }
    case 'stop': {
      const { signers, signatures } = signedBy(call.signatures);
      return encodeFunctionData({ abi, functionName: 'stop', args: [at(call.safe), BigInt(call.deadline), signers, signatures] });
    }
  }
}

export interface Recovery {
  readonly chainId: number;
  readonly keeper: string;
  readonly account: string;
  readonly newOwner: string;
  /** They want to overrule the main key, so that it can't stop this alone. */
  readonly overrules: boolean;
  readonly claim: string;
  readonly deadline: number;
}
const DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const domainOf = ({ chainId, keeper }: Pick<Recovery, 'chainId' | 'keeper'>) => ({
  name: 'INTAFACED protected account',
  version: '1',
  chainId,
  verifyingContract: getAddress(keeper),
});
/** What a guardian signs to bring somebody back, as their wallet shows it. */
export const recoveryTyped = ({ account, newOwner, overrules, claim, deadline, ...at }: Recovery) => ({
  domain: domainOf(at),
  types: {
    EIP712Domain: DOMAIN,
    Recover: [
      { name: 'account', type: 'address' },
      { name: 'newOwner', type: 'address' },
      { name: 'overrules', type: 'bool' },
      { name: 'claim', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  primaryType: 'Recover',
  message: { account: getAddress(account), newOwner: getAddress(newOwner), overrules, claim, deadline: String(deadline) },
});
/** What a guardian signs to say that the account is in the right hands, about the claim that runs now and until the deadline. */
export const standingTyped = ({ account, claim, deadline, ...at }: Omit<Recovery, 'newOwner' | 'overrules'>) => ({
  domain: domainOf(at),
  types: {
    EIP712Domain: DOMAIN,
    StandWithOwner: [
      { name: 'account', type: 'address' },
      { name: 'claim', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  primaryType: 'StandWithOwner',
  message: { account: getAddress(account), claim, deadline: String(deadline) },
});

/** What a key signs so that our service warns this person about its accounts: the main key, or a wallet it doesn't know yet. It can do nothing else. */
export const warnTyped = ({ person, ...at }: { chainId: number; keeper: string; person: string }) =>
  ({
    domain: domainOf(at),
    types: { Warn: [{ name: 'person', type: 'string' }] },
    primaryType: 'Warn',
    message: { person },
  }) as const;
/** The same as a wallet from outside takes it. */
export const warnAsked = (of: Parameters<typeof warnTyped>[0]) => {
  const typed = warnTyped(of);
  return { ...typed, types: { EIP712Domain: DOMAIN, Warn: [...typed.types.Warn] } };
};
export async function showKey(key: Uint8Array, of: Parameters<typeof warnTyped>[0]) {
  const main = privateKeyToAccount(bytesToHex(key));
  return { key: main.address, signature: await main.signTypedData(warnTyped(of)) };
}

/** No I, L, O and U: they are read as something else. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/**
 * Twelve letters that two people read to each other, to hear that both have the same request before them. Sixty bits: somebody who wants a key of
 * their own with the same twelve has to try for longer than such a request is good.
 */
export function wordOf({ chainId, account, newOwner, overrules, deadline }: Omit<Recovery, 'claim' | 'keeper'>): string {
  const hash = BigInt(keccak256(toHex(`${chainId}:${account}:${newOwner}:${overrules}:${deadline}`.toLowerCase())));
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
