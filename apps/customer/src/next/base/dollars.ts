/**
 * How dollars are written and rounded where something is only expected: on the desk, on the Mac and on the phone alike, so that a row under a sentence
 * says the same amount as the sentence. What has already happened is rounded the ordinary way.
 */
import { round } from './dec.ts';
import type { Dec } from '../plug.ts';

/** What a trade would make, in cents: never shown better than it is. */
export const noBetter = (a: Dec): Dec => round(a, 2, 'floor');
/** What something would cost, in cents: never shown smaller than it is. */
export const noLess = (a: Dec): Dec => round(a, 2, 'ceil');
/** The engine counts in USDC; a person reads dollars. "10.38 USDC" becomes "$10.38", and "200.5 USDC" becomes "$200.50". */
export const dollars = (words: string): string =>
  words.replace(/(\d[\d,]*(?:\.\d+)?)\s*USDC\b/g, '$$$1').replace(/\$[\d,]+\.\d(?!\d)/g, (x) => `${x}0`);
