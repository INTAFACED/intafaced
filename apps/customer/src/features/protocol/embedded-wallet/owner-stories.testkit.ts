/**
 * Who judges the stories of the wallet that opens with a passkey. It stands outside: it sees what was asked, signed and handed in, under whose sign-in, what
 * the network has and what the person was told. It never asks the sender what it thinks, and has its own numbers for what is allowed.
 *
 * The one rule: "nothing was sent" is only ever said when nothing of that press ever arrives, however the story goes on. It doesn't matter which tab or
 * device sent it, or whether the one that says so could have known: then it has to say that it doesn't know. Whoever hears "nothing was sent" pays again.
 * Two things don't count against it, because nothing that is said can take them into account: what is pressed after the person heard it, and what
 * another device begins with (it asks whoever hands in for the first time) after that one gave the very answer that was waited for here last.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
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

/** So many our service tells, and what is older it leaves out. */
const TOLD = 20;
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
  /** The network said that it offers too little by now. */
  dear: boolean;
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
  /** The testers' provider was asked to send something. */
  isAsked: boolean;
}
export const since = (): Since => ({ gave: [], sure: new Set(), warned: [], noted: new Map(), isAsked: false });
export interface Page {
  readonly name: string;
  readonly device: Device;
  /** Who is signed in as far as this page knows. */
  who: Name | null;
  /** How often that changed here. */
  visit: number;
  since: Since;
}
/** One time that a press goes through the sender. */
export interface Run {
  readonly press: Press;
  readonly page: Page;
  readonly since: Since;
  readonly visit: number;
  /** When it began, and when the person said yes to it for good, in the order of the story. */
  readonly began: number;
  yes: number | null;
  /** When whoever hands in said what is out, as long as nothing else was waited for since. Null: there is no such answer. */
  askedAt: number | null;
  /** And when it did so first. Only from then on can whoever hands in know that there is such a press. */
  metAt: number | null;
  /** Something else of this wallet was under way there when it began. */
  readonly beside: boolean;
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
    const chain = network(chainId);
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

/** `isTest`: the wallets are those of the testers' provider, which signs and sends by itself. */
export function judge({ at }: World, now: () => number, log: string[], isTest = false) {
  const faults: Fault[] = [];
  let steps = 0;
  const step = (): number => (steps += 1);
  const hands: Hand[] = [];
  /** Each time that somebody heard that nothing was sent. */
  const denials: { readonly run: Run; readonly at: number; readonly words: string }[] = [];
  /** The tabs of one device can know of each other. Those of the testers' wallet have nothing for it. */
  const isNear = (a: Page, b: Page): boolean => a === b || (!isTest && a.device === b.device);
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
  const name = ({ press }: Run) => `press ${press.id}`;
  const gone = ({ page, visit }: Run) => page.visit !== visit;
  const place = ({ press }: Run) => at(press.who, press.asked.chainId);
  /** Every dealing with anybody goes by here first. */
  const touches = (run: Run, chainId: number, what: string): void => {
    // The testers' provider has no node for real money, and turns such a one away by itself.
    if (place(run) === undefined && isTest) return;
    if (place(run) === undefined) wrong('real money', `${name(run)} is for network ${run.press.asked.chainId}, and ${what}`);
    else if (chainId !== run.press.asked.chainId) wrong('another wallet or network', `${name(run)}: ${what} on network ${chainId}`);
  };
  const knows = (run: Run): Handed[] => {
    const { chainId } = run.press.asked;
    const own = run.since.gave.filter((one) => one.chainId === chainId && one.maybe);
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
  /** Whatever somebody may still be waiting for keeps its number for its time, and after that gives it up only when the person was told. */
  const looksBack = (run: Run): void => {
    const here = place(run);
    if (here && here.chain.usedBelow(SETTLED) > run.press.asked.nonce) run.isSettled = true;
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
    /** Which numbers have to stay with those that this page called sent, as long as the network has them. */
    held: (page: Page, who: Name, chainId: number): number[] =>
      // A node that is behind itself gives an old number by itself.
      (at(who, chainId)?.chain.at.behind ? [] : page.since.gave)
        .filter((one) => one.chainId === chainId && page.since.sure.has(one.hash) && at(who, chainId)?.chain.waiting.has(one.hash))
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
      looksBack(run);
      run.quoted.set(method === 'eth_getTransactionCount' ? String(params[1]) : method, answer);
    },
    door(run: Run, what: string, chainId: number): void {
      touches(run, chainId, what);
      if (gone(run)) wrong('under somebody else', `${name(run)}: ${what} under a later sign-in, of ${run.page.who ?? 'nobody'}`);
    },
    /** A place in the month's count is asked for. */
    counts(run: Run, chainId: number): void {
      this.door(run, 'a place in the month’s count was asked for', chainId);
      if (!run.prompt?.isGiven) wrong('counted for nothing', `${name(run)} was to be counted, and no passkey had said yes to it`);
    },
    /** The passkey is asked for. It sees only a digest, so what that stands for shows once the provider gets it. */
    prompts(run: Run, challenge: string, isMessage = false): void {
      const { press, page, quoted, since } = run;
      const { chainId, nonce } = press.asked;
      this.door(run, 'the passkey was asked for', chainId);
      if ((run.signs += 1) > 1) wrong('needless signature', `${name(run)} asks for the passkey twice in one go`);
      run.prompt = { challenge, at: now(), isGiven: false };
      if (isMessage) return;
      const key = `${press.who}:${chainId}`;
      if (page.device.prompts.some((one) => one.key === key))
        wrong('two prompts', `${name(run)} asks for the passkey while another one of that wallet does`);
      if (run.told.length === 0) wrong('unasked', `${name(run)} was begun though nobody said what is out already`);
      takesThePlace(run, 'was begun');
      const before = knows(run).filter((one) => one.nonce === nonce);
      const isOut = before.some((one) => one.call === callOf(press.asked));
      for (const one of alive(run))
        if (!isOut && one.nonce < nonce && !since.sure.has(one.hash))
          wrong('behind an unknown one', `${name(run)} was begun behind one that nobody can say anything about`);
      const pending = number(quoted.get('pending'));
      if (pending !== null && pending < BigInt(nonce) && before.length === 0)
        wrong('beside the row', `${name(run)} has number ${nonce}, and the network waits for ${pending}`);
      if (pending !== null && pending > BigInt(nonce) && before.length === 0)
        wrong('beside the row', `${name(run)} takes number ${nonce} from one that didn't go through us`);
      if (
        since.gave.some(
          (one) => one.maybe && !one.dear && one.nonce === nonce && one.call === callOf(press.asked) && !since.sure.has(one.hash),
        )
      )
        wrong('needless signature', `${name(run)} was to be signed anew, and the one before could go in again`);
    },
    /** The provider gets something to sign. */
    provides(run: Run, body: string, what: string): boolean {
      this.door(run, 'the provider was asked to sign', run.press.asked.chainId);
      if (run.body === body) return false;
      const digest = viem.sha256(viem.stringToBytes(body)).slice(2);
      const challenge = Buffer.from(digest).toString('base64url');
      if (!run.prompt?.isGiven || run.prompt.challenge !== challenge)
        wrong('not what was confirmed', `${name(run)}: the provider got something that the passkey said nothing about`);
      run.body = body;
      if (!run.may.delete(what)) wrong('uncounted', `${name(run)} was signed without a place in the month's count`);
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
      const before = knows(run).filter((one) => one.nonce === nonce);
      const over = (of: (one: Handed) => bigint) => before.reduce((most, one) => (of(one) > most ? of(one) : most), 0n);
      const upTo = (quote: bigint, last: bigint) => (quote > (last * 9n) / 8n + 1n ? quote : (last * 9n) / 8n + 1n);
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
      const known = since.gave.find((one) => one.hash === hash);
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
        dear: false,
      };
      since.gave.push(one);
      return one;
    },
    /** Whoever hands in said to this press what is out, or nothing. */
    hearsOut(run: Run, isAnswer: boolean): void {
      run.askedAt = isAnswer ? step() : null;
      run.metAt ??= run.askedAt;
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
    /** The testers' provider is asked to sign and send. */
    asksToSend(run: Run, walletId: unknown, transaction: unknown): void {
      const { press } = run;
      this.door(run, 'the provider was asked to send', press.asked.chainId);
      run.since.isAsked = true;
      if (walletId !== PEOPLE[press.who].walletId || JSON.stringify(transaction) !== JSON.stringify(press.asked))
        wrong('not what was confirmed', `${name(run)}: ${JSON.stringify(transaction)} was to be sent`);
      if ((run.signs += 1) > 1) wrong('needless signature', `${name(run)} asks the provider twice in one go`);
    },
    /** At the end of the story, when all that was on its way got there: whether anything arrived that was said not to have been sent. */
    ends(): void {
      const said = new Set<Press>();
      for (const { run, at: when, words } of denials) {
        const { press, page } = run;
        const isIn = ({ hash }: Hand) => at(press.who, press.asked.chainId)?.chain.mined.has(hash);
        const late = hands.find(
          (hand) => hand.press === press && !hand.isBack && !hand.isLost && hand.run.began < when && !isCrossed(run, hand) && isIn(hand),
        );
        if (!late || said.has(press)) continue;
        said.add(press);
        wrong('false nothing sent', `"${words}, nothing left" was said of press ${press.id} (${page.name}), and it is in a block`);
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
      if (!here) {
        if (said.ok || (!isTest && !(said.failure === 'real_network' && said.nothingSent)))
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
      const mine = hands.filter((one) => one.press === press && !one.isBack && !isCrossed(run, one));
      const out = mine.some(({ hash }) => chain.mined.has(hash) || (!isOver && chain.waiting.has(hash)));
      const mayBe = [...ours.notes(), ...since.gave.filter((one) => one.maybe)];
      const wasOut = mine.some(({ hash }) => mayBe.some((one) => one.hash === hash));
      const noted = !isOver && wasOut;
      const isOffer = waits?.instead === true;
      // An answer is as open as what the person reads.
      const isOpen = !said.nothingSent && !DENIES.test(providerWords(said));
      if (!isOpen) denials.push({ run, at: step(), words: failure });
      press.said = isOpen ? 'lost' : 'nothing sent';
      press.offered = isOffer;
      if (!isOpen && (out || noted))
        wrong(
          'false nothing sent',
          `"${failure}, nothing left" was said about ${name(run)}, and it ${out ? 'is there' : 'may still arrive'}`,
        );
      // Whoever was signed in isn't there any more to hear why.
      if (gone(run)) return void ((press.said = 'lost'), (press.offered = false));

      if (isTest) {
        const isTaken = failure === 'replaced' && chain.at.most > nonce && !out && (!wasOut || run.isSettled);
        const isKnown = heard.has(failure) || (failure === 'in_doubt' && since.isAsked) || isTaken || isOpen;
        if (!isKnown) wrong('false reason', `"${failure}" was said about ${name(run)}, and nothing of that kind had happened`);
        return;
      }
      const quote = (what: string) => number(quoted.get(what));
      const [needs, price, has, pending] = [quote('eth_estimateGas'), quote('eth_gasPrice'), quote('eth_getBalance'), quote('pending')];
      const gas = ((needs ?? 0n) * 6n) / 5n;
      const least = knows(run).reduce((most, one) => {
        const dearer = one.nonce === nonce ? (one.maxFeePerGas * 9n) / 8n + 1n : 0n;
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
        real_network: false,
        not_as_shown: run.tampered,
        // Once it was out, it can still come in when the newest blocks are replaced.
        replaced: isUsed && !out && (!wasOut || run.isSettled),
        fee: has !== null && has < BigInt(press.asked.value) + gas * least + 1n,
        chain: heard.has('chain') || !needs || gas * least > MOST_FEE || (pending !== null && pending < BigInt(nonce)),
        in_doubt: run.beside || knows(run).length > 0 || (pending !== null && pending > BigInt(nonce)),
        // It may be out when somebody said nothing or half of it, when it was handed in, and beside something that is under way in another tab.
        down:
          run.silence ||
          heard.has('down') ||
          since.gave.some((one) => one.call === call) ||
          knows(run).length > 0 ||
          isUsed ||
          (isOpen && (run.beside || hands.some((one) => one.run === run) || run.told.some((told) => told.length >= TOLD))),
      };
      if (!why[failure]) wrong('false reason', `"${failure}" was said about ${name(run)}, and nothing of that kind had happened`);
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

/** What a page sends beside its passkey or ticket. `closed`: how far the closing had got when it was told what is out. */
export interface Sent {
  readonly payload?: unknown;
  readonly closed?: unknown;
}
/**
 * The testers' provider itself, with these people's wallets and the networks of the story. It signs and sends by itself. Whether somebody's passkey said yes
 * is asked before it gets here, so here it takes a ticket for everybody.
 */
export function testersProvider({ at }: World, now: () => number) {
  /** The request in which something happens, however many are under way beside it. */
  const running = new AsyncLocalStorage<{
    readonly name: string;
    readonly left: (hash: string) => void;
    readonly wait: () => Promise<void>;
  }>();
  const owners = new Map<string, { readonly left: (hash: string) => void; readonly isRefused: boolean }>();
  const node = {
    /** It takes what it gets, and its answer is lost. */
    isMute: false,
  };
  const nameOf = (who: string, nonce: number, call: string) => `${who.toLowerCase()}:${nonce}:${call}`;
  const rpcOf =
    (chainId: number) =>
    async (method: string, params: readonly unknown[]): Promise<unknown> => {
      const given = params[0];
      const who = (['alice', 'bob'] as const).find((one) => PEOPLE[one].account.address.toLowerCase() === from(given)) ?? 'alice';
      if (method !== 'eth_sendRawTransaction') {
        const answer = await at(who, chainId)!.chain.read(method as never, [...params], chainId);
        if (answer === undefined) throw new Error('no answer');
        return answer;
      }
      // Other requests get there while it waits for its network.
      await running.getStore()?.wait();
      const raw = given as Raw;
      const { to, value = 0n, data = '0x', nonce = 0 } = viem.parseTransaction(raw);
      const signer = await signerOf(raw);
      const { chain } = at(signer === PEOPLE.bob.account.address ? 'bob' : 'alice', chainId)!;
      const hash = viem.keccak256(raw);
      // It can go in again with a later request. It still belongs to the one that it was signed for, until the network turns it down.
      const mine = owners.get(hash);
      // What was turned down goes in again for whoever asks for it then. When something else is asked for, it is still the one it was.
      const by = running.getStore();
      const isFor = by?.name === nameOf(signer, nonce, callOf({ chainId, to: to ?? '', value: viem.toHex(value), data }));
      const left = (mine?.isRefused === false ? mine.left : undefined) ?? (isFor ? by.left : mine?.left);
      if (left) owners.set(hash, { left, isRefused: false });
      if (chain.at.dead) throw new Error('no answer');
      const refused = chain.take(raw);
      if (refused !== null) {
        if (left) owners.set(hash, { left, isRefused: true });
        throw new (testers.NodeSaidNo ?? Error)(refused);
      }
      left?.(hash);
      if (node.isMute) throw new Error('no answer');
      return hash;
    };
  const from = (given: unknown): string =>
    String(typeof given === 'object' && given !== null && 'from' in given ? given.from : given).toLowerCase();
  const provider = testers.createTestWalletProvider({
    origins: [],
    accounts: { privateKeyToAccount },
    nodes: Object.fromEntries([...PRACTICE, ...REAL_MONEY].map((id) => [id, PRACTICE.some((one) => one === id) ? rpcOf(id) : null])),
    now,
    random: (size) => Buffer.alloc(size, 1),
    noPasskey: true,
    saved: {
      ticketKey: 'stories',
      wallets: (['alice', 'bob'] as const).map((who) => ({ walletId: PEOPLE[who].walletId, ownerRef: who, privateKey: keyOf(who) })),
    },
  });
  const ticketOf = (who: Name) => provider.ticketFor({ walletId: PEOPLE[who].walletId, ownerRef: who }).body as { ticket: string };
  return {
    node,
    /** What it handed in for a wallet. An older one can't be asked. */
    handedIn: (body: object, who: Name) => provider.handedIn?.({ ...body, ...ticketOf(who) }),
    /** It closes a payment that was said not to have been sent. An older one can't. */
    close: (body: object, who: Name) => provider.close?.({ ...body, ...ticketOf(who) }),
    challenge: (body: { walletId: string; action: string; payload?: unknown }) => provider.challenge(body),
    /** `left`: called with it once the network has it. `wait`: before anything goes to the network. */
    async acts(
      who: Name,
      action: string,
      { payload, closed }: Sent,
      asked: WalletTransaction,
      left: (hash: string) => void,
      wait: () => Promise<void>,
    ) {
      const name = nameOf(PEOPLE[who].account.address, asked.nonce, asked.to === '' ? '' : callOf(asked));
      const { walletId } = PEOPLE[who];
      return running.run({ name, left, wait }, () => provider.act(action, { walletId, payload, ...ticketOf(who), closed }));
    },
  };
}
