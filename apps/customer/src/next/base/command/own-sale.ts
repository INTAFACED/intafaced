/**
 * "Sell my btc", "dump half my eth", "get rid of the sol I own": a sale of what somebody has. It ends in their coin or in the long they hold, and never in a
 * short, which would leave the coin where it is and put a bet against it on top.
 */
const SELL = String.raw`(?:sell(?:ing)?|dump(?:ing)?|offload(?:ing)?|unload(?:ing)?|get(?:ting)? rid of|verkauf\w*)`,
  SELLS = new RegExp(String.raw`\b${SELL}\b`, 'i'),
  ADJ = String.raw`(?:(?:own|whole|entire|full|remaining|last|spare|spot|bit of|little bit of|share of|ganze[nsm]?) )*`,
  WORD = String.raw`(\$?[a-z][\w:-]*)`,
  /** Each names the coin that is theirs. */ OWNED: readonly RegExp[] = [
    new RegExp(String.raw`\b(?:my|our|meine?[nsm]?|unsere?[nsm]?) ${ADJ}${WORD}`, 'gi'),
    new RegExp(String.raw`${WORD}(?: coins?| tokens?)?(?: that| which)? (?:i|we)(?:['’]ve| have)? (?:got|own|have|hold|bought)\b`, 'gi'),
    new RegExp(String.raw`\bwhat(?:ever)? (?:i|we)(?:['’]ve| have)? (?:got|own|have|hold)(?: in| of)? ${WORD}`, 'gi'),
    new RegExp(String.raw`\b(?:all|half|rest|third|quarter)(?: of)?(?: the| that)? ${WORD}`, 'gi'),
  ],
  /** Before the sale stands something it only is a part of: an order that is moved, a condition, another trade. */
  OTHER =
    /\b(?:cancel|move|change|raise|lower|edit|alert|tell|notify|if|when|once|unless|stop|target|long|short|buy|close|exit|flip|orders?|what|why|how|when|did|does|should|would|don['’]?t|not|never|no)\b/i;

/** "The sale of my eth" and "my eth sale" as the order they are. */
export const plainSale = (text: string): string =>
  text
    .replace(/\b(?:the |a )?sale of\b/i, 'sell')
    .replace(/\b((?:my|our) (?:[a-z][\w:-]* )?[a-z][\w:-]*) sale\b/i, 'sell $1')
    .replace(new RegExp(String.raw`\b(?:dump|offload|unload|get rid of)\b(?: off)?`, 'i'), 'sell');

/** The line is a sale, whatever is polite in front of it. "Sell short" is a short, and says so. */
export function isSale(line: string): boolean {
  const text = plainSale(line),
    at = SELLS.exec(text);
  return (
    !!at &&
    !OTHER.test(text.slice(0, at.index)) &&
    !/\bshort\b/i.test(text) &&
    !/^\S+ (?:orders?|stops?|limits?)\b/i.test(text.slice(at.index))
  );
}
/** The coin somebody calls theirs, as it was typed. */
export function ownCoin(text: string, isCoin: (word: string) => boolean): string | null {
  const plain = text.replace(/\s+/g, ' ');
  for (const re of OWNED) for (const hit of plain.matchAll(re)) if (isCoin(hit[1]!.replace('$', '').toLowerCase())) return hit[1]!;
  return null;
}
/** Null: it is no sale, or nobody said that the coin is theirs. */
export const ownSale = (line: string, isCoin: (word: string) => boolean): string | null =>
  isSale(line) ? ownCoin(plainSale(line), isCoin) : null;

const escaped = (x: string): string => x.replace(/[$.*+?^{}()|[\]\\]/g, '\\$&');
/** "Sell my position", "dump my bags": something of theirs, and no coin is named. Null: it is no such sale. */
export function ownThing(line: string): { readonly word: string; readonly is: 'trade' | 'coin' | 'either' } | null {
  const word = isSale(line)
    ? /\b(?:my|our) (?:(?:open|whole|entire|current) )*(positions?|trades?|longs?|bags?|holdings?|coins?|tokens?|crypto|stuff)\b/i.exec(
        plainSale(line),
      )?.[1]
    : undefined;
  if (!word) return null;
  return { word, is: /^(?:pos|tra|long)/i.test(word) ? 'trade' : /^(?:bag|stuff)/i.test(word) ? 'either' : 'coin' };
}
/** The same sale with the word in it that says whose coin it is. */
export const asTheirs = (sale: string, coin: string): string =>
  sale.replace(new RegExp(String.raw`(\bof )?(?<![\w-])${escaped(coin)}(?![\w-])`, 'i'), (all, of: string | undefined, at: number) =>
    of ? `of my ${coin}` : /(?:\d[\w%]*|half|all|some|third|quarter) $/.test(sale.slice(0, at)) ? `of my ${coin}` : `my ${coin}`,
  );

/** The same sale of one market: the coin that is held, or the long that is closed. */
export function saleOf(line: string, coin: string, market: string, how: 'sell' | 'close'): string {
  const word = escaped(coin);
  return plainSale(line)
    .replace(/\s+/g, ' ')
    .replace(
      new RegExp(String.raw`\bwhat(?:ever)? (?:i|we)(?:['’]ve| have)? (?:got|own|have|hold)(?: in| of)? (?=${word}(?![\w-]))`, 'i'),
      'all ',
    )
    .replace(
      new RegExp(
        String.raw`(^|[^\w-])(${word})(?: coins?| tokens?)?(?: that| which)? (?:i|we)(?:['’]ve| have)? (?:got|own|have|hold|bought)\b`,
        'i',
      ),
      '$1$2',
    )
    .replace(new RegExp(String.raw`(^|[^\w-])(?:(?:my|our|the) )?${ADJ}${word}(?: coins?| tokens?)?(?![\w-])`, 'i'), `$1${market}`)
    .replace(SELLS, how);
}
