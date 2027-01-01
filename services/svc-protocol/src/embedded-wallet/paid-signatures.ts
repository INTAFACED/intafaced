import { EmbeddedWalletRefusedError, type EmbeddedWalletStore } from './embedded.js';

export const PAID_SIGNATURES_SPENT = 'wallet.paid_signatures_spent' as const;
/** Nothing more is signed this month, not even a way out. */
export const PAID_SIGNATURES_GONE = 'wallet.paid_signatures_gone' as const;
export const PAID_SIGNATURE_CEILING_UNSET = 'wallet.paid_signature_ceiling_unset' as const;

export const monthOf = (at: Date): string => at.toISOString().slice(0, 7);

function nextMonthStart(month: string): Date {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  start.setUTCMonth(start.getUTCMonth() + 1);
  return start;
}

export interface PaidSignatureTake {
  readonly counted: boolean;
  readonly refused: boolean;
  readonly refusedBy?: 'ceiling' | 'person';
  /** Of everybody, ways out as well. */
  readonly count: number;
  /** How many more this person has after it, of the kind that was asked for. */
  readonly left: number;
}

export function perPersonPaidSignatureCeiling(ceiling: number): number {
  if (ceiling <= 1) return ceiling;
  return Math.min(ceiling - 1, Math.max(1, Math.floor(ceiling / 10)));
}

/** Kept for ways out: so many as `all` for everybody together, which nothing else takes, and they take nothing from what is left beside them. */
export function keptForExits(ceiling: number): { all: number; perPerson: number } {
  return { all: Math.floor(ceiling / 5), perPerson: Math.floor(perPersonPaidSignatureCeiling(ceiling) / 2) };
}

/** Whoever makes a wallet later in the month finds something left too. */
const STILL_TO_COME = 3;
export interface PaidSignatureRoom {
  /** What everybody together may use of this kind. */
  readonly all: number;
  readonly perPerson: number;
  /** Half of it is split evenly among so many people: that part nobody can use up for anybody else. */
  readonly people?: number;
  /** All of it is split so, and not only half. */
  readonly allSure?: true;
}
/** What `room` leaves nobody else can take: the same for each person. */
export const sureOf = ({ all, perPerson, people, allSure }: PaidSignatureRoom): number =>
  people === undefined ? 0 : Math.min(perPerson, Math.floor((allSure ? all : all / 2) / (people + STILL_TO_COME)));

/** What was counted. Ways out and everything else are two kinds, and `all`, `person` and `sureUsed` are of the one that is asked about. */
export interface PaidSignaturesUsed {
  /** Of everybody and both kinds: never more than the month has. */
  readonly count: number;
  readonly all: number;
  readonly person: number;
  /** What the others have used of what is sure for each of them. */
  readonly sureUsed: number;
}

/** The one place that says whether there is room for one more. */
export function roomFor(now: PaidSignaturesUsed, room: PaidSignatureRoom): PaidSignatureTake['refusedBy'] | null {
  if (now.all >= room.all) return 'ceiling';
  if (now.person >= room.perPerson) return 'person';
  return leftOf(now, room) > 0 ? null : 'ceiling';
}
/** How many more there are for this person. */
export function leftOf(now: PaidSignaturesUsed, room: PaidSignatureRoom): number {
  const free = room.all - now.all;
  const sure = sureOf(room);
  const forOthers = room.people === undefined ? 0 : Math.max(0, sure * (room.people + STILL_TO_COME - 1) - now.sureUsed);
  return Math.max(0, Math.min(room.perPerson - now.person, Math.max(Math.min(free, sure - now.person), free - forOthers)));
}

export interface PaidSignatureInput {
  readonly key: string;
  readonly userId: string;
  readonly month: string;
  readonly at: Date;
}
export interface PaidSignaturesOf {
  readonly userId: string;
  readonly month: string;
  /** So many are sure for each person. */
  readonly sure: number;
  readonly exits: boolean;
}
export interface PaidSignatureStore {
  /** Counts it for good, or refuses it. The same key once a month. A person's ways out (`exitKeyStart`) are counted apart from everything else. */
  take(input: PaidSignatureInput, room: PaidSignatureRoom): Promise<PaidSignatureTake>;
  /** Whether one of this person's was ever counted whose key begins in one of two ways. */
  has(userId: string, starts: readonly [string, string]): Promise<boolean>;
  count(month: string): Promise<number>;
  used(of: PaidSignaturesOf): Promise<PaidSignaturesUsed>;
}
/** What `take` answers, once it is known what was used before and whether this one is counted already. */
export function taken(isThere: boolean, now: PaidSignaturesUsed, room: PaidSignatureRoom): PaidSignatureTake {
  if (isThere) return { counted: false, refused: false, count: now.count, left: leftOf(now, room) };
  const refusedBy = roomFor(now, room);
  if (refusedBy) return { counted: false, refused: true, refusedBy, count: now.count, left: 0 };
  const after = { ...now, count: now.count + 1, all: now.all + 1, person: now.person + 1 };
  return { counted: true, refused: false, count: after.count, left: leftOf(after, room) };
}

