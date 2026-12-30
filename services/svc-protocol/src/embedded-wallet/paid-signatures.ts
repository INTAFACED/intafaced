import { EmbeddedWalletRefusedError, type EmbeddedWalletStore } from './embedded.js';

export const PAID_SIGNATURES_SPENT = 'wallet.paid_signatures_spent' as const;
/** Nothing more is signed this month, not even a way out. */
export const PAID_SIGNATURES_GONE = 'wallet.paid_signatures_gone' as const;
/** So many of theirs are being made right now that their share could be used up by them. */
export const PAID_SIGNATURES_OPEN = 'wallet.paid_signatures_open' as const;
export const PAID_SIGNATURE_CEILING_UNSET = 'wallet.paid_signature_ceiling_unset' as const;

export const monthOf = (at: Date): string => at.toISOString().slice(0, 7);

function nextMonthStart(month: string): Date {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  start.setUTCMonth(start.getUTCMonth() + 1);
  return start;
}

/** So long a place is kept for a signature that somebody is about to make. Whoever turns their passkey away, or makes one up, has used nothing after it. */
export const HOLD_MS = 10 * 60_000;
/** A place that nobody used is thrown away once it can't matter any more. */
const LAPSED_MS = 24 * 3_600_000;

export interface PaidSignatureTake {
  readonly counted: boolean;
  readonly refused: boolean;
  /** `open`: their share isn't used up, but so many of theirs are being made right now that it could be. */
  readonly refusedBy?: 'ceiling' | 'person' | 'open';
  readonly count: number;
  /** How many ways out this person has used of those kept for them. Only when one was asked for. */
  readonly exits?: number;
}

export function perPersonPaidSignatureCeiling(ceiling: number): number {
  if (ceiling <= 1) return ceiling;
  return Math.min(ceiling - 1, Math.max(1, Math.floor(ceiling / 10)));
}

/** Kept for ways out. `perPerson` of them each person has whatever the others did; so many as `all` the rest of the month leaves free for that. */
export function keptForExits(ceiling: number): { all: number; perPerson: number } {
  return { all: Math.floor(ceiling / 10), perPerson: Math.floor(perPersonPaidSignatureCeiling(ceiling) / 2) };
}

/** Whoever makes a wallet later in the month finds something left too. */
const STILL_TO_COME = 3;
export interface PaidSignatureRoom {
  /** What everybody together may use, ways out aside. */
  readonly all: number;
  readonly perPerson: number;
  /** Half of it is split evenly among so many people: that part nobody can use up for anybody else. */
  readonly people?: number;
}
/** What `room` leaves nobody else can take: the same for each person. */
export const sureOf = ({ all, perPerson, people }: PaidSignatureRoom): number =>
  people === undefined ? 0 : Math.min(perPerson, Math.floor(all / 2 / (people + STILL_TO_COME)));

/** `used` ones were really made; `open` ones may be, for a short while yet. */
export interface PaidSignaturesUsed {
  /** Of everybody, ways out as well. */
  readonly count: number;
  /** Of everybody, without the ways out. */
  readonly all: number;
  readonly person: number;
  readonly open: number;
  readonly exits: number;
  readonly openExits: number;
  /** What the others have used of what is sure for each of them. */
  readonly sureUsed: number;
}

/** The one place that says whether there is room for one more. */
export function roomFor(exit: boolean, now: PaidSignaturesUsed, room: PaidSignatureRoom): PaidSignatureTake['refusedBy'] | null {
  if (!exit && now.all >= room.all) return 'ceiling';
  const [used, open] = exit ? [now.exits, now.openExits] : [now.person, now.open];
  if (used + open >= room.perPerson) return used >= room.perPerson ? 'person' : 'open';
  // Nobody else's use closes the way out.
  return exit || leftOf(now, room) > 0 ? null : 'ceiling';
}
/** How many more the pot has for this person, their own share aside. */
function leftOf(now: PaidSignaturesUsed, room: PaidSignatureRoom): number {
  const free = room.all - now.all;
  const sure = sureOf(room);
  const forOthers = room.people === undefined ? 0 : Math.max(0, sure * (room.people + STILL_TO_COME - 1) - now.sureUsed);
  return Math.max(0, Math.min(free, sure - now.person), free - forOthers);
}

