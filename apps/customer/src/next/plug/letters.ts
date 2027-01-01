/** WRITING TO SUPPORT: what they wrote to us, what we answered, and how each of it stands. */
import type { Live, Time } from '../plug.ts';
import type { Answer } from './person.ts';

export type LetterAbout = 'account' | 'trading' | 'money' | 'other';
export interface Letter {
  readonly id: string;
  /** What they say when they mean this one: "#1A2B3C4D". */ readonly number: string;
  /** Its first words. */ readonly title: string;
  readonly words: string;
  readonly at: Time;
  readonly changed: Time;
  /** `with us`: we have it. `answered`: it is their turn. `settled`: an answer opens it again. `over`: only a new letter helps. */
  readonly is: 'with us' | 'answered' | 'settled' | 'over';
}
/** One answer in a letter, the oldest first. The letter's own words stand before them. */
export interface LetterLine {
  readonly id: string;
  readonly by: 'you' | 'us';
  readonly words: string;
  readonly at: Time;
}
export interface Letters {
  readonly list: Live<readonly Letter[]>;
  lines(id: string): Live<readonly LetterLine[]>;
  /** The same words sent twice are one letter, also when the first answer got lost. `id`: the letter it became. */
  write(about: LetterAbout, words: string): Promise<Answer & { id?: string }>;
  answer(id: string, words: string): Promise<Answer>;
  /** It is settled for them. */ settle(id: string): Promise<Answer>;
  /** What they said of a letter that is settled or over. It is said once, and stays. */
  rated(id: string): Live<'helped' | 'did not help' | 'not said'>;
  rate(id: string, helped: boolean): Promise<Answer>;
}
/** The longest letter our service takes. */
export const LETTER_MOST = 10_000;
