/**
 * "When did I buy SOL", "at what price did I sell ETH", "wann habe ich SOL gekauft": asks for the newest purchase or sale of one coin, and never for an
 * order. Only where the whole line says that and names a coin that is here: one word more and it stays as it was.
 */
import type { Market } from '../../plug.ts';
import type { Shelf } from './markets.ts';
import { plain } from './plain.ts';

export type Way = 'bought' | 'sold';
const NAME = String.raw`(?<name>[\p{L}\p{N}][\p{L}\p{N}.&'-]*(?: [\p{L}\p{N}&][\p{L}\p{N}.&'-]*){0,2}?)`,
  BUY = '(?:(?<buy>buy|bought|purchased?)|(?<sell>sell|sold))',
  LATELY = '(?: (?:last|most recently|the last time|zuletzt|das letzte mal))?',
  OF_IT = '(?: (?:my|the|some|any|meine?[nrms]?|de[nrm]|die|das))?',
  GEKAUFT = '(?:(?<buy>gekauft)|(?<sell>verkauft))';
const ASKED = [
  `when (?:did|have) i${LATELY} ${BUY}${OF_IT} ${NAME}${LATELY}`,
  `(?:at |for )?(?:what|which) price (?:did|have) i${LATELY} ${BUY}${OF_IT} ${NAME}${LATELY}(?: (?:at|for))?`,
  `wann (?:habe?|hab') ich${LATELY}${OF_IT} ${NAME}${LATELY} ${GEKAUFT}`,
  `(?:zu|für) (?:welchem|welchen|was für einem) (?:preis|kurs) (?:habe?|hab') ich${LATELY}${OF_IT} ${NAME}${LATELY} ${GEKAUFT}`,
].map((one) => new RegExp(`^${one}$`, 'iu'));
/** These stand for something said before, and are no name. */
const POINTS = /^(?:it|this|that|these|those|them|one|some|more|most|all|everything|anything|something|es|alles|etwas|was|mehr)$/i;

/** The markets of the coin that was named, and which way. Null: that isn't the question, or no market here has that name. */
export function dealAsked({ calls, said }: Pick<Shelf, 'calls' | 'said'>, text: string) {
  const t = text
    .normalize('NFC')
    .trim()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[?!.\s]+$/, '');
  // All four questions require “I” or “ich” between words. Check that before matching market names.
  if (!/ i(?:ch)? /iu.test(t)) return null;
  for (const re of ASKED) {
    const { name, sell } = re.exec(t)?.groups ?? {};
    if (!name || POINTS.test(name)) continue;
    const word = plain(name).replaceAll(' ', ''),
      markets: readonly Market[] = calls.get(word) ?? said.get(word) ?? [];
    return markets.length ? { way: (sell ? 'sold' : 'bought') as Way, word, markets } : null;
  }
  return null;
}
