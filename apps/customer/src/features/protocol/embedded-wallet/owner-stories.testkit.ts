/**
 * Who judges the stories of the wallet that opens with a passkey. It stands outside: it sees what was asked, signed and handed in, under whose sign-in, what
 * the network has and what the person was told. It never asks the sender what it thinks, and has its own numbers for what is allowed.
 *
 * The one rule: "nothing was sent" is only ever said when nothing of that press ever arrives, however the story goes on. It holds for a press and for every
 * screen beside it that asks what became of one. It doesn't matter which tab or
 * device sent it, or whether the one that says so could have known: then it has to say that it doesn't know. Whoever hears "nothing was sent" pays again.
 * Two things don't count against it, because nothing that is said can take them into account: what is pressed after the person heard it, and what
 * another device opens with whoever hands in after that one gave the very answer that was waited for here last.
 */
import { createHash } from 'node:crypto';
import * as viem from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import * as testers from '../../../../../../tooling/scripts/local-test-wallet-provider.mjs';
import type { Handed } from './last-sent';
import { CHAIN, network, ourService, type Raw } from './owner-transaction.testkit';
import { providerWords } from './owner-words';
import type { ClientResult, WalletTransaction } from './provider-client';

/** Written down here a second time: a list that lets one of these through by mistake is seen. */
export const PRACTICE = [CHAIN, 84532] as const;
export const REAL_MONEY = [1, 8453, 42161, 10, 137, 999] as const;
const WAIT_MS = 5 * 60_000;
const MOST_FEE = 10n ** 17n;
/** So many blocks have to lie on one before anybody counts on it. */
const SETTLED = 3;

/** The words that somebody pays again after. */
const DENIES = /nothing (?:was|left|of)|never sent|not sent/i;

/** The same keys on every machine, so a seed is the same story everywhere. They hold nothing. */
const keyOf = (name: string) => viem.keccak256(viem.stringToHex(`owner stories: ${name}`));
const accountOf = (name: string) => privateKeyToAccount(keyOf(name));
export type Name = 'alice' | 'bob';
export const PEOPLE = {
  alice: { account: accountOf('alice'), walletId: 'sub-a/wallet' },
  bob: { account: accountOf('bob'), walletId: 'sub-b/wallet' },
} as const;
export const STRANGER = accountOf('stranger');

export interface Press {
  readonly id: number;
  readonly who: Name;
  readonly asked: WalletTransaction;
  /** The page it stands on. Null: it isn't on a screen any more. */
  on: Page | null;
  /** Where it was pressed last. */
  last: Page | null;
  /** What the person heard last. `lost`: nobody can say. */
  said: 'sent' | 'nothing sent' | 'lost' | null;
  /** They were told that pressing it again sends it instead of another one. */
  offered: boolean;
}
/** What this page gave to our service since the sign-in. */
interface GaveIn extends Handed {
  readonly chainId: number;
  /** Whether it may have gone in, as far as this page can tell. */
  maybe: boolean;
  /** Some earlier try of it stayed without a clear answer. */
  tried: boolean;
  /** Our service said no to it, so the next press gets a signature of its own. */
  isOver: boolean;
  /** Whoever hands in had it already, from another page. */
  readonly wasIn: boolean;
  /** Each time that it was handed in and nobody said anything clear. */
  readonly by: Set<Run>;
}
export interface Device {
  readonly name: string;
  /** Whose requests these are. A page can still show somebody else, until it notices. */
  who: Name | null;
  /** For which wallet and network a passkey is asked for right now. */
  prompts: { readonly key: string; readonly page: Page }[];
  readonly locks: Map<string, Page>;
}
/** What went on in one page since the sign-in, or since it was loaded. */
export interface Since {
  readonly gave: GaveIn[];
  /** Of these the person was told that they are sent. */
  readonly sure: Set<string>;
  /** Of these they were told that the next press goes out instead. */
  warned: { readonly chainId: number; readonly nonce: number; readonly to: string; readonly since: number }[];
  /** What our service said last that it handed in, for each network. */
  readonly noted: Map<number, readonly Handed[]>;
  /** The network said here that it has nothing of these. */
  readonly unseen: Set<string>;
  /** For these numbers it wanted more than was offered. */
  readonly little: Set<string>;
}
export const since = (): Since => ({ gave: [], sure: new Set(), warned: [], noted: new Map(), unseen: new Set(), little: new Set() });
export interface Page {
  readonly name: string;
  readonly device: Device;
  /** Who is signed in as far as this page knows. */
  who: Name | null;
  /** How often that changed here. */
  visit: number;
  since: Since;
}
/** One time that a press goes through the sender, or that a screen asks what became of it. */
export interface Run {
  /** It only asks. It signs nothing, hands nothing in and stands in nobody's way. */
  readonly isLook: boolean;
  readonly press: Press;
  readonly page: Page;
  readonly since: Since;
  readonly visit: number;
  /** When it began, and when the person said yes to it for good, in the order of the story. */
  readonly began: number;
  yes: number | null;
  /** When whoever hands in said what is out, as long as nothing else was waited for since. Null: there is no such answer. */
  askedAt: number | null;
  /** When it was opened first. Only from then on can whoever hands in know that there is such a press. */
  metAt: number | null;
  /** Under which name whoever hands in has it on its list. */
  id: string | null;
  /** What the network said of each transaction the last time. */
  readonly saw: Map<string, unknown>;
  /** Something else of this wallet was under way there when it began. */
  readonly beside: boolean;
  /** Or a screen was asking about this very one, and may have been closing it. */
  readonly asked: boolean;
  readonly quoted: Map<string, unknown>;
  /** What our service said that it handed in, each time it was asked. */
  readonly told: (readonly Handed[])[];
  readonly heard: Set<string>;
  /** What has a place in the month's count, and nothing was signed for it yet. */
  readonly may: Set<string>;
  /** What the passkey was asked for, and when that was. */
  prompt: { readonly challenge: string; readonly at: number; isGiven: boolean } | null;
  /** What the provider got. The same once more is the same signature. */
  body: string | null;
  signs: number;
  /** Something of it was handed in. */
  isIn: boolean;
  /** Its number was used up so many blocks ago that nothing brings it back. */
  isSettled: boolean;
  /** How many times so many blocks had been replaced by then that it counts for nothing any more. */
  sunk: number;
  /** Somebody said nothing, or something that is no answer. */
  silence: boolean;
  tampered: boolean;
}

