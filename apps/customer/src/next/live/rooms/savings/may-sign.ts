/**
 * What a wallet may be asked to sign for savings: the plan as the person read it, that our contract may move the two tokens, and that it is over. Whatever
 * isn't written here is refused, also when our own service asks for it. Null: it is exactly that.
 */
import type { Overview, SavingsPlan, SignPart, ToSign } from '@intafaced/savings-contract';
import type { Dec } from '../../../plug';
import { units } from '../../pay/may-sign';

type Words = ToSign['typedData'];
type Fields = readonly (readonly [string, string])[];
const PERMIT: Fields = [
  ['owner', 'address'],
  ['spender', 'address'],
  ['value', 'uint256'],
  ['nonce', 'uint256'],
  ['deadline', 'uint256'],
];
const KINDS = {
  SavingsPlan: [
    ['person', 'address'],
    ['runner', 'address'],
    ['pool', 'address'],
    ['keep', 'uint256'],
    ['most', 'uint256'],
    ['number', 'uint256'],
    ['endsAt', 'uint256'],
  ],
  StopSavings: [
    ['person', 'address'],
    ['number', 'uint256'],
  ],
  Permit: PERMIT,
} as const satisfies Record<string, Fields>;

/** Base Sepolia. A dollar there is worth nothing. Before savings go anywhere else, the pools that may be named in a plan have to stand here. */
const PRACTICE_CHAIN = 84532;
const WHOLE = /^\d+$/;
const DAY = 86_400;
/** No plan holds for longer, and nobody waits longer for a signature. */
const LONGEST_PLAN = 400 * DAY,
  LONGEST_PERMIT = 2 * 3_600;
const same = (a: string | undefined, b: string | undefined): boolean => !!a && a.toLowerCase() === b?.toLowerCase();
const OTHER = 'The request doesn’t match what you reviewed. Nothing was signed.';

/** This kind and no other, on the practice network, with its fields and no more. */
function is(kind: keyof typeof KINDS, { domain, types, primaryType, message }: Words): boolean {
  const { EIP712Domain: _, ...own } = types,
    fields = KINDS[kind],
    declared = own[kind] ?? [];
  return (
    domain.chainId === PRACTICE_CHAIN &&
    primaryType === kind &&
    Object.keys(own).length === 1 &&
    declared.length === fields.length &&
    fields.every(([name, type], i) => declared[i]?.name === name && declared[i].type === type) &&
    Object.keys(message).length === fields.length &&
    fields.every(([name, type]) => (type === 'uint256' ? WHOLE.test(message[name] ?? '') : /^0x[\da-f]{40}$/i.test(message[name] ?? '')))
  );
}
/**
 * Our contract can only be at one address for these dollars, which follows from its code. So nobody has to be asked where it is. `before`: those of ours
 * before it, where what was signed once can still be switched off and nothing new is signed.
 */
async function contractsFor({ token }: Overview['dollars']): Promise<{ now: string; before: readonly string[] }> {
  const { allSavingsPlaces } = await import('@intafaced/savings-pool'),
    [now, ...before] = allSavingsPlaces(token as `0x${string}`);
  return { now: now.address, before: before.map((one) => one.address) };
}
const isOurs = (t: Words, at: string): boolean =>
  t.domain.name === 'INTAFACED Savings' && t.domain.version === '1' && same(t.domain.verifyingContract, at);

export interface Read {
  readonly person: string;
  readonly keep: Dec;
  readonly most: Dec;
  /** The dollars of that network, as the page has them. */
  readonly dollars: Overview['dollars'];
}
/** The plan alone, or with the two permissions that it needs the first time. */
export async function wrongPlan(all: readonly ToSign[], plan: SavingsPlan, read: Read): Promise<string | null> {
  const of = (part: SignPart): Words | undefined => all.find((one) => one.part === part)?.typedData;
  const [words, dollars, shares] = [of('plan'), of('dollars'), of('shares')];
  const { now: at } = await contractsFor(read.dollars),
    now = Math.floor(Date.now() / 1000);
  if (!words || all.length !== (dollars && shares ? 3 : 1) || !is('SavingsPlan', words) || !isOurs(words, at)) return OTHER;
  const m = words.message;
  if (!same(m['person'], read.person)) return 'This request is for another wallet. Open that wallet and try again.';
  if (m['keep'] !== String(units(read.keep)) || m['most'] !== String(units(read.most)))
    return 'The amounts don’t match what you reviewed. Nothing was signed.';
  const ends = Number(m['endsAt']);
  if (ends * 1000 !== Date.parse(plan.until) || ends > now + LONGEST_PLAN)
    return 'The approval lasts longer than you reviewed. Nothing was signed.';
  if (!dollars || !shares) return null;
  const fits = [dollars, shares].every(
    (one) =>
      is('Permit', one) &&
      same(one.message['owner'], read.person) &&
      same(one.message['spender'], at) &&
      Number(one.message['deadline']) <= now + LONGEST_PERMIT,
  );
  return fits && same(dollars.domain.verifyingContract, read.dollars.token) && same(shares.domain.verifyingContract, m['pool'])
    ? null
    : OTHER;
}
export async function wrongStop(all: readonly ToSign[], read: Pick<Read, 'person' | 'dollars'>): Promise<string | null> {
  const [one, ...more] = all,
    { now, before } = await contractsFor(read.dollars);
  return one?.part === 'stop' &&
    more.length === 0 &&
    is('StopSavings', one.typedData) &&
    [now, ...before].some((at) => isOurs(one.typedData, at)) &&
    same(one.typedData.message['person'], read.person)
    ? null
    : OTHER;
}