export class MemoryPaidSignatureStore implements PaidSignatureStore {
  readonly rows = new Map<string, Omit<PaidSignatureInput, 'key'>>();
  async take({ key, userId, month, at }: PaidSignatureInput, room: PaidSignatureRoom): Promise<PaidSignatureTake> {
    const now = this.look({ userId, month, sure: sureOf(room), exits: isExitKey({ key, userId }) });
    const said = taken(this.rows.get(`${month}:${key}`) !== undefined, now, room);
    if (said.counted) this.rows.set(`${month}:${key}`, { userId, month, at });
    return said;
  }
  async has(userId: string, starts: readonly [string, string]) {
    return [...this.rows].some(([key, row]) => row.userId === userId && starts.some((one) => key.startsWith(`${row.month}:${one}`)));
  }
  async used(of: PaidSignaturesOf) {
    return this.look(of);
  }
  private look({ userId, month, sure, exits }: PaidSignaturesOf): PaidSignaturesUsed {
    const every = [...this.rows].filter(([, row]) => row.month === month);
    const all = every.filter(([key, row]) => isExitKey({ key: key.slice(month.length + 1), userId: row.userId }) === exits);
    const others = new Map<string, number>();
    for (const [, row] of all) if (row.userId !== userId) others.set(row.userId, (others.get(row.userId) ?? 0) + 1);
    return {
      count: every.length,
      all: all.length,
      person: all.filter(([, row]) => row.userId === userId).length,
      sureUsed: [...others.values()].reduce((sum, n) => sum + Math.min(n, sure), 0),
    };
  }
  async count(month: string) {
    return [...this.rows.values()].filter((row) => row.month === month).length;
  }
}

export interface PaidSignaturesLine {
  readonly msg: 'protocol.paid_signatures';
  readonly month: string;
  readonly count: number;
  readonly ceiling: number;
  readonly at: string;
}

export interface PaidSignatureDeps {
  store: Pick<EmbeddedWalletStore, 'find' | 'paidFor'>;
  paid: PaidSignatureStore;
  ceiling: () => number | null;
  log?: (line: PaidSignaturesLine) => void;
}

export const paidSignatureKey = (userId: string, key: string) => `paid-signature:${userId}:${key}`;
/** Whoever names a key can't name one of these: `spendPaidSignature` alone writes them. */
export const exitKeyStart = (userId: string) => paidSignatureKey(userId, 'exit:');
const isExitKey = ({ key, userId }: Pick<PaidSignatureInput, 'key' | 'userId'>): boolean => key.startsWith(exitKeyStart(userId));
const plainKey = (key: string): string => key.replace(/^exit:/, 'not-exit:');

const reopens = (month: string): string => `Signing opens again on ${nextMonthStart(month).toISOString().slice(0, 10)} (UTC).`;

export interface PaidSignatureSpent {
  readonly counted: boolean;
  /** This was a way out for which their own share had no room any more, and so many are left. */
  readonly exitsLeft?: number;
}

/** Together they are never more than the month has: what the ways out may use is taken off before anything else may use it. */
const roomsOf = (ceiling: number, people: number) => {
  const kept = keptForExits(ceiling);
  const share: PaidSignatureRoom = { all: ceiling - kept.all, perPerson: perPersonPaidSignatureCeiling(ceiling), people };
  const exits: PaidSignatureRoom = { ...kept, people, allSure: true };
  return { share, exits };
};

/** The wallet that is paid for, and what the month still has. Null: nothing of it is counted. */
async function counts(deps: PaidSignatureDeps, userId: string, address: string) {
  const wallet = await deps.store.find(userId);
  if (!wallet || wallet.test || wallet.address.toLowerCase() !== address.toLowerCase()) return null;
  const ceiling = deps.ceiling();
  if (ceiling === null)
    throw new EmbeddedWalletRefusedError(
      PAID_SIGNATURE_CEILING_UNSET,
      'No monthly limit is set for signatures at your wallet provider, so nothing was prepared and nothing will be signed.',
    );
  return { ceiling, ...roomsOf(ceiling, await deps.store.paidFor()) };
}