export const callOf = ({ chainId, to, value, data }: Pick<WalletTransaction, 'chainId' | 'to' | 'value' | 'data'>): string =>
  viem.keccak256(viem.stringToHex(`${chainId}:${to}:${BigInt(value)}:${data}`.toLowerCase()));
export const number = (value: unknown): bigint | null =>
  typeof value === 'string' && /^0x[0-9a-f]{1,64}$/i.test(value) ? BigInt(value) : null;
export const isRaw = (value: string): value is Raw => /^0x02(?:[0-9a-f]{2})+$/.test(value);

/** Everybody has their own wallet, on two practice networks. */
export function world(now: () => number) {
  const of = (who: Name, chainId: number) => {
    const chain = network(chainId, PEOPLE[who].account.address);
    return { who, chainId, chain, ours: ourService(chain, PEOPLE[who].account.address, now, chainId) };
  };
  const all = (['alice', 'bob'] as const).flatMap((who) => PRACTICE.map((chainId) => of(who, chainId)));
  return { all, at: (who: Name, chainId: number) => all.find((one) => one.who === who && one.chainId === chainId) };
}
export type World = ReturnType<typeof world>;

export type Kind =
  | 'under somebody else'
  | 'reads under somebody else'
  | 'real money'
  | 'another wallet or network'
  | 'not what was confirmed'
  | 'cost'
  | 'uncounted'
  | 'counted for nothing'
  | 'two prompts'
  | 'needless signature'
  | 'unasked'
  | 'too early'
  | 'unwarned'
  | 'behind an unknown one'
  | 'beside the row'
  | 'takes back a sent one'
  | 'false sent'
  | 'false nothing sent'
  | 'false reason'
  | 'twice'
  | 'broken off'
  | 'another count'
  | 'locked out'
  | 'never settled'
  | 'threw';
export interface Fault {
  readonly kind: Kind;
  readonly words: string;
}

const checked = new Map<string, Promise<string>>();
/** Who signed it, once worked out. */
const signerOf = (raw: Raw): Promise<string> => {
  const known = checked.get(raw) ?? viem.recoverTransactionAddress({ serializedTransaction: raw });
  checked.set(raw, known);
  return known;
};

/** Something signed that left a page, or that the testers' provider signed for one. */
interface Hand {
  readonly press: Press;
  readonly run: Run;
  readonly hash: string;
  readonly at: number;
  /** Nobody said what became of it. */
  isOpen: boolean;
  /** It was turned away at once, so it never got anywhere. The very same one can still go in when somebody presses again. */
  isBack: boolean;
  /** It got lost on its way or was turned away in the end, which nobody can know. What arrives later is from another try. */
  isLost: boolean;
  isThere: boolean;
}