export interface PaidSignatureInput {
  readonly key: string;
  readonly userId: string;
  readonly month: string;
  readonly at: Date;
  /** Only a place is kept until then, unless it is `made`. Without it, it counts for good at once. */
  readonly heldUntil?: Date;
}
export interface PaidSignaturesOf {
  readonly userId: string;
  readonly month: string;
  readonly at: Date;
  /** So many are sure for each person. */
  readonly sure: number;
}
export interface PaidSignatureStore {
  /** A person's ways out (`exitKeyStart`) are counted apart from everything else. */
  take(input: PaidSignatureInput, room: PaidSignatureRoom): Promise<PaidSignatureTake>;
  /** This one was really made: its place stays for good. False: nobody ever kept one for it. */
  made(userId: string, keys: readonly string[]): Promise<boolean>;
  /** Everybody's that were made. */
  count(month: string): Promise<number>;
  used(of: PaidSignaturesOf): Promise<PaidSignaturesUsed>;
}
export const oldPlaces = (at: Date): Date => new Date(at.getTime() - LAPSED_MS);

interface Place {
  readonly userId: string;
  readonly month: string;
  readonly at: Date;
  readonly heldUntil: Date | null;
}
export class MemoryPaidSignatureStore implements PaidSignatureStore {
  readonly rows = new Map<string, Place>();
  async take(input: PaidSignatureInput, room: PaidSignatureRoom): Promise<PaidSignatureTake> {
    const { key, userId, month, at, heldUntil = null } = input;
    for (const [old, row] of this.rows) if (row.userId === userId && row.heldUntil && row.heldUntil <= oldPlaces(at)) this.rows.delete(old);
    const now = this.look({ userId, month, at, sure: sureOf(room) });
    const exit = isExitKey(input);
    const lane = exit ? { exits: now.exits + now.openExits } : {};
    const there = this.rows.get(key);
    const stands = there?.month === month && (there.heldUntil === null || there.heldUntil > at);
    if (stands && (there.heldUntil === null || heldUntil)) return { counted: false, refused: false, count: now.count, ...lane };
    const refusedBy = stands ? null : roomFor(exit, now, room);
    if (refusedBy) return { counted: false, refused: true, refusedBy, count: now.count, ...lane };
    this.rows.set(key, { userId, month, at, heldUntil });
    return {
      counted: true,
      refused: false,
      count: now.count + (heldUntil ? 0 : 1),
      ...(exit ? { exits: now.exits + now.openExits + (stands ? 0 : 1) } : {}),
    };
  }
  async made(userId: string, keys: readonly string[]) {
    const mine = [...this.rows].filter(([key, row]) => row.userId === userId && keys.includes(key));
    for (const [key, row] of mine) this.rows.set(key, { ...row, heldUntil: null });
    return mine.length > 0;
  }
  async used(of: PaidSignaturesOf) {
    return this.look(of);
  }
  private look({ userId, month, at, sure }: PaidSignaturesOf): PaidSignaturesUsed {
    const all = [...this.rows]
      .filter(([, row]) => row.month === month)
      .map(([key, row]) => ({ ...row, exit: isExitKey({ key, userId: row.userId }) }));
    const made = all.filter((row) => row.heldUntil === null);
    const open = all.filter((row) => row.userId === userId && row.heldUntil !== null && row.heldUntil > at);
    const others = new Map<string, number>();
    for (const row of made) if (!row.exit && row.userId !== userId) others.set(row.userId, (others.get(row.userId) ?? 0) + 1);
    const mine = made.filter((row) => row.userId === userId);
    return {
      count: made.length,
      all: made.filter((row) => !row.exit).length,
      person: mine.filter((row) => !row.exit).length,
      open: open.filter((row) => !row.exit).length,
      exits: mine.filter((row) => row.exit).length,
      openExits: open.filter((row) => row.exit).length,
      sureUsed: [...others.values()].reduce((sum, n) => sum + Math.min(n, sure), 0),
    };
  }
  async count(month: string) {
    return [...this.rows.values()].filter((row) => row.month === month && row.heldUntil === null).length;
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

const roomsOf = (ceiling: number, people: number) => {
  const kept = keptForExits(ceiling);
  const share: PaidSignatureRoom = { all: ceiling - kept.all, perPerson: perPersonPaidSignatureCeiling(ceiling), people };
  return { share, exits: { all: ceiling, perPerson: kept.perPerson } satisfies PaidSignatureRoom };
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

function refusal(
  by: NonNullable<PaidSignatureTake['refusedBy']>,
  { ceiling, month, share }: { ceiling: number; month: string; share: number },
): EmbeddedWalletRefusedError {
  if (by === 'open')
    return new EmbeddedWalletRefusedError(
      PAID_SIGNATURES_OPEN,
      `So many of your confirmations are still open that nothing more was prepared. Try again in ${HOLD_MS / 60_000} minutes.`,
    );
  return new EmbeddedWalletRefusedError(
    PAID_SIGNATURES_SPENT,
    by === 'person'
      ? `Your monthly share of ${share} signatures at the beta's wallet provider is used up, so nothing was prepared and nothing will be signed. ${reopens(month)}`
      : `This month's ${ceiling} signatures at the beta's wallet provider are used up, but for those that are kept for others and to end things, so nothing was prepared and nothing will be signed. ${reopens(month)}`,
  );
}

/** Whether there would be room for one more. Nothing is counted: whoever only prepares something hasn't signed it. */
export async function maySpend(deps: PaidSignatureDeps, input: { userId: string; address: string; now: Date }): Promise<boolean> {
  const { userId, address, now } = input;
  const of = await counts(deps, userId, address);
  if (!of) return false;
  const month = monthOf(now);
  const by = roomFor(false, await deps.paid.used({ userId, month, at: now, sure: sureOf(of.share) }), of.share);
  if (by) throw refusal(by, { ceiling: of.ceiling, month, share: of.share.perPerson });
  return true;
}

/**
 * Counts one signature. `hold`: only a place is kept for it for a short while, until `signatureMade` says that it was really made. `isExit`: whether this
 * only takes something away. It is asked when the share is used up, and ways out still have room of their own.
 */
export async function spendPaidSignature(
  deps: PaidSignatureDeps,
  input: { userId: string; address: string; key: string; now: Date; hold?: boolean; isExit?: () => Promise<boolean> },
): Promise<PaidSignatureSpent> {
  const { userId, now, isExit } = input;
  const of = await counts(deps, userId, input.address);
  if (!of) return { counted: false };
  const { ceiling, share, exits } = of;
  const month = monthOf(now);
  const heldUntil = input.hold ? { heldUntil: new Date(now.getTime() + HOLD_MS) } : {};
  const take = async (key: string, room: PaidSignatureRoom) => {
    const took = await deps.paid.take({ key: paidSignatureKey(userId, key), userId, month, at: now, ...heldUntil }, room);
    deps.log?.({ msg: 'protocol.paid_signatures', month, count: took.count, ceiling, at: now.toISOString() });
    return took;
  };
  const took = await take(plainKey(input.key), share);
  if (!took.refusedBy) return { counted: took.counted };
  if (!isExit || !(await isExit())) throw refusal(took.refusedBy, { ceiling, month, share: share.perPerson });
  const out = await take(`exit:${input.key}`, exits);
  if (!out.refusedBy) return { counted: out.counted, exitsLeft: Math.max(0, exits.perPerson - (out.exits ?? 0)) };
  if (out.refusedBy === 'open') throw refusal('open', { ceiling, month, share: share.perPerson });
  throw new EmbeddedWalletRefusedError(
    PAID_SIGNATURES_GONE,
    `The ${exits.perPerson} signatures kept for you to end things are used up, so nothing was prepared and nothing will be signed. ${reopens(month)}`,
  );
}

/** It was really made, and shown to us: from now on it counts. False: nobody ever asked for it. */
export const signatureMade = (deps: Pick<PaidSignatureDeps, 'paid'>, userId: string, key: string): Promise<boolean> =>
  deps.paid.made(
    userId,
    [plainKey(key), `exit:${key}`].map((one) => paidSignatureKey(userId, one)),
  );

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
  const used = await deps.paid.used({ userId, month, at: now, sure: sureOf(share) });
  return {
    left: Math.max(0, Math.min(share.perPerson - used.person, leftOf(used, share))),
    exits: Math.max(0, exits.perPerson - used.exits),
    again: nextMonthStart(month).toISOString(),
  };
}

export function paidSignatureCeilingFromSetting(raw: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  if (!/^[1-9]\d{0,6}$/.test(value))
    throw new Error('PROTOCOL_PAID_SIGNATURES_PER_MONTH must be a whole number of at least 1. Refusing to boot.');
  return Number(value);
}