type Rooms = NonNullable<Awaited<ReturnType<typeof counts>>>;
const spent = (by: NonNullable<PaidSignatureTake['refusedBy']>, { ceiling, share }: Rooms, month: string): EmbeddedWalletRefusedError =>
  new EmbeddedWalletRefusedError(
    PAID_SIGNATURES_SPENT,
    by === 'person'
      ? `Your monthly share of ${share.perPerson} signatures at the beta's wallet provider is used up, so nothing was prepared and nothing will be signed. ${reopens(month)}`
      : `This month's ${ceiling} signatures at the beta's wallet provider are used up, but for those that are kept for others and to end things, so nothing was prepared and nothing will be signed. ${reopens(month)}`,
  );
const gone = (month: string): EmbeddedWalletRefusedError =>
  new EmbeddedWalletRefusedError(
    PAID_SIGNATURES_GONE,
    `The signatures kept for you to end things are used up, so nothing was prepared and nothing will be signed. ${reopens(month)}`,
  );

/**
 * Whether there would be room for one more. Nothing is counted: whoever only prepares something hasn't signed it. `isExit`: whether this only takes
 * something away. It has to be read in what will be signed, as it is where that is counted.
 */
export async function maySpend(
  deps: PaidSignatureDeps,
  input: { userId: string; address: string; now: Date; isExit?: () => boolean },
): Promise<boolean> {
  const { userId, address, now, isExit } = input;
  const of = await counts(deps, userId, address);
  if (!of) return false;
  const month = monthOf(now);
  const fits = async (room: PaidSignatureRoom, exits: boolean) =>
    roomFor(await deps.paid.used({ userId, month, sure: sureOf(room), exits }), room);
  const by = await fits(of.share, false);
  if (!by) return true;
  if (!isExit?.()) throw spent(by, of, month);
  if (await fits(of.exits, true)) throw gone(month);
  return true;
}

/** Counts one signature for good. `isExit` as above: it is asked when the share is used up, and ways out still have room of their own. */
export async function spendPaidSignature(
  deps: PaidSignatureDeps,
  input: { userId: string; address: string; key: string; now: Date; isExit?: () => Promise<boolean> },
): Promise<PaidSignatureSpent> {
  const { userId, now, isExit } = input;
  const of = await counts(deps, userId, input.address);
  if (!of) return { counted: false };
  const month = monthOf(now);
  const take = async (key: string, room: PaidSignatureRoom) => {
    const took = await deps.paid.take({ key: paidSignatureKey(userId, key), userId, month, at: now }, room);
    deps.log?.({ msg: 'protocol.paid_signatures', month, count: took.count, ceiling: of.ceiling, at: now.toISOString() });
    return took;
  };
  const took = await take(plainKey(input.key), of.share);
  if (!took.refusedBy) return { counted: took.counted };
  if (!isExit || !(await isExit())) throw spent(took.refusedBy, of, month);
  const out = await take(`exit:${input.key}`, of.exits);
  if (out.refusedBy) throw gone(month);
  return { counted: out.counted, exitsLeft: out.left };
}

/** Whether one was counted under a key that begins so, as an ordinary one or as a way out. Where nothing may be signed at all, this refuses. */
export async function wasCounted(
  deps: PaidSignatureDeps,
  { userId, address, starts }: { userId: string; address: string; starts: string },
) {
  if (!(await counts(deps, userId, address))) return false;
  return deps.paid.has(userId, [paidSignatureKey(userId, plainKey(starts)), paidSignatureKey(userId, `exit:${starts}`)]);
}

export interface PaidSignaturesLeft {
  readonly left: number;
  readonly exits: number;
  /** When all of them are there again. */
  readonly again: string;
}
/** What a person's page says before the last few. Null: nothing is counted for them. */
export async function paidSignaturesLeft(
  deps: Pick<PaidSignatureDeps, 'paid' | 'ceiling' | 'store'>,
  { userId, now }: { userId: string; now: Date },
): Promise<PaidSignaturesLeft | null> {
  const ceiling = deps.ceiling();
  if (ceiling === null) return null;
  const month = monthOf(now);
  const { share, exits } = roomsOf(ceiling, await deps.store.paidFor());
  const left = async (room: PaidSignatureRoom, isExits: boolean) =>
    leftOf(await deps.paid.used({ userId, month, sure: sureOf(room), exits: isExits }), room);
  return { left: await left(share, false), exits: await left(exits, true), again: nextMonthStart(month).toISOString() };
}

export function paidSignatureCeilingFromSetting(raw: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  if (!/^[1-9]\d{0,6}$/.test(value))
    throw new Error('PROTOCOL_PAID_SIGNATURES_PER_MONTH must be a whole number of at least 1. Refusing to boot.');
  return Number(value);
}
