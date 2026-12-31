import type { Notice } from './town.js';

/** One notice about a purchase, as somebody outside the bank saw it: what the issuer said and what it heard back. */
export interface Heard {
  readonly notice: Notice;
  /** `yes`: the bank took it. Of a question whether somebody may pay it says what the bank answered. Null: nobody knows whether the bank has it. */
  took: boolean | null;
  approved: boolean | null;
  /** When the bank was first asked, and when somebody first knew what it did. */
  readonly first: number;
  /** It was asked more than once before anybody knew, so it can have taken effect at any of those moments. */
  last: number;
}
/** What the person has less because of it, in cents: set aside for the shop, and gone to it. */
export interface Stands {
  readonly held: bigint;
  readonly paid: bigint;
}
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const notLess = (a: bigint): bigint => (a > 0n ? a : 0n);

/**
 * By the promise alone, and not by how the bank does it: nobody pays more than they said yes to, or more than the shop kept in the end. A shop that takes
 * more than was set aside gets the rest from the programme, and what it sends back goes to the programme first.
 */
function standsAfter(all: readonly Heard[]): Stands {
  let [held, covered, taken, back, won] = [0n, 0n, 0n, 0n, 0n];
  for (const { notice, approved } of all) {
    const cents = BigInt(notice.minor);
    if (notice.is === 'ask' && approved === true) held = cents;
    if (notice.is === 'advice' && notice.approved === false) held = 0n;
    if (notice.is === 'released') held -= least(held, cents);
    if (notice.is === 'cleared') {
      const now = least(held, cents);
      [covered, taken, held] = [covered + now, taken + cents, notice.last === true ? 0n : held - now];
    }
    if (notice.is === 'refund') back += cents;
    if (notice.is === 'won') won += cents;
  }
  return { held, paid: notLess(least(covered, notLess(taken - back)) - won) };
}

export class Purchase {
  readonly heard: Heard[] = [];
  constructor(
    readonly id: string,
    readonly card: string,
  ) {}
  /** All that can be true now. Where nobody knows whether the bank has a notice, both are. */
  stands(): readonly Stands[] {
    const told = this.heard.filter((one) => one.took !== false);
    const open = told.filter((one) => one.took === null);
    const ways: Stands[] = [];
    const orders = [told, [...told].sort((a, b) => a.last - b.last)];
    // More than this many unanswered at once doesn't happen: a shop waits for its answer.
    const most = Math.min(open.length, 6);
    for (let way = 0; way < 2 ** most; way++) {
      const isIn = (one: Heard): boolean => one.took === true || ((way >> open.indexOf(one)) & 1) === 1;
      for (const yes of open.some((one) => one.notice.is === 'ask' && isIn(one)) ? [true, false] : [false])
        for (const order of orders)
          ways.push(standsAfter(order.filter(isIn).map((one) => (one.took === null ? { ...one, approved: yes } : one))));
    }
    return ways.filter((one, i) => ways.findIndex((other) => other.held === one.held && other.paid === one.paid) === i);
  }
  /** What the shop has kept of it, as far as the bank has heard. */
  get kept(): bigint {
    const sum = (is: Notice['is']): bigint =>
      this.heard.filter((one) => one.took === true && one.notice.is === is).reduce((all, one) => all + BigInt(one.notice.minor), 0n);
    return notLess(sum('cleared') - sum('refund'));
  }
  get isSure(): boolean {
    return this.heard.every((one) => one.took !== null);
  }
}
