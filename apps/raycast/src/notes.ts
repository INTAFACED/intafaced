/**
 * What is remembered between two looks, on this computer alone, so that a look costs little: the exchange counts what one internet address
 * asks, and everybody at home shares that. An amount, a price or an open trade is never remembered.
 */
import { LocalStorage } from '@raycast/api';
import type { AccountReaderOptions } from '@intafaced/account-reader';
import type { WorstDayMove } from '../../customer/src/next/base/worst-day';

type Thrift = NonNullable<AccountReaderOptions['thrift']>;
type Question = Parameters<Thrift['known']>[0];
type Json = Exclude<ReturnType<Thrift['known']>, undefined>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Of the 1,200 the exchange allows. The first look at an account reads what the later ones remember, and may go a little further. */
const A_MINUTE = 200;
const FIRST = 220;
/** How long an answer counts. The app itself asks the same again after five minutes. What isn't here is asked each time. */
const GOOD_FOR: { readonly [of in Question['of']]?: number } = {
  // External: an account never turns into a vault or a sub-account, or back.
  role: 30 * DAY,
  kinds: DAY,
  marginMode: 5 * MINUTE,
  tradingKeys: 5 * MINUTE,
  loans: 5 * MINUTE,
  subAccounts: 5 * MINUTE,
  fullMarkets: 5 * MINUTE,
  // Somebody with a great many trades needs more than one minute to read all of theirs.
  book: 2.5 * MINUTE,
};
/** An address nobody has used yet can still become anything. */
const SETTLED = /"role":"(?:user|vault|subAccount)"/;

interface Written {
  readonly answers: { readonly [question: string]: { readonly at: number; readonly answer: Json } };
  readonly worst: { readonly [coin: string]: { readonly at: number; readonly move: WorstDayMove } };
}
interface Spent {
  readonly at: number;
  readonly weight: number;
}
const NOTES = 'notes';
const SPENT = 'spent';
const BUSY = 'busy';
const TURN = 'turn';

async function read<T>(key: string, none: T): Promise<T> {
  try {
    return (JSON.parse((await LocalStorage.getItem<string>(key)) ?? 'null') as T | null) ?? none;
  } catch {
    return none;
  }
}

export class Notes implements Thrift {
  /** Why something wasn't asked: the exchange refused, or this minute is used up. */
  short: 'busy' | 'minute' | null = null;
  private readonly most: number;
  private readonly answers: Record<string, { at: number; answer: Json }>;
  private readonly worst: Record<string, { at: number; move: WorstDayMove }>;

  private constructor(
    { answers, worst }: Written,
    private spent: Spent[],
  ) {
    this.answers = { ...answers };
    this.worst = { ...worst };
    // Only from a minute in which nothing else was asked: a second address gets no second one.
    const first = Object.keys(answers).length === 0 && this.used() === 0;
    this.most = first ? FIRST : A_MINUTE;
  }
  static async open(): Promise<Notes> {
    const [written, spent] = await Promise.all([read<Written>(NOTES, { answers: {}, worst: {} }), read<Spent[]>(SPENT, [])]);
    return new Notes(written, spent);
  }

  known(question: Question): Json | undefined {
    const kept = this.answers[JSON.stringify(question)];
    return kept !== undefined && this.isGood(kept.at, GOOD_FOR[question.of] ?? 0) ? kept.answer : undefined;
  }
  answered(question: Question, answer: Json): void {
    if (GOOD_FOR[question.of] === undefined || (question.of === 'role' && !SETTLED.test(JSON.stringify(answer)))) return;
    this.answers[JSON.stringify(question)] = { at: Date.now(), answer };
  }
  spend(weight: number): boolean {
    if (this.used() + weight > this.most) {
      this.short ??= 'minute';
      return false;
    }
    this.spent.push({ at: Date.now(), weight });
    // At once: whoever closes Raycast in the middle has asked all the same.
    void LocalStorage.setItem(SPENT, JSON.stringify(this.spent));
    return true;
  }
  busy(): void {
    this.short = 'busy';
  }

  worstDay(coin: string): { readonly at: number; readonly move: WorstDayMove } | null {
    const kept = this.worst[coin];
    return kept !== undefined && this.isGood(kept.at, DAY) ? kept : null;
  }
  keepWorstDay(coin: string, move: WorstDayMove): void {
    this.worst[coin] = { at: Date.now(), move };
  }

  /** When everything of this minute may be asked again. */
  freeAt(): number {
    this.used();
    return (this.spent.at(-1)?.at ?? Date.now() - MINUTE) + MINUTE;
  }
  async save(): Promise<void> {
    const now = Date.now();
    const answers = Object.fromEntries(
      Object.entries(this.answers).filter(([question, { at }]) => now - at < (GOOD_FOR[(JSON.parse(question) as Question).of] ?? 0)),
    );
    const worst = Object.fromEntries(Object.entries(this.worst).filter(([, { at }]) => now - at < DAY));
    await LocalStorage.setItem(NOTES, JSON.stringify({ answers, worst } satisfies Written));
    await LocalStorage.setItem(SPENT, JSON.stringify(this.spent));
    if (this.short === 'busy') await LocalStorage.setItem(BUSY, '1');
    else await LocalStorage.removeItem(BUSY);
  }

  private used(): number {
    this.spent = this.spent.filter(({ at }) => this.isGood(at, MINUTE));
    return this.spent.reduce((sum, { weight }) => sum + weight, 0);
  }
  /** A time that lies ahead comes from a clock that was changed, and counts as none. */
  private isGood = (at: number, goodFor: number): boolean => at <= Date.now() && Date.now() - at < goodFor;
}

/** After the exchange refused, only a person asks it again. */
export const wasBusy = async (): Promise<boolean> => (await LocalStorage.getItem(BUSY)) !== undefined;

/** Everything about an account. What was spent stays: another address changes nothing about that. */
export const forgetNotes = (): Promise<void> => LocalStorage.removeItem(NOTES);

const BEAT = 1_000;
interface Turn {
  readonly at: number;
  readonly who: number;
}
const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));

/** The command, the card and the sign look one after the other, so that the second one finds what the first has read. */
export async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const until = Date.now() + 15_000;
  const who = Math.random();
  const claim = () => LocalStorage.setItem(TURN, JSON.stringify({ at: Date.now(), who } satisfies Turn));
  /** Whoever was closed in the middle stops renewing it, and it is free again. */
  const holder = async (): Promise<number | null> => {
    const { at, who: other } = await read<Turn>(TURN, { at: 0, who: 0 });
    return Math.abs(Date.now() - at) < 2.5 * BEAT ? other : null;
  };
  for (;;) {
    if ((await holder()) === null) {
      await claim();
      // Two may have taken it at the same moment. The one that wrote last has it.
      await pause(BEAT / 10);
      if ((await holder()) === who) break;
    }
    if (Date.now() > until) throw new Error('another look takes too long');
    await pause(BEAT / 5);
  }
  const beat = setInterval(() => void claim(), BEAT);
  try {
    return await run();
  } finally {
    clearInterval(beat);
    await LocalStorage.removeItem(TURN);
  }
}
