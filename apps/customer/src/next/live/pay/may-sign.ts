/**
 * What a wallet may be asked to sign for money between people: for each act the one message it is, down to every field. Whatever isn't written here is
 * refused, also when our own service asks for it, so a wallet signs what the person read or nothing. Null: it is exactly that.
 */
import { TEST_NETWORKS, type Repeat, type ToSign } from '@intafaced/personal-pay-contract';
import type { Dec } from '../../plug';
import { dec, str } from '../../../data/decimal';

type Words = ToSign['typedData'];
type Fields = readonly (readonly [string, string])[];
const MOVES: Fields = [
  ['from', 'address'],
  ['to', 'address'],
  ['value', 'uint256'],
  ['validAfter', 'uint256'],
  ['validBefore', 'uint256'],
  ['nonce', 'bytes32'],
];
/** Every kind there is, with its fields in order. */
const KINDS = {
  TransferWithAuthorization: MOVES,
  ReceiveWithAuthorization: MOVES,
  CancelAuthorization: [
    ['authorizer', 'address'],
    ['nonce', 'bytes32'],
  ],
  FromSavings: [
    ['payment', 'bytes32'],
    ['person', 'address'],
    ['pool', 'address'],
    ['amount', 'uint256'],
    ['mostShares', 'uint256'],
  ],
  Permit: [
    ['owner', 'address'],
    ['spender', 'address'],
    ['value', 'uint256'],
    ['nonce', 'uint256'],
    ['deadline', 'uint256'],
  ],
  TakeBack: [['link', 'bytes32']],
  Claim: [
    ['link', 'bytes32'],
    ['to', 'address'],
  ],
} as const satisfies Record<string, Fields>;
type Kind = keyof typeof KINDS;

const NUMBER = /^0x[0-9a-f]{64}$/i;
const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase();
export const units = (x: Dec): bigint => (dec(x) ?? 0n) / 10n ** 12n;
export const ofUnits = (x: bigint): Dec => str(x * 10n ** 12n);
const seconds = (ms: number): string => String(Math.floor(ms / 1000));

/** Where the real dollars are. Only a build for real money has them, and only what is bought by a link hands them in (`get-paid/may-sign.ts`). */
export interface RealDollars {
  readonly chainId: number;
  readonly token: string;
}
const isTheReal = ({ chainId, contract, real }: { chainId: number; contract: string; real?: RealDollars | null }): boolean =>
  import.meta.env['VITE_MONEY'] === 'real' && real != null && real.chainId === chainId && same(contract, real.token);

/** This kind and no other, for this contract on this network, with its fields and no more. */
function is(
  kind: Kind,
  { domain, types, primaryType, message }: Words,
  at: { chainId: number; contract: string; real?: RealDollars | null },
): boolean {
  const { EIP712Domain: _, ...own } = types,
    fields = KINDS[kind],
    declared = own[kind] ?? [];
  return (
    primaryType === kind &&
    Object.keys(own).length === 1 &&
    declared.length === fields.length &&
    fields.every(([name, type], i) => declared[i]?.name === name && declared[i].type === type && typeof message[name] === 'string') &&
    Object.keys(message).length === fields.length &&
    (at.chainId in TEST_NETWORKS || isTheReal(at)) &&
    domain.chainId === at.chainId &&
    same(domain.verifyingContract, at.contract)
  );
}

export interface Paid {
  readonly amount: Dec;
  readonly times: number;
  readonly from: string;
  readonly chainId: number;
  readonly token: string;
  /** Left out, this stays on test networks. */
  readonly real?: RealDollars | null;
  /** Whose wallet the service says it is, beside the name. */
  readonly to: string;
  /** For each time: from when and until when it can be taken, as the person read it. Null: at once. */
  readonly when: readonly { readonly from: number | null; readonly until: number }[];
}
export function wrongWith(all: readonly ToSign[], of: Paid): string | null {
  if (all.length !== of.times) return 'The signature request doesn’t match what you reviewed. Nothing was signed.';
  const numbers = new Set<string>();
  for (const [i, { typedData: t }] of all.entries()) {
    const m = t.message;
    if (!is('TransferWithAuthorization', t, { chainId: of.chainId, contract: of.token, real: of.real ?? null }))
      return 'The signature request isn’t a dollar payment. Nothing was signed.';
    if (m['value'] !== String(units(of.amount))) return 'The signature request has a different amount. Nothing was signed.';
    if (!same(m['from'], of.from)) return 'This is paid from a different wallet. Open that one, then review it again.';
    if (!same(m['to'], of.to) || same(m['to'], of.from)) return 'The signature request pays someone else. Nothing was signed.';
    const when = of.when[i];
    if (
      !when ||
      m['validAfter'] !== (when.from === null ? '0' : String(BigInt(seconds(when.from)) - 1n)) ||
      m['validBefore'] !== seconds(when.until)
    )
      return 'The signature request has different payment dates. Nothing was signed.';
    if (!NUMBER.test(m['nonce'] ?? '')) return 'The signature request isn’t a dollar payment. Nothing was signed.';
    numbers.add(m['nonce']!.toLowerCase());
  }
  return numbers.size === all.length ? null : 'The signature request doesn’t match what you reviewed. Nothing was signed.';
}
const HOUR = 3_600_000,
  DAY = 24 * HOUR,
  /** How far the clock of this device may be off. */
  OFF = HOUR / 6,
  /** Nobody can be asked for money for longer. */
  LONGEST_ASK = 30 * DAY;
