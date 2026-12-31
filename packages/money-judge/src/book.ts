import { hexOf } from '@intafaced/feature-kit';
import { lower, secondOf, type Block, type Movement, type Usdc, type World } from '@intafaced/pretend-chain';
import { formatUnits, parseUnits, type Address, type Hex } from 'viem';
import type { LinkVault, VaultLink } from './link-vault.js';
import type { Human } from './people.js';

/** What has to be true on every day, whatever breaks. `packages/money-judge/README.md` says each in a sentence. */
export type Rule =
  | '1 once'
  | '2 as signed'
  | '3 free'
  | '4 receipts'
  | '5 ours'
  | '6 off'
  | '7 private'
  | '8 settles'
  /** It said for certain that nothing moved, and it did. Whoever reads that pays again. */
  | '9 a no is a no';
export interface Complaint {
  readonly rule: Rule;
  readonly step: number;
  readonly text: string;
}

/** What one person meant to pay once. The judge writes it down itself, and never takes a word of it from the service. */
export interface Deal {
  readonly name: string;
  readonly kind: 'pay' | 'link';
  readonly who: Human;
  /** Whoever it may go to. For a name that changed hands there can be two, until its words are there. */
  payees: Human[];
  readonly units: bigint;
  readonly note: string;
  /** The numbers that were signed for it. A second one could pay a second time. */
  readonly numbers: Hex[];
  validAfter: bigint;
  validBefore: bigint;
  /** The signature has left the wallet: whoever has it can send it, until its time is over or its number is used. */
  signed: boolean;
  /** Signatures that are on their way to the service at this moment. */
  handing: number;
  yes: boolean;
  /** The service refused it, and nothing was on its way any more. Then nothing may move. */
  no: string | null;
  stopping: boolean;
  /** Somebody was told that it never moves any more. */
  over: string | null;
}

export const usd = (units: bigint): string => formatUnits(units, 6);
export const unitsOf = (amount: string): bigint => parseUnits(amount, 6);

/**
 * The judge's own book. It is written from what lies outside of our services only: what people signed, and what the network says about its money. What a
 * service says is held against it, and never written into it.
 */
export class Book {
  step = 0;
  /**
   * The time of the newest block when the network last replaced some. Whoever hasn't seen a later one yet may still have the balance of the one branch
   * and what left it on the other, so what is free says nothing until then.
   */
  replaced = 0;
  readonly complaints: Complaint[] = [];
  readonly log: string[] = [];
  readonly deals: Deal[] = [];
  readonly byNumber = new Map<string, Deal>();
  /** Payments that people made elsewhere, without us. */
  readonly elsewhere = new Set<Hex>();
  /** Whoever signed with a link's key, by the link. */
  readonly collectors = new Map<Hex, Set<Address>>();
  private readonly texts = new Set<string>();
  /** What only some may read: a note, an id, an address. */
  private readonly secrets: { readonly text: string; readonly what: string; readonly may: (who: Human) => boolean }[] = [];

  constructor(
    readonly world: World,
    readonly usdc: Usdc,
    readonly vault: LinkVault,
  ) {}

  /** Hears each line as it is written: for a day that hangs. */
  live: ((line: string) => void) | null = null;
  say(text: string): void {
    this.live?.(text);
    this.log.push(`${this.step} [${this.world.newest.number}] ${text}`);
  }
  complain(rule: Rule, text: string): void {
    if (this.texts.has(rule + text)) return;
    this.texts.add(rule + text);
    this.complaints.push({ rule, step: this.step, text });
    this.say(`!! ${rule}: ${text}`);
  }
  must(rule: Rule, good: boolean, text: () => string): void {
    if (!good) this.complain(rule, text());
  }

