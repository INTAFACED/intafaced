/**
 * Several of theirs, called by their names: "mach alle drei gewinner halb zu nvda btc sol", "bin my two open shorts Tesla and Ether". What kind they are and
 * how many is said beside the names, and the names are what counts. Put in the plain words the reader knows, one trade after the other.
 */
import { patterned } from './patterns';
export const NAMES =
    '(?:btc|bitcoin|eth|ether|ethereum|sol|solana|hype|xrp|ripple|doge|dogecoin|link|chainlink|gold|silver|silber|nvda|nvidia|tsla|tesla|spx|sp500|s&p(?: ?500)?|s and p|nasdaq|ndx|aapl|apple|google|googl|coinbase|coin|pltr|palantir|mstr|avax|avalanche|hyperliquid|microstrategy|copper|kupfer|platinum|platin|palladium|ada|cardano|ltc|litecoin|bnb|zec|zcash|sui|near|(?:us|wti)[- ](?:oil|öl|crude)|wti|brent(?:[- ](?:crude|oil|öl))?|crude(?:[- ]oil)?|oil|öl|natgas|natural gas|erdgas|gas|amazon|amzn|microsoft|msft|netflix|nflx|amd|polkadot|aave|uniswap|pepe|bonk|fartcoin|arbitrum|monero|xmr|stellar|xlm|tron)',
  LIST = patterned(`(?<![\\p{L}\\d])${NAMES}(?:(?:, (?:and |und )?| and | und | & | )${NAMES}){1,5}(?![\\p{L}\\d])`, 'iu'),
  ONE = patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu'),
  KIND =
    /(?<!\p{L})(?:\p{L}*trades?|positions?|positionen|longs?|shorts?|gewinner|winners?|verlierer|losers?|losing|winning|roten?|red ones|dinger|ones|bets?|wetten)(?!\p{L})/iu,
  SHUT =
    /(?<!\p{L})(?:close[sd]?|closing|schlie(?:ß|ss)\p{L}*|geschlossen|zu|zumachen|raus|weg|off|gone|bin|kill|nuke|dump|exit|book|dicht\p{L}*|beend\p{L}*|cut|trim\p{L}*|halbier\p{L}*|rente|hau|out)(?!\p{L})/iu,
  /** Anything beside a plain close: then the sentence is for the reader that goes word by word. */
  MORE =
    /(?<!\p{L})(?:stops?|stopps?|targets?|ziele?|margin|leverage|hebel|coins?|münzen?|spot|buy|kauf\p{L}*|long gehen|short gehen|open(?: an?| new)|if|wenn|sobald|when|once|falls|at|bei|to|auf(?! einen rutsch| einmal)|orders?|auftr\p{L}*|not|nicht|kein\p{L}*|don['’]?t|keep|behalt\p{L}*|bleib\p{L}*|flip|dreh\p{L}*|proceeds|erlös|dollars?|bucks)(?!\p{L})|\$/iu,
  HALF = /(?<!\p{L})(?:half|halb|hälfte|halbier\p{L}*)(?!\p{L})|(?<!\d)50 ?(?:%|percent|prozent)/giu,
  COUNT: Readonly<Record<string, number>> = { beide: 2, beiden: 2, both: 2, two: 2, zwei: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5, six: 6, sechs: 6 }; // prettier-ignore

/** Said of the ones that go, and no wish about a stop: "close all three no-stop nvda eth doge". */
const BARE =
  /(?<!\p{L})(?:(?:with )?no[- ]stops?|without (?:a )?stops?|ohne (?:einen? )?stopp?s?|stopless|unprotected|ungesicherten?)(?!\p{L})/giu;
export function listed(said: string): string {
  const cut = BARE.test(said) && SHUT.test(said) ? said.replace(BARE, 'trades') : said,
    now = several(cut);
  return now === cut ? said : now;
}
function several(sentence: string): string {
  const bare = sentence.replace(HALF, ' '),
    list = LIST.exec(sentence);
  if (!list || !KIND.test(sentence) || !SHUT.test(sentence)) return sentence;
  // Whoever is left out is named before the ones that go: "all my longs except Nvidia, so Ether and Bitcoin".
  const outside = bare.replace(LIST, ' '),
    except = /(?<!\p{L})(?:except|außer|ausser|bis auf|but not) (?:\p{L}+ ){0,2}?\p{L}+(?:,| also| so| i\.?e\.?| sprich)/iu;
  if (MORE.test(outside.replace(except, ' ')) || /\d/.test(outside)) return sentence;
  const names = [...list[0].matchAll(ONE)].map((m) => m[0]),
    other = outside.replace(except, ' ').match(ONE) ?? [],
    counts = [...outside.toLowerCase().matchAll(/\p{L}+/gu)].flatMap((m) => COUNT[m[0]] ?? []);
  if (names.length < 2 || other.length || counts.some((n) => n !== names.length)) return sentence;
  if (patterned('(?<!\\p{L})(?:except|außer|ausser|bis auf|but not)(?!\\p{L})', 'iu').test(outside) && !except.test(outside))
    return sentence;
  const half = sentence.search(HALF) >= 0,
    // "Tesla and SOL long": the one word beside the last is no side of both.
    side = /(?<!\p{L})shorts(?!\p{L})/iu.test(outside) ? 'short' : /(?<!\p{L})longs(?!\p{L})/iu.test(outside) ? 'long' : 'trade';
  if (/(?<!\p{L})(?:third|quarter|drittel|viertel|part|teil|some|etwas)(?!\p{L})/iu.test(outside)) return sentence;
  return names.map((n) => `close ${half ? 'half of ' : ''}my ${n} ${side}`).join(' and ');
}