/** What is made now begins now, by the clock of this device and not by what came back. Pressed again within the hour it is still the same one. */
function wrongStart(at: number): string | null {
  const off = at - Date.now();
  if (off > OFF) return 'It could still be paid after the time shown. Nothing was signed. If this device’s clock is wrong, set it first.';
  return off < -HOUR - OFF ? 'This request expired. Nothing was signed. Open the form again.' : null;
}
/** A payment that is made now can be taken for an hour. */
export const wrongEnd = (until: number): string | null => wrongStart(until - HOUR);
/** What somebody asked for: this much, to this name and until then, as it stood in front of whoever pays. */
export function wrongAnswer(
  is: { readonly amount: Dec; readonly to: string | null; readonly ends: number },
  read: { readonly amount: Dec; readonly to: string | null; readonly ends: number | null; readonly asked: boolean },
): string | null {
  if (dec(is.amount) !== dec(read.amount)) return 'The amount changed since you reviewed it. Nothing was signed. Review it again.';
  if (is.to === null || !same(is.to, read.to ?? '')) return 'The name changed since you reviewed it. Nothing was signed. Review it again.';
  if (!read.asked) return wrongEnd(is.ends);
  return (read.ends === null || read.ends === is.ends) && is.ends <= Date.now() + LONGEST_ASK + OFF
    ? null
    : 'The payment date changed since you reviewed it. Nothing was signed. Review it again.';
}
/**
 * A repeat that came back as it was typed: the first one now, each of the others a day, a week or a month after the one before, and none of them to be
 * taken any more when its next one begins, or after three days.
 */
export function wrongRepeat(r: Repeat, typed: { readonly every: Repeat['every']; readonly times: number }): string | null {
  const starts = r.payments.map((p) => Date.parse(p.startsAt)),
    [least, most, open] = typed.every === 'day' ? [1, 1, 1] : typed.every === 'week' ? [7, 7, 3] : [28, 31, 3],
    lasts = r.payments.map((p, i) => Date.parse(p.payment.payBefore) - starts[i]!);
  const fits =
    r.every === typed.every &&
    r.times === typed.times &&
    starts.length === typed.times &&
    starts.slice(1).every((at, i) => at - starts[i]! >= least * DAY && at - starts[i]! <= most * DAY) &&
    lasts.every((ms) => ms > 0 && ms <= open * DAY);
  return fits ? wrongStart(starts[0]!) : 'The dates don’t match the ones you chose. Nothing was signed.';
}

export interface LinkPut {
  readonly amount: Dec;
  readonly from: string;
  readonly chainId: number;
  readonly token: string;
  /** The address that goes with the secret in the link. */
  readonly key: string;
  readonly openUntil: number;
  /** For how many days the person chose to leave it open. */
  readonly days: number;
}
/** The contract for links can only be at one address, which follows from its code. So nobody has to be asked where it is. */
export async function linksAt(token: string): Promise<string> {
  const { LONGEST_LINK, vaultAddress } = await import('@intafaced/personal-pay-vault');
  return vaultAddress(token as `0x${string}`, LONGEST_LINK).toLowerCase();
}
export async function wrongWithLink(all: readonly ToSign[], of: LinkPut): Promise<string | null> {
  const [first, ...more] = all;
  if (!first || more.length) return 'The signature request doesn’t match what you reviewed. Nothing was signed.';
  const { typedData: t } = first,
    m = t.message,
    vault = await linksAt(of.token),
    until = BigInt(seconds(of.openUntil)),
    madeAt = until - BigInt(of.days) * 86_400n;
  if (!is('ReceiveWithAuthorization', t, { chainId: of.chainId, contract: of.token }))
    return 'The signature request isn’t a dollar payment. Nothing was signed.';
  if (m['value'] !== String(units(of.amount))) return 'The signature request has a different amount. Nothing was signed.';
  if (!same(m['from'], of.from)) return 'This is paid from a different wallet. Open that one, then review it again.';
  if (!same(m['to'], vault)) return 'The signature request pays someone else. Nothing was signed.';
  // From the moment it was made its money has an hour to get into the contract.
  if (m['validAfter'] !== '0' || m['validBefore'] !== String(madeAt + BigInt(seconds(HOUR))))
    return 'The signature request has different payment dates. Nothing was signed.';
  const late = wrongStart(Number(madeAt) * 1000);
  if (late) return late;
  return same(m['nonce'], await numberOfLink(of)) ? null : 'The signature request isn’t for this link. Nothing was signed.';
}
/** It is made of the sender, the secret of this very link, the amount and the end. So it stands for no other one. */
export async function numberOfLink(of: Omit<LinkPut, 'days'>): Promise<string> {
  const { linkId } = await import('@intafaced/personal-pay-vault');
  return linkId(
    { chainId: of.chainId, vault: (await linksAt(of.token)) as `0x${string}` },
    {
      sender: of.from as `0x${string}`,
      claimKey: of.key as `0x${string}`,
      amount: units(of.amount),
      expiresAt: BigInt(seconds(of.openUntil)),
    },
  );
}

