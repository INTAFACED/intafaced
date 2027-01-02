/**
 * The words that say an order waits for the price to break through, wherever they stand in a sentence, in English and in Spanish. Both readers ask
 * here: the one that makes such an order (`stop-entry.ts`), and the one of every other line (`live/say/reader.ts`), which never makes an order of now
 * out of a sentence that holds them.
 */
const EVEN = String.raw`(?![\s-]*even)`,
  /** "Stop entry 60.5". Without a number behind it "stop entry" is the stop at the price somebody came in at. */
  ENTRY = String.raw`\bstop[\s-]+(?:(?:limit|market|order)[\s-]+)*(?:entry|limit)(?:[\s-]+(?:order|price))*\s*(?:at|@|of|above|over|below|under)?\s*\$?\d`;
const WAITS = new RegExp(
  [
    ENTRY,
    String.raw`\bbreak(?:s|ing|[\s-]*out|[\s-]*down|[\s-]*through)?\b${EVEN}`,
    String.raw`\b(?:romp(?:e|a|er|iendo)|ruptura|rotura|super(?:a|e|ar)|pierd(?:e|a)|perder)(?![\p{L}])`,
    String.raw`\btrigger(?:ed)?(?:\s+(?:at|price|of|@))*\s*\$?\d`,
    String.raw`\b(?:stop\s+de\s+entrada|entrada\s+(?:en\s+)?stop)\b`,
    String.raw`(?<![\p{L}])(?:ausbruch|durchbr(?:icht|uch)|bricht)(?![\p{L}])`,
  ].join('|'),
  'iu',
);
/** It names a breakout: whatever this sentence opens, it doesn't open it now. */
export const waitsToBreak = (line: string): boolean => WAITS.test(line);

/** Said where a sale waits for a price in words that no reader takes whole. */
export const SELL_LATER =
  'This waits for a price. Say “close my btc if it drops to 48000” for a trade, or “sell stop btc 48000 $1000 stop 2%” for a new short.';

/** What a line offers holds "buy stop sol 61 …": it asks whether to wait for that price or go in now, and nothing else may stand in its place. */
export const offersToWait = (next: readonly string[]): boolean => next.some((line) => /^(?:buy|sell) stop /.test(line));

/** "Break even at 60": where a stop should go later, and no price to come in at. */
export const evenLater = (line: string): string | null =>
  /\bbreak[\s-]*even\s+(?:at|@|when|if|once|after|above|below)\s+(?:\w+\s+){0,3}\$?\d[\d.,]*k?/i.exec(line)?.[0] ?? null;

const SPANISH =
    /(?<![\p{L}])(?:romp(?:e|a|er|iendo)|ruptura|rotura|super(?:a|e|ar)|pierd(?:e|a)|perder|(?:por\s+)?(?:encima|debajo)|entrada|si|cuando)(?![\p{L}])/iu,
  OPENS = /(?<![\p{L}])(?:stop\s+de\s+entrada|c[oó]mpr(?:a|ar|o|e|ame)|vend(?:e|er|o|a)|largos?|cortos?|buy|sell|long|short)(?![\p{L}])/iu,
  WORDS: readonly (readonly [said: string, ours: string])[] = [
    [String.raw`por\s+encima\s+del?|por\s+encima|encima\s+del?`, 'above'],
    [String.raw`por\s+debajo\s+del?|por\s+debajo|debajo\s+del?`, 'below'],
    [String.raw`(?:orden\s+)?(?:stop\s+de\s+entrada|entrada\s+(?:en\s+)?stop)`, 'stop entry'],
    [String.raw`en\s+cuanto|cuando|tras|si|al`, 'if'],
    [String.raw`romp(?:e|a|er|iendo)`, 'breaks'],
    [String.raw`ruptura|rotura`, 'breakout'],
    [String.raw`super(?:a|e|ar)`, 'breaks above'],
    [String.raw`pierd(?:e|a)|perder`, 'breaks below'],
    [String.raw`c[oó]mpr(?:a|ar|o|e|ame)`, 'buy'],
    [String.raw`vend(?:e|er|o|a)`, 'sell'],
    [String.raw`(?:en\s+)?largos?`, 'long'],
    [String.raw`(?:en\s+)?cortos?`, 'short'],
    [String.raw`sin\s+stop`, 'no stop'],
    ['objetivo', 'target'],
    [String.raw`arriesg(?:a|ar|o|ando)|riesgo`, 'risk'],
    [String.raw`l[ií]mite`, 'limit'],
    [String.raw`d[oó]lares`, 'dollars'],
    [String.raw`mis?|nuestr[oa]s?`, 'my'],
    [String.raw`por\s+ciento`, '%'],
    ['con', 'with'],
    ['una?|el|la|los|las|lo|del?|en|a|y|precio|abr(?:e|ir)|entr(?:a|ar)|pon(?:me|er)?', ''],
  ];
/** "Compra sol $1500 si rompe 60.5 stop 2%" in the words the reader knows. Anything that isn't Spanish stays as it is. */
export function breakInEnglish(line: string): string {
  if (!SPANISH.test(line) || !OPENS.test(line)) return line;
  return WORDS.reduce((text, [said, ours]) => text.replace(new RegExp(`(?<![\\p{L}\\d])(?:${said})(?![\\p{L}\\d])`, 'giu'), ours), line)
    .replace(/\s+/g, ' ')
    .trim();
}