  add(deal: Pick<Deal, 'name' | 'kind' | 'who' | 'payees' | 'units' | 'note'>): Deal {
    const all: Deal = {
      ...deal,
      numbers: [],
      validAfter: 0n,
      validBefore: 0n,
      signed: false,
      handing: 0,
      yes: false,
      no: null,
      stopping: false,
      over: null,
    };
    this.deals.push(all);
    return all;
  }
  /** The person is about to sign this number for it. */
  number(deal: Deal, { nonce, validAfter, validBefore }: { nonce: Hex; validAfter: bigint; validBefore: bigint }): void {
    const key = `${deal.who.address}:${lower(nonce)}`;
    const other = this.byNumber.get(key);
    this.must('1 once', other === undefined || other === deal, () => `${deal.name} was to be signed under the number of ${other?.name}`);
    if (!deal.numbers.includes(lower(nonce))) {
      this.must('1 once', !deal.signed, () => `${deal.name} is signed already and was to be signed again under another number`);
      deal.numbers.push(lower(nonce));
      this.byNumber.set(key, deal);
    }
    [deal.validAfter, deal.validBefore] = [validAfter, validBefore];
  }

  // ------------------------------------------------------------------ what the network says

  /** What moved by it, on the branch that wins. */
  moved = (deal: Deal, all = this.usdc.movements()): Movement[] =>
    all.filter((m) => m.from === deal.who.address && m.nonce !== null && deal.numbers.includes(lower(m.nonce)));
  /** Whether a block ever held it, on the branch that wins or on one that was left. */
  everPaid(deal: Deal): boolean {
    const { chain, left } = this.world;
    return [chain, ...left].some((branch) =>
      deal.numbers.some((nonce) => this.usdc.fate(deal.who.address, nonce, branch.newest) === 'used'),
    );
  }
  /** The next time something signed becomes due or is over, in the network's seconds. */
  nextTime(): number | null {
    const now = BigInt(this.world.seconds);
    const times = this.deals
      .filter((d) => d.signed && d.over === null && !this.everPaid(d))
      .flatMap((d) => [d.validAfter + 1n, d.validBefore]);
    const next = times.filter((t) => t > now).sort((a, b) => (a < b ? -1 : 1))[0];
    return next === undefined ? null : Number(next);
  }
  link = (number: Hex | undefined, block?: Block): VaultLink | undefined =>
    number === undefined ? undefined : this.world.stateOf(this.vault, block).get(number);
  /** What a transaction moved, in whichever block that ever was, also in one that the network has replaced since. */
  everMoved(hash: Hex): { from: Address; to: Address; units: bigint; nonce: Hex | null }[] {
    const token = this.usdc.address;
    return this.world.blocksWith(hash).flatMap((block) => {
      const logs = block.mined.find((m) => m.tx.hash === hash)?.logs ?? [];
      return logs.flatMap((log, i) => {
        const [, from, to] = log.topics;
        if (log.address !== token || log.topics.length !== 3 || log.data === '0x' || from === undefined || to === undefined) return [];
        const before = logs[i - 1];
        const nonce = before?.address === token && before.data === '0x' && before.topics[1] === from ? (before.topics[2] ?? null) : null;
        return [{ from: hexOf(`0x${from.slice(-40)}`), to: hexOf(`0x${to.slice(-40)}`), units: BigInt(log.data), nonce }];
      });
    });
  }