export interface Undone {
  readonly from: string;
  readonly chainId: number;
  readonly token: string;
}
const NOT_THAT = 'The signature request doesn’t match what you pressed. Nothing was signed.';
/**
 * Stopping takes numbers away from one's own wallet, one for each payment of it that can still be taken. The number follows from the payment, so it is
 * worked out here: under the id its payer chose, or under the one it has at the service.
 */
export async function wrongStop(
  all: readonly ToSign[],
  ids: ReadonlySet<string>,
  of: Undone & { readonly person: string },
): Promise<string | null> {
  const { nonceOf, ownId } = await import('@intafaced/personal-pay-vault');
  const fits = all.every(
    ({ id, typedData: t }) =>
      ids.has(id) && isCancel(t, of) && [nonceOf(id), nonceOf(ownId(of.person, id))].some((one) => same(t.message['nonce'], one)),
  );
  return all.length > 0 && new Set(all.map((x) => x.id)).size === all.length && fits ? null : NOT_THAT;
}
const isCancel = (t: Words, of: Undone): boolean =>
  is('CancelAuthorization', t, { chainId: of.chainId, contract: of.token }) && same(t.message['authorizer'], of.from);
/** A link comes back by two of them: one brings its money back, the other makes sure that nobody can put it in again. Both carry the number of that link. */
export async function wrongTakeBack(all: readonly ToSign[], of: Undone & { readonly number: string }): Promise<string | null> {
  const [back, cancel, ...more] = all;
  if (!back || !cancel || more.length) return NOT_THAT;
  const at = { chainId: of.chainId, contract: await linksAt(of.token) },
    fits =
      is('TakeBack', back.typedData, at) &&
      isCancel(cancel.typedData, of) &&
      same(of.number, back.typedData.message['link']!) &&
      same(of.number, cancel.typedData.message['nonce']!);
  return fits ? null : NOT_THAT;
}
/** The key of a link says one thing: its money goes to the wallet of whoever holds it here. */
export async function wrongClaim(t: Words, of: Undone): Promise<string | null> {
  const at = { chainId: of.chainId, contract: await linksAt(of.token) };
  return is('Claim', t, at) && NUMBER.test(t.message['link'] ?? '') && same(t.message['to'], of.from)
    ? null
    : 'It would go to a wallet that isn’t yours. Nothing was collected.';
}

/** A payment out of their own wallet to a partner who makes it, as it stood in front of them. */
export interface SpendSeen {
  readonly id: string;
  readonly from: string;
  readonly amount: Dec;
  /** Every word they said yes to. Its hash is in the number that is signed. */
  readonly agreed: string;
  /** How long its way lets the dollars wait for the partner, in seconds. */
  readonly waits: number;
  readonly terms: {
    readonly chainId: number;
    readonly token: string;
    readonly partner: string;
    readonly guard: string;
    readonly ours: Dec;
    readonly until: string;
    /** The partner's signature under `partner`, where that is an address for this payment alone. */
    readonly straight?: string | undefined;
  };
  /** What they read that comes out of their savings, and what has to be signed for it. */
  readonly savings?: { readonly amount: Dec; readonly part: Words; readonly shares: Words | null } | undefined;
}
/**
 * The dollars go straight to the partner, and nothing calls them back. So the address has to carry a signature of a partner that this app knows, for this
 * payment, this wallet, this amount and this end, and the number that is signed stands for every word they read.
 */
