/** "Coins up more than 5%": how far a market must have moved to be in the answer. The desk's scanner and the lists of Home and the phone read it here. */
import type { Dec } from '../../plug.ts';

const THINGS = String.raw`(?:(?:coins?|markets?|tokens?|pairs?|perps?|everything|all|any|show|find|list|see|give|me|which|what|that|are|is|have|has|with|the|scan|for) )*`,
  BY = String.raw`(up|gain(?:ed|ing|s)?|rose|risen|rising|down|lost|losing|fell|fallen|falling|dropped|dropping)(?: by)?(?: (more than|over|above|at least)| ?(>=?))? ?(\d+(?:\.\d+)?) ?(?:%|percent\b)(?: ?\+| or more)?`,
  TIME = String.raw`(?: (?:right )?now| today| (?:in |over )?(?:the )?(?:last |past )?(?:24 ?h(?:ours)?|day))?`;
const SAID = new RegExp(String.raw`\b${BY}`, 'i'),
  WHOLE = new RegExp(`^${THINGS}${BY}${TIME}$`, 'i');
export interface MovedBy {
  readonly way: 1 | -1;
  readonly than: Dec;
  /** "More than" leaves out a move of exactly that much; "at least" and a figure alone don't. */
  readonly more: boolean;
}
/** `whole`: the sentence asks for nothing else, and for the 24 hours. */
export function movedBy(text: string, whole = false): MovedBy | null {
  const [, verb, words, sign, than] = (whole ? WHOLE : SAID).exec(text.trim()) ?? [];
  if (!verb || !than) return null;
  return { way: /^(?:up|gain|ros|ris)/i.test(verb) ? 1 : -1, than, more: words ? !/least/i.test(words) : sign === '>' };
}