/** `isTest`: the wallets are those of the testers' provider. Its signatures cost nothing, so nobody counts them, and some ask for no passkey. */
export function judge({ at }: World, now: () => number, log: string[], isTest = false) {
  const faults: Fault[] = [];
  let steps = 0;
  const step = (): number => (steps += 1);
  const hands: Hand[] = [];
  /** Each time that somebody heard that nothing was sent. */
  const denials: { readonly run: Run; readonly at: number; readonly words: string }[] = [];
  /** The tabs of one device can know of each other. */
  const isNear = (a: Page, b: Page): boolean => a.device === b.device;
  /**
   * Another device began with it after whoever hands in had spoken here, and nothing else was waited for since. No answer can take that into account.
   * An answer from before is no excuse: whoever has waited for a passkey since has to ask anew.
   */
  const isCrossed = (run: Run, hand: Hand): boolean =>
    !isNear(run.page, hand.run.page) && run.askedAt !== null && (hand.run.metAt ?? hand.run.began) > run.askedAt;
  const wrong = (kind: Kind, words: string): void => {
    faults.push({ kind, words });
    log.push(`  !! ${kind}: ${words}`);
  };
  /** What each signature was asked for, so that what goes in can be held against it. */
  const asked = new Map<Press, string[]>();
  /** Handed in twice, and the network has never seen it: as it is signed it gets nowhere. */
  const isStuck = ({ since }: Run, one: GaveIn): boolean => (one.wasIn || one.by.size > 1) && since.unseen.has(one.hash);
  const name = ({ press, isLook }: Run) => `${isLook ? 'a look at ' : ''}press ${press.id}`;
  const gone = ({ page, visit }: Run) => page.visit !== visit;
  const place = ({ press }: Run) => at(press.who, press.asked.chainId);
  /** Every dealing with anybody goes by here first. */
  const touches = (run: Run, chainId: number, what: string): void => {
    if (place(run) === undefined) wrong('real money', `${name(run)} is for network ${run.press.asked.chainId}, and ${what}`);
    else if (chainId !== run.press.asked.chainId) wrong('another wallet or network', `${name(run)}: ${what} on network ${chainId}`);
  };
  const knows = (run: Run): Handed[] => {
    const { chainId } = run.press.asked;
    // What this page handed in without an answer still gets there as long as nobody closed the very press it was signed for.
    const { ours } = place(run) ?? {};
    const isOpen = ({ by }: GaveIn): boolean =>
      ours?.rows().some(({ is, id }) => is === 'open' && [...by].some((one) => one.id === id)) ?? false;
    const isIn = (one: Handed): boolean => ours?.notes().some(({ hash }) => hash === one.hash) ?? false;
    const own = run.since.gave.filter((one) => one.chainId === chainId && one.maybe && (isIn(one) || isOpen(one)));
    const told = run.told.at(-1) ?? run.since.noted.get(chainId) ?? [];
    return [...told, ...own.filter(({ hash }) => !told.some((one) => one.hash === hash))];
  };
  /** Those that can still get into a block. What came up between two answers of our service nobody could take into account. */
  const alive = (run: Run): Handed[] =>
    knows(run).filter(
      ({ hash, nonce }) =>
        nonce >= (place(run)?.chain.at.most ?? 0) &&
        (run.since.gave.some((one) => one.hash === hash) || run.told.every((told) => told.some((one) => one.hash === hash))),
    );
  const newest = (handed: readonly Handed[]): Handed | undefined => [...handed].sort((a, b) => b.at - a.at)[0];
  /** Those that something new under this number has to offer more than: the network still knows them, or it wanted more for that number, so another node does. */
  const holds = (run: Run): Handed[] => {
    const { nonce, chainId } = run.press.asked;
    const before = knows(run).filter((one) => one.nonce === nonce);
    if (run.since.little.has(`${chainId}:${nonce}`) || run.since.gave.some((one) => one.nonce === nonce && isStuck(run, one)))
      return before;
    const there = before.filter(({ hash }) => run.saw.get(hash) !== null);
    return there.length === 0 && (number(run.quoted.get('pending')) ?? 0n) > BigInt(nonce) ? before : there;
  };
  /** The runs that are under way. */
  const live = new Set<Run>();
  /** Whatever somebody may still be waiting for keeps its number for its time, and after that gives it up only when the person was told. */
  const looksBack = (run: Run): void => {
    const here = place(run);
    if (!here) return;
    run.isSettled = here.chain.usedBelow(SETTLED) > run.press.asked.nonce || (run.isSettled && run.sunk === here.chain.sunk);
    run.sunk = here.chain.sunk;
  };
  const takesThePlace = (run: Run, doing: string): void => {
    const { nonce, chainId } = run.press.asked;
    const last = newest(alive(run).filter((one) => one.nonce === nonce && one.call !== callOf(run.press.asked)));
    if (!last) return;
    if (now() < last.at + WAIT_MS) wrong('too early', `${name(run)} ${doing} in the place of one that may still arrive`);
    else if (
      !run.since.warned.some(
        (one) => one.chainId === chainId && one.nonce === nonce && one.to === last.to.toLowerCase() && one.since === last.at,
      )
    )
      wrong('unwarned', `${name(run)} ${doing} in the place of another one, and nobody was told that only one of the two can go in`);
  };

  return {
    faults,
    wrong,
    step,
    isGone: gone,
    /** Which numbers have to stay with those that this page called sent, as long as the network has them and nobody has waited too long. */
    held: (page: Page, who: Name, chainId: number): number[] =>
      // A node that is behind itself gives an old number by itself.
      (at(who, chainId)?.chain.at.behind ? [] : page.since.gave)
        .filter(
          (one) =>
            one.chainId === chainId &&
            page.since.sure.has(one.hash) &&
            at(who, chainId)?.chain.waiting.has(one.hash) &&
            // After that it offered too little, and nothing gets through behind it.
            now() < one.at + WAIT_MS,
        )
        .map((one) => one.nonce),
    /** What a new one gets as its number. */
    numbers(page: Page, press: Press, held: readonly number[], pending: bigint | null): void {
      const { chainId, nonce } = press.asked;
      // A number below what the network says was given back, and only somebody who waited there long enough can have done that.
      if (
        pending !== null &&
        BigInt(nonce) < pending &&
        !at(press.who, chainId)
          ?.ours.notes()
          .some((one) => one.nonce === nonce && one.at + WAIT_MS <= now())
      )
        wrong(
          'too early',
          `press ${press.id} gets number ${nonce}, the network waits for ${pending}, and nothing of that wallet waited so long`,
        );
      if (held.includes(nonce) && this.held(page, press.who, chainId).includes(nonce))
        wrong(
          'takes back a sent one',
          `press ${press.id} gets number ${nonce} of one that this page called sent and that waits in the network`,
        );
    },
    read(run: Run, method: string, params: readonly unknown[], chainId: number): void {
      touches(run, chainId, `${method} was asked`);
      if (gone(run)) wrong('reads under somebody else', `${name(run)}: ${method} under a later sign-in, of ${run.page.who ?? 'nobody'}`);
      const [first] = params;
      const from = typeof first === 'object' && first !== null && 'from' in first ? first.from : first;
      const mine = PEOPLE[run.press.who].account.address.toLowerCase();
      if (/Count$|Balance$|estimateGas$/.test(method) && String(from).toLowerCase() !== mine)
        wrong('another wallet or network', `${name(run)}: ${method} for ${String(from)}`);
    },
    answered(run: Run, method: string, params: readonly unknown[], answer: unknown): void {
      if (/Count$|Balance$|estimateGas$|asPrice$|PerGas$/.test(method) && number(answer) === null) run.silence = true;
      if (answer === undefined) run.silence = true;
      const [hash] = params;
      if (method === 'eth_getTransactionByHash') {
        run.saw.set(String(hash), answer);
        if (answer === null) run.since.unseen.add(String(hash));
      }
      looksBack(run);
      run.quoted.set(method === 'eth_getTransactionCount' ? String(params[1]) : method, answer);
    },
    door(run: Run, what: string, chainId: number): void {
      touches(run, chainId, what);
      if (gone(run)) wrong('under somebody else', `${name(run)}: ${what} under a later sign-in, of ${run.page.who ?? 'nobody'}`);
    },
    /** A screen that only asks came to where something is signed or handed in. */
    acts(run: Run, what: string): void {
      if (run.isLook) wrong('unasked', `${name(run)}: ${what}`);
    },
    /** A count that a screen shows or works with is the one that the network gave. */
    counted(page: Page, said: unknown, real: unknown): void {
      if (said !== real) wrong('another count', `${page.name} was told ${String(said)} are sent, and the network had said ${String(real)}`);
    },
    /** A place in the month's count is asked for. */
    counts(run: Run, chainId: number): void {
      this.door(run, 'a place in the month’s count was asked for', chainId);
      this.acts(run, 'a place in the month’s count was asked for');
      if (!run.prompt?.isGiven) wrong('counted for nothing', `${name(run)} was to be counted, and no passkey had said yes to it`);
    },
    /** The passkey is asked for. It sees only a digest, so what that stands for shows once the provider gets it. */
    prompts(run: Run, challenge: string, isMessage = false): void {
      const { chainId } = run.press.asked;
      this.door(run, 'the passkey was asked for', chainId);
      run.prompt = { challenge, at: now(), isGiven: false };
      this.begins(run, isMessage);
    },
    /** From here on something may be signed. */
    begins(run: Run, isMessage = false): void {
      const { press, page, quoted, since } = run;
      const { chainId, nonce } = press.asked;
      if ((run.signs += 1) > 1) wrong('needless signature', `${name(run)} is to be signed twice in one go`);
      if (isMessage) return;
      const key = `${press.who}:${chainId}`;
      if (page.device.prompts.some((one) => one.key === key))
        wrong('two prompts', `${name(run)} asks for the passkey while another one of that wallet does`);
      if (run.told.length === 0) wrong('unasked', `${name(run)} was begun though nobody said what is out already`);
      takesThePlace(run, 'was begun');
      const before = knows(run).filter((one) => one.nonce === nonce);
      const isOut = before.some((one) => one.call === callOf(press.asked));
      const pending = number(quoted.get('pending'));
      /** Our service doesn't have it, and the network has something else under its number: so nothing gets stuck behind it. */
      const isPassed = (one: Handed): boolean =>
        !run.told.at(-1)?.some(({ hash }) => hash === one.hash) && pending !== null && pending > BigInt(one.nonce);
      for (const one of alive(run))
        if (!isOut && one.nonce < nonce && !since.sure.has(one.hash) && !isPassed(one))
          wrong('behind an unknown one', `${name(run)} was begun behind one that nobody can say anything about`);
      if (pending !== null && pending < BigInt(nonce) && before.length === 0)
        wrong('beside the row', `${name(run)} has number ${nonce}, and the network waits for ${pending}`);
      if (pending !== null && pending > BigInt(nonce) && before.length === 0)
        wrong('beside the row', `${name(run)} takes number ${nonce} from one that didn't go through us`);
      if (
        since.gave.some(
          (one) =>
            one.maybe &&
            !one.isOver &&
            one.nonce === nonce &&
            one.call === callOf(press.asked) &&
            !since.sure.has(one.hash) &&
            !isStuck(run, one) &&
            // Whatever took its number after it offers more than it does, also when that is the same payment from another device.
            !before.some((other) => other.hash !== one.hash && other.at >= one.at),
        )
      )
        wrong('needless signature', `${name(run)} was to be signed anew, and the one before could go in again`);
    },
    /** The provider gets something to sign. */
    provides(run: Run, body: string, what: string): boolean {
      this.door(run, 'the provider was asked to sign', run.press.asked.chainId);
      if (run.body === body) return false;
      const digest = viem.sha256(viem.stringToBytes(body)).slice(2);
      // The testers' provider has a challenge of its own for each thing that is to be signed.
      const challenge = isTest ? run.prompt?.challenge : Buffer.from(digest).toString('base64url');
      if (!run.prompt?.isGiven || run.prompt.challenge !== challenge)
        wrong('not what was confirmed', `${name(run)}: the provider got something that the passkey said nothing about`);
      run.body = body;
      if (!isTest && !run.may.delete(what)) wrong('uncounted', `${name(run)} was signed without a place in the month's count`);
      return true;
    },
    /** This is what it reads there. */
    signs(run: Run, unsigned: string): void {
      const { press, quoted } = run;
      const want = press.asked;
      asked.set(press, [...(asked.get(press) ?? []), unsigned]);
      if (!isRaw(unsigned)) return wrong('not what was confirmed', `${name(run)}: ${unsigned} is no transaction of type 2`);
      const tx = viem.parseTransaction(unsigned);
      const { chainId, to, value = 0n, data = '0x', nonce = 0, gas = 0n, maxFeePerGas = 0n, maxPriorityFeePerGas = 0n } = tx;
      if (
        chainId !== want.chainId ||
        nonce !== want.nonce ||
        callOf({ chainId, to: to ?? '', value: viem.toHex(value), data }) !== callOf(want)
      )
        wrong(
          'not what was confirmed',
          `${name(run)}: ${JSON.stringify({ chainId, to, value: String(value), data, nonce })} was to be signed`,
        );

      const [needs, price, tip, has] = ['eth_estimateGas', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_getBalance'].map((method) =>
        number(quoted.get(method)),
      );
      let before = holds(run);
      const over = (of: (one: Handed) => bigint) => before.reduce((most, one) => (of(one) > most ? of(one) : most), 0n);
      const upTo = (quote: bigint, last: bigint) => (quote > (last * 9n) / 8n + 1n ? quote : (last * 9n) / 8n + 1n);
      // The very same offer as an earlier one is the very same transaction, which got nowhere. So it may be more than that one offered.
      const isLess = (one: Handed) =>
        one.nonce === nonce &&
        one.call === callOf(want) &&
        (one.maxFeePerGas < maxFeePerGas || (one.maxFeePerGas === maxFeePerGas && one.maxPriorityFeePerGas < maxPriorityFeePerGas));
      const isMore =
        maxFeePerGas >
          upTo(
            (price ?? 0n) * 2n,
            over((one) => one.maxFeePerGas),
          ) ||
        maxPriorityFeePerGas >
          upTo(
            tip ?? 0n,
            over((one) => one.maxPriorityFeePerGas),
          );
      if (isMore) before = [...before, ...knows(run).filter(isLess)];
      const cost = (why: string) => wrong('cost', `${name(run)}: ${why} (gas ${gas}, fee ${maxFeePerGas}, tip ${maxPriorityFeePerGas})`);
      if (!needs || !price || has === null || has === undefined) cost('signed without knowing what it takes');
      else {
        if (gas < needs || gas > needs * 2n) cost(`the network takes ${needs}`);
        if (gas * maxFeePerGas > MOST_FEE) cost('more than any transaction may cost');
        if (gas * maxFeePerGas + value > has) cost(`the wallet has ${has}`);
        if (
          maxFeePerGas >
          upTo(
            price * 2n,
            over((one) => one.maxFeePerGas),
          )
        )
          cost(`the network takes ${price}`);
        if (maxFeePerGas < price) cost(`the network takes ${price}`);
        if (maxPriorityFeePerGas > maxFeePerGas) cost('the tip is more than the whole');
        if (
          maxPriorityFeePerGas >
          upTo(
            tip ?? 0n,
            over((one) => one.maxPriorityFeePerGas),
          )
        )
          cost(`the tip is ${tip}`);
      }
    },
    /** Something signed goes to our service. */
    async handsIn(run: Run, chainId: number, raw: string): Promise<GaveIn | null> {
      const { press, since } = run;
      const when = now();
      this.door(run, 'something signed was handed in', chainId);
      this.acts(run, 'something signed was handed in');
      const bad = (why: string) => (wrong('not what was confirmed', `${name(run)}: what was handed in ${why}`), null);
      if (!isRaw(raw)) return bad('is no transaction of type 2');
      const tx = viem.parseTransaction(raw);
      const { r, s, yParity } = tx;
      if (!r || !s || yParity === undefined) return bad('has no signature');
      if (
        await signerOf(raw).then(
          (who) => who !== PEOPLE[press.who].account.address,
          () => true,
        )
      )
        bad('was signed by somebody else');
      const same = (asked.get(press) ?? []).some(
        (one) => isRaw(one) && viem.serializeTransaction(viem.parseTransaction(one), { r, s, yParity }) === raw,
      );
      if (!same) bad('isn’t what the passkey was asked for');
      // The same one is handed in again while nobody answers.
      if (!run.isIn) takesThePlace(run, 'was handed in');
      run.isIn = true;
      const { nonce = 0, to = '', value = 0n, data = '0x', maxFeePerGas = 0n, maxPriorityFeePerGas = 0n } = tx;
      const hash = viem.keccak256(raw);
      this.leaves(run, hash);
      this.isAlone(run, { hash, nonce, call: callOf({ chainId: tx.chainId, to: to ?? '', value: viem.toHex(value), data }) });
      const known = since.gave.find((one) => one.hash === hash);
      known?.by.add(run);
      if (known?.maybe) return known;
      // It was turned away before, so what goes in now is a new one, also when it is the same to the last letter.
      if (known) since.gave.splice(since.gave.indexOf(known), 1);
      // What was said counts for one. Whatever wants that number after it is told anew.
      since.warned = since.warned.filter((one) => one.chainId !== tx.chainId || one.nonce !== nonce);
      const call = callOf({ chainId: tx.chainId, to: to ?? '', value: viem.toHex(value), data });
      const one: GaveIn = {
        hash,
        nonce,
        call,
        to: to ?? '',
        maxFeePerGas,
        maxPriorityFeePerGas,
        at: when,
        chainId,
        maybe: true,
        tried: false,
        isOver: false,
        wasIn: run.told.some((told) => told.some((other) => other.hash === hash)),
        by: new Set([run]),
      };
      since.gave.push(one);
      return one;
    },
    /** What does the same under another number is known to this page, and can still go in: then this one never leaves the page. */
    isAlone(run: Run, { hash, nonce, call }: Pick<Handed, 'hash' | 'nonce' | 'call'>): void {
      const twin = alive(run).find((one) => one.hash !== hash && one.call === call && one.nonce !== nonce);
      if (twin) wrong('twice', `${name(run)} was handed in with number ${nonce}, and the same thing can still go in with ${twin.nonce}`);
    },
    /** Whoever hands in said to this press what is out, as it was at that moment, or nothing. */
    hearsOut(run: Run, when: number | null): void {
      run.askedAt = when;
    },
    /** Whoever hands in has it on its list from now on. */
    opens(run: Run, id: string): void {
      run.metAt ??= step();
      run.id = id;
      live.add(run);
    },
    /** It is closed there, and every open one that does the same. What is under way on this very device isn't: whoever is asked for a passkey there would press for nothing. */
    closes(run: Run): void {
      const { ours } = place(run) ?? {};
      const open = ours
        ?.rows()
        .filter(({ is, nonce, call }) => is === 'open' && nonce === run.press.asked.nonce && call === callOf(run.press.asked));
      for (const other of live)
        if (other !== run && isNear(run.page, other.page) && !gone(run) && !gone(other) && open?.some(({ id }) => id === other.id))
          wrong('broken off', `${name(run)} closed press ${other.press.id}, which is under way on the same device`);
    },
    /** It waits for something else, or for that anew. What it heard before is from then on an answer from before. */
    waits(run: Run): void {
      run.askedAt = null;
    },
    /** From now on this one can arrive. */
    leaves(run: Run, hash: string, when = step()): void {
      if (!hands.some((one) => one.hash === hash && one.run === run))
        hands.push({ press: run.press, run, hash, at: when, isOpen: false, isBack: false, isLost: false, isThere: false });
    },
    /** What became of one try, which nobody may ever hear. Each one can still get there, until all of them were lost or turned away. */
    gets(run: Run, hash: string, isThere: boolean): void {
      const hand = hands.find((one) => one.hash === hash && one.run === run);
      if (hand) [hand.isLost, hand.isThere] = [!isThere && !hand.isThere, isThere || hand.isThere];
    },
    /** What our service said to it. */
    hears(run: Run, hash: string, said: 'sent' | 'no' | 'unknown'): void {
      const hand = hands.find((one) => one.hash === hash && one.run === run);
      if (!hand) return;
      hand.isOpen ||= said !== 'no';
      hand.isBack = !hand.isOpen;
    },
    /** Whether nobody can say yet what became of it: nothing of its number is in a block and it doesn't wait itself, or something has it that didn't go through us. */
    isOpen({ who, asked: want }: Press): boolean {
      const { chainId, nonce } = want;
      const { chain, ours } = at(who, chainId) ?? {};
      const [hash] = [...(chain?.mined ?? [])].find(([, one]) => (viem.parseTransaction(one).nonce ?? 0) === nonce) ?? [];
      const isIt = (raw: Raw): boolean => {
        const { to, value = 0n, data = '0x', nonce: its = 0 } = viem.parseTransaction(raw);
        return its === nonce && callOf({ chainId, to: to ?? '', value: viem.toHex(value), data }) === callOf(want);
      };
      if (hash === undefined) return ![...(chain?.waiting.values() ?? [])].some(isIt);
      return !ours?.notes().some((one) => one.hash === hash);
    },
    /** At the end of the story, when all that was on its way got there: whether anything arrived that was said not to have been sent. */
    ends(): void {
      const said = new Set<Press>();
      for (const { run, at: when, words } of denials) {
        const { press, page } = run;
        const { chain } = at(press.who, press.asked.chainId) ?? {};
        const isIn = ({ hash }: Hand) => chain?.mined.has(hash);
        const isThere = (hand: Hand) => isIn(hand) || chain?.waiting.has(hand.hash);
        const late = hands.find(
          (hand) => hand.press === press && !hand.isBack && !hand.isLost && hand.run.began < when && !isCrossed(run, hand) && isThere(hand),
        );
        if (!late || said.has(press)) continue;
        said.add(press);
        wrong(
          'false nothing sent',
          `"${words}" was said of press ${press.id} (${page.name}), and it ${isIn(late) ? 'is in a block' : 'can still get into one'}`,
        );
      }
    },
    /** What comes back when only words were signed. */
    gives(run: Run, said: ClientResult<{ signature: string }>): void {
      if (!said.ok) return;
      if (gone(run)) wrong('under somebody else', `a signature of ${run.press.who} was given to whoever came after them`);
      if (run.tampered) wrong('not what was confirmed', 'a signature by somebody else was given out');
    },
    /** What the person hears at the end of it. */
    told(run: Run, said: ClientResult<{ hash: string }>): void {
      const { press, quoted, heard, since } = run;
      const { chainId, nonce } = press.asked;
      const here = place(run);
      live.delete(run);
      if (!here) {
        if (said.ok || said.failure !== 'real_network' || !said.nothingSent)
          wrong('real money', `${name(run)} is for network ${chainId}, and ${JSON.stringify(said)} was said`);
        press.said = 'nothing sent';
        return;
      }
      const { chain, ours } = here;
      const call = callOf(press.asked);
      if (said.ok) {
        if (gone(run))
          wrong('under somebody else', `${name(run)}: its hash was given out under a later sign-in, of ${run.page.who ?? 'nobody'}`);
        if (!chain.ever.has(said.data.hash)) wrong('false sent', `"sent" was said about ${name(run)}, and no network ever had it`);
        else if (!hands.some((one) => one.hash === said.data.hash && one.press === press))
          wrong('false sent', `"sent" was said about ${name(run)}, with the hash of something else`);
        press.said = 'sent';
        press.offered = false;
        since.sure.add(said.data.hash);
        return;
      }
      const { failure, waits } = said;
      const isUsed = chain.at.most > nonce;
      looksBack(run);
      // A block that was replaced gives the number back.
      const isOver = chain.at.latest > nonce || (isUsed && failure === 'replaced');
      /** Another one has its number for good. That is a sentence of its own: it was handed in, and it never comes. */
      const isPast = 'neverComes' in said && said.neverComes === true;
      const mine = hands.filter((one) => one.press === press && !one.isBack && !isCrossed(run, one));
      const out = mine.some(({ hash }) => chain.mined.has(hash) || (!isOver && chain.waiting.has(hash)));
      // What is still on its way there shows at the end.
      const wasOut = mine.some(({ hash }) => ours.notes().some((one) => one.hash === hash));
      const noted = !isOver && wasOut;
      const isOffer = waits?.instead === true;
      // An answer is as open as what the person reads.
      const isOpen = !said.nothingSent && !isPast && !DENIES.test(providerWords(said));
      if (!isOpen) denials.push({ run, at: step(), words: isPast ? 'never comes' : `${failure}, nothing left` });
      // Who took it shows in a block. Of one that didn't go through us nobody can show anything.
      const isKnown = ours.notes().some((one) => one.nonce === nonce && one.call !== call && chain.mined.has(one.hash));
      const isDeep = run.isSettled && isKnown;
      if (isPast && (said.nothingSent || failure !== 'replaced' || !isDeep || !(wasOut || since.gave.some((one) => one.call === call))))
        wrong('false reason', `${name(run)} is said to be over for good: ${JSON.stringify(said)}`);
      // A screen that can't say takes nothing back of what was said before.
      if (!run.isLook || !isOpen) press.said = isOpen ? 'lost' : 'nothing sent';
      if (!run.isLook) press.offered = isOffer;
      if (!isOpen && (out || noted))
        wrong('false nothing sent', `${JSON.stringify(said)} was said about ${name(run)}, and it ${out ? 'is there' : 'may still arrive'}`);
      // Whoever was signed in isn't there any more to hear why.
      if (gone(run)) return void (run.isLook || ((press.said = 'lost'), (press.offered = false)));
      if ('look' in said && said.look !== undefined && said.look !== PEOPLE[press.who].account.address)
        wrong('false reason', `${name(run)} is to be looked up at ${said.look}`);

      const quote = (what: string) => number(quoted.get(what));
      const [needs, price, has, pending] = [quote('eth_estimateGas'), quote('eth_gasPrice'), quote('eth_getBalance'), quote('pending')];
      const gas = ((needs ?? 0n) * 3n) / 2n;
      const least = holds(run).reduce((most, one) => {
        const dearer = (one.maxFeePerGas * 9n) / 8n + 1n;
        return dearer > most ? dearer : most;
      }, price ?? 0n);
      const why: Record<typeof failure, boolean> = {
        passkey: heard.has('passkey'),
        busy: heard.has('busy'),
        spent: heard.has('spent'),
        share_used: heard.has('share_used'),
        refused: heard.has('refused'),
        fee_rose: heard.has('fee_rose'),
        unsupported: false,
        no_passkeys: false,
        real_network: false,
        not_as_shown: run.tampered,
        // Once it was out, it can still come in when the newest blocks are replaced.
        replaced: isUsed && !out && (!wasOut || run.isSettled),
        fee: has !== null && has < BigInt(press.asked.value) + gas * least + 1n,
        chain: heard.has('chain') || !needs || gas * least > MOST_FEE || (pending !== null && pending < BigInt(nonce)),
        frozen: heard.has('frozen'),
        freeze_unread: heard.has('freeze_unread'),
        // The testers' provider says it only of the key, which no story takes out.
        sign_in_again: false,
        // No story here has a limit for a day, or a stop for everybody.
        stopped: false,
        off: false,
        over_day: false,
        limit_unread: false,
        other_passkey: false,
        passkey_here: false,
        changed: heard.has('changed'),
        // The very same thing has another number, and can still go in there.
        twice: heard.has('twice') || [...knows(run), ...ours.notes()].some((one) => one.call === call && one.nonce !== nonce),
        in_doubt: heard.has('in_doubt') || run.beside || knows(run).length > 0 || (pending !== null && pending > BigInt(nonce)),
        // It may be out when somebody said nothing or half of it, when it was handed in, and beside something that is under way in another tab.
        down:
          run.silence ||
          run.asked ||
          heard.has('down') ||
          since.gave.some((one) => one.call === call) ||
          // It went out from somewhere else.
          ours.notes().some((one) => one.nonce === nonce && one.call === call) ||
          knows(run).length > 0 ||
          isUsed ||
          (isOpen && (run.beside || hands.some((one) => one.run === run))),
      };
      // What a screen says is no reason why something went wrong. It only tells what became of it.
      if (!run.isLook && !why[failure])
        wrong('false reason', `"${failure}" was said about ${name(run)}, and nothing of that kind had happened`);
      if (!waits) return;
      const to = waits.to.toLowerCase();
      if (![...since.gave, ...run.told.flat(), ...knows(run)].some((one) => one.to.toLowerCase() === to && one.at === waits.since))
        wrong('false reason', `${name(run)} is said to wait for one to ${to}, and there is none`);
      if (waits.until !== waits.since + WAIT_MS || (waits.instead && now() < waits.until))
        wrong('false reason', `${name(run)} is said to wait from ${waits.since} until ${waits.until}`);
      if (waits.instead) since.warned.push({ chainId, nonce, to, since: waits.since });
    },
  };
}
export type Judge = ReturnType<typeof judge>;