async function wrongStraight(typed: Words, { id, from, amount, agreed, terms }: SpendSeen, signature: string): Promise<string | null> {
  const { isGiven, straightId, NO_GUARD } = await import('@intafaced/personal-pay-vault');
  const m = typed.message,
    hex = (text: string) => text as `0x${string}`,
    { chainId, token, partner } = terms,
    until = BigInt(terms.until),
    place = { chainId, token: hex(token), payment: id, from: hex(from), to: hex(partner), amount: units(amount), until };
  if (!is('TransferWithAuthorization', typed, { chainId, contract: token }))
    return 'The signature request isn’t a dollar payment. Nothing was signed.';
  if (m['value'] !== String(place.amount)) return 'The signature request has a different amount. Nothing was signed.';
  if (!same(m['from'], from)) return 'This is paid from a different wallet. Open that one, then review it again.';
  if (!same(m['to'], partner) || same(partner, from) || !(await isGiven(place, hex(signature))))
    return 'This address isn’t confirmed by the partner that pays the shop. Nothing was signed.';
  if (m['validAfter'] !== '0' || !/^\d{1,12}$/.test(m['validBefore'] ?? '') || BigInt(m['validBefore']!) > until)
    return 'It could still be paid after the time shown. Nothing was signed. If this device’s clock is wrong, set it first.';
  return same(m['nonce'], straightId(place, agreed)) && units(terms.ours) === 0n && same(terms.guard, NO_GUARD)
    ? null
    : 'The signature request doesn’t match what you reviewed. Nothing was signed.';
}
/** The dollars go into our contract and nowhere else, and the number they go under fits this payment alone: its text, its partner, our part and its end. */
export async function wrongSpend(all: readonly ToSign[], seen: SpendSeen): Promise<string | null> {
  const { id, from, amount, agreed, waits, terms, savings } = seen,
    [first, ...more] = all;
  if (!first || more.length || first.id !== id) return 'The signature request doesn’t match what you reviewed. Nothing was signed.';
  if (terms.straight !== undefined)
    return savings
      ? 'The signature request takes a different amount from your savings. Nothing was signed.'
      : wrongStraight(first.typedData, seen, terms.straight);
  const { payOnceAddress, payTogetherAddress, purposeOf, spendId } = await import('@intafaced/personal-pay-vault');
  const m = first.typedData.message,
    hex = (text: string) => text as `0x${string}`,
    { chainId } = terms,
    pay = payOnceAddress(hex(terms.token)),
    [until, before] = [BigInt(terms.until), /^\d{1,12}$/.test(m['validBefore'] ?? '') ? BigInt(m['validBefore']!) : 0n],
    now = BigInt(seconds(Date.now())),
    slack = BigInt(seconds(HOUR + OFF));
  if (!is('ReceiveWithAuthorization', first.typedData, { chainId, contract: terms.token }))
    return 'The signature request isn’t a dollar payment. Nothing was signed.';
  if (m['value'] !== String(units(amount))) return 'The signature request has a different amount. Nothing was signed.';
  if (!same(m['from'], from)) return 'This is paid from a different wallet. Open that one, then review it again.';
  if (!same(m['to'], pay)) return 'The signature request pays someone else. Nothing was signed.';
  if (m['validAfter'] !== '0' || before > now + slack || until > now + BigInt(waits) + slack)
    return 'It could still be paid after the time shown. Nothing was signed. If this device’s clock is wrong, set it first.';
  const number = spendId(
    { chainId, pay },
    {
      ...{ payer: hex(from), partner: hex(terms.partner), guard: hex(terms.guard), purpose: purposeOf(id, agreed) },
      ...{ amount: units(amount), ours: units(terms.ours), until },
    },
  );
  if (!same(m['nonce'], number)) return 'The signature request doesn’t match what you reviewed. Nothing was signed.';
  if (!savings) return null;
  // That contract can only be at one address too. It takes this much out of savings for this payment alone, and only it can put the payment in.
  const together = payTogetherAddress(pay),
    { part, shares } = savings,
    p = part.message,
    late = (shares?.message['deadline'] ?? '0') as string;
  const isPart =
    same(terms.guard, together) &&
    is('FromSavings', part, { chainId, contract: together }) &&
    same(p['payment'], number) &&
    same(p['person'], from) &&
    p['amount'] === String(units(savings.amount)) &&
    units(savings.amount) <= units(amount);
  const mayTake =
    shares === null ||
    (is('Permit', shares, { chainId, contract: p['pool'] ?? '' }) &&
      !same(p['pool'], terms.token) &&
      same(shares.message['owner'], from) &&
      same(shares.message['spender'], together) &&
      /^\d{1,12}$/.test(late) &&
      BigInt(late) <= now + slack);
  return isPart && mayTake ? null : 'The signature request takes a different amount from your savings. Nothing was signed.';
}