  /** After every step: whatever moved was meant, once, and as it was signed. */
  look(): void {
    const all = this.usdc.movements();
    const count = new Map<Deal, number>();
    for (const m of all) {
      const what = `${usd(m.units)} from ${m.from} to ${m.to} in ${m.tx}`;
      if (m.from === this.vault.address) {
        this.leaves(m, what);
        continue;
      }
      if (m.nonce === null) {
        this.must('2 as signed', this.elsewhere.has(m.tx), () => `nobody signed ${what}`);
        continue;
      }
      const deal = this.byNumber.get(`${m.from}:${lower(m.nonce)}`);
      if (deal === undefined) {
        this.complain('2 as signed', `nobody meant ${what}`);
        continue;
      }
      count.set(deal, (count.get(deal) ?? 0) + 1);
      this.must('2 as signed', deal.units === m.units, () => `${deal.name} is ${usd(deal.units)}, and ${what}`);
      const to = deal.kind === 'link' ? [this.vault.address] : deal.payees.map((p) => p.address);
      this.must('2 as signed', to.includes(m.to), () => `${deal.name} went to somebody else: ${what}`);
      this.must('9 a no is a no', deal.no === null, () => `${deal.name} was refused with ${deal.no}, and moved all the same`);
      this.must(
        '9 a no is a no',
        deal.over === null,
        () => `${deal.name} was said to be over for good (${deal.over}), and moved all the same`,
      );
    }
    for (const [deal, times] of count) this.must('1 once', times === 1, () => `${deal.name} moved ${times} times`);
  }
  private leaves(m: Movement, what: string): void {
    const place = this.world.where(m.tx);
    const logs = place?.mined.logs ?? [];
    const own = logs.find((l) => l.address === this.vault.address && l.topics[0] !== undefined);
    const number = own?.topics[1];
    const deal = this.deals.find((d) => d.kind === 'link' && number !== undefined && d.numbers.includes(number));
    const link = this.link(number);
    if (deal === undefined || link === undefined) return this.complain('2 as signed', `no link of anybody's: ${what}`);
    this.must('2 as signed', deal.units === m.units, () => `${deal.name} holds ${usd(deal.units)}, and out went ${what}`);
    const may = m.to === deal.who.address || (number !== undefined && this.collectors.get(number)?.has(m.to) === true);
    this.must('2 as signed', may, () => `${deal.name} was collected by somebody who never opened it: ${what}`);
  }

  // ------------------------------------------------------------------ what can still be promised

  /** The block that somebody means who says "as of" this second: with replaced blocks there can be more than one. */
  blocksAt(second: number): Block[] {
    return [this.world.chain, ...this.world.left].flatMap((branch) => {
      for (let n = branch.top; n >= 0; n--) {
        const block = branch.get(n);
        if (block !== undefined && secondOf(block) <= second) return secondOf(block) === second ? [block] : [];
      }
      return [];
    });
  }
  /** What this person has promised and can still be taken, as this block knows it. A number that was put out of use since then promises nothing. */
  owes(who: Human, block: Block, among: readonly Deal[] = this.deals): bigint {
    const now = BigInt(secondOf(block));
    return among
      .filter((d) => d.who === who && d.yes && d.over === null && d.validAfter < now && d.validBefore > now)
      .filter((d) =>
        d.numbers.every((n) => this.usdc.fate(who.address, n, block) === null && this.usdc.fate(who.address, n) !== 'cancelled'),
      )
      .reduce((sum, d) => sum + d.units, 0n);
  }

  /** Everything that somebody could still count as promised at this block, also what is over and not for good yet. */
  mayOwe(who: Human, block: Block): bigint {
    return this.deals
      .filter((d) => d.who === who && d.signed && d.numbers.every((n) => this.usdc.fate(who.address, n, block) === null))
      .reduce((sum, d) => sum + d.units, 0n);
  }
  /** A service has just taken one more promise of this person. `asked`: the newest block when it was asked. With all the others it has to be there. */
  taken(who: Human, asked: Block, what: string): void {
    const { chain, left } = this.world;
    // A node can be some blocks late, and a block with money in it can have been replaced a moment ago.
    const blocks = [chain, ...left.slice(0, 2)].flatMap((branch) =>
      Array.from({ length: 10 }, (_, i) => branch.get(branch.top - i) ?? []).flat(),
    );
    const most = blocks.map((block) => this.usdc.units(who.address, block)).reduce((a, b) => (a > b ? a : b), 0n);
    const owes = this.owes(who, asked);
    this.must('3 free', owes <= most, () => `with ${what} ${who.key} has promised ${usd(owes)}, and never had more than ${usd(most)}`);
  }

  // ------------------------------------------------------------------ who may read what

  secret(text: string, what: string, may: (who: Human) => boolean): void {
    this.secrets.push({ text: text.toLowerCase(), what, may });
  }
  /** Nothing in an answer to this person is somebody else's alone. */
  reads(who: Human, about: string, { answer, asked }: { answer: string; asked: string }): void {
    const [text, own] = [answer.toLowerCase(), asked.toLowerCase()];
    for (const secret of this.secrets)
      if (text.includes(secret.text) && !own.includes(secret.text) && !secret.may(who))
        this.complain('7 private', `${who.key} read ${secret.what} in ${about}`);
  }
}