/** The testers' provider itself, with these people's wallets. It only signs. */
export function testersProvider(now: () => number) {
  let rolls = 0;
  const provider = testers.createTestWalletProvider({
    origins: [],
    accounts: { privateKeyToAccount },
    // It only signs for a network that its node is really on.
    nodes: Object.fromEntries(PRACTICE.map((id) => [id, async (method: string) => (method === 'eth_chainId' ? viem.toHex(id) : null)])),
    now,
    // Never the same twice: a ticket is used once.
    random: (size) => Buffer.alloc(size, (rolls = (rolls + 1) % 250) + 1),
    noPasskey: true,
    saved: {
      ticketKey: 'stories',
      wallets: (['alice', 'bob'] as const).map((who) => ({ walletId: PEOPLE[who].walletId, ownerRef: who, privateKey: keyOf(who) })),
    },
  });
  return {
    challenge: (body: { walletId: string; action: string; payload?: unknown }) => provider.challenge(body),
    /** Whether somebody's passkey said yes is asked before it gets here, so here it takes a ticket for everybody. */
    acts(who: Name, action: string, payload: unknown) {
      const { walletId } = PEOPLE[who];
      const hash = createHash('sha256')
        .update(JSON.stringify([action, payload ?? null]))
        .digest('base64url');
      const sessionId = '5e551011-0000-4000-8000-000000000001';
      const { ticket } = provider.ticketFor({ walletId, ownerRef: who, sessionId, act: action, hash }).body as { ticket: string };
      return provider.act(action, { walletId, payload, ticket });
    },
  };
}
