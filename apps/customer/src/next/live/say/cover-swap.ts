/**
 * One thing sold and another one bought with what it brings in, in whatever words: "Offload 600 out of my 900 XRP tokens, then put half that cash into spot
 * Cardano", "Halbier meinen BTC-Trade und schieb den Erlös in Spot-Litecoin", "Swap my Link into Bitcoin". Before the first join stands what goes and how much
 * of it, behind it where the money goes. Every word has to be one of those such a sentence needs; with any other it stays as it was.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';

const w = (body: string, flags = 'iu'): RegExp => patterned(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  NAME = patterned(`(?<![\\p{L}\\d])(?:(?:Micro)?Strategy|(?!coins?(?!\\p{L}))${NAMES})s?(?![\\p{L}\\d])`, 'giu'),
  HALF = w('half|halve|50 ?%|0\\.5(?= (?:of|the|that|von|vom|davon))|(?:die |der )?hälfte|halbe[nrs]?|halbier(?:e|en)?', 'giu'),
  COIN = w('coins?|münzen|tokens?|spot|real|actual|physical|echte[nrms]?|bestand|münzbestand|stash'),
  TRADE = w('\\p{L}*trade|long|short|position|bet|\\p{L}*wette|leveraged|gehebelte[nrs]?'),
  /** What stands between the two: "and", "then", a comma, an arrow. */
  JOIN = /,? (?:and|und)(?: (?:then|dann|danach|direkt|gleich))? |, (?:then |dann |danach |and |und )?|; ?| (?:then|dann) | ?(?:->|→|=>) ?| [–—-] /giu,
  SWAPS = w('swap|swappen|umswappen|turn|convert|exchange|change|tausch(?:e|en)?|umtauschen|wechsel|wechsle|wandel|wandle|wandeln|umwandeln|tauschen|wechseln|reassign|switch'),
  SELLS = w('sell|selling|sold|clos(?:e|ing|ed)|dump|cash|exit|flatten|offload(?:ing)?|unload(?:ing)?|flog|ditch|kill|rid|cut|trim|halve|liquidat(?:e|ing)|take|verkauf(?:e|en)?|verklopp(?:e|en)?|schlie(?:ß|ss)(?:e|en)?|mach(?:e|en)?|stoß(?:e|en)?|abstoßen|lös(?:e|en)?|auflösen|beende|gib|kipp(?:e|en)?|hau(?:e|en)?|schmei(?:ß|ss)(?:e|en)?|halbier(?:e|en)?|loswerden|raus|weg|nimm|hol'), // prettier-ignore
  FRONT = /^(?:reassign|switch|sell|selling|sold|clos(?:e|ing|ed)|dump|cash|out|exit|flatten|offload(?:ing)?|unload(?:ing)?|flog|ditch|kill|get|rid|cut|trim|halve|liquidat(?:e|ing)|take|move|swap|swappen|turn|convert|exchange|change|tausch(?:e|en)?|wechsel|wechsle|wandel|wandle|verkauf(?:e|en)?|verklopp(?:e|en)?|schlie(?:ß|ss)(?:e|en)?|mach(?:e|en)?|stoß(?:e|en)?|abstoßen|lös(?:e|en)?|auflösen|auf|beende|gib|abgeben|kipp(?:e|en)?|hau(?:e|en)?|schmei(?:ß|ss)(?:e|en)?|halbier(?:e|en)?|loswerden|ab|zu|dicht|raus|weg|platt|glatt|flat|glattstellen|please|bitte|now|jetzt|sofort|mal|mir|my|mein(?:e[nmrs]?)?|the|die|der|das|de[nmr]|of|von|vom|aus|off|in|all|alle|ganze[nrs]?|entire|whole|full|komplett(?:e[nrs]?)?|laufende[nrs]?|running|open|offene[nrs]?|current|just|erst|first|direkt|direct(?:ly)?|own|eigenen?|i|want|to|ich|will|möchte|ok|okay|so|hey|yo|then|bei|beim|nimm|hol|some|worth|entirely|completely|straight|away|right)$/iu, // prettier-ignore
  MONEY = w('(?:the |das |den |dem |die |vom |von |that |this |those |all |ganze[ns]? |whole |full |every )*(?:cash|money|geld|kohle|funds|coin sale|sale|erl(?:ö|oe)se?s?|proceeds|rückfluss(?:es)?|auszahlung|einnahmen|payouts?|gegenwert|betrag|summe|takings|(?:every |each |jeden |jeder )(?:last )?(?:dollars?|cents?|penny)(?: (?:that |die |der |davon )?(?:comes back|comes out|zurückkommt|rauskommt))?|(?:whatever|what|was)(?: (?:it|that|this|dabei|da|dann))? (?:returns|frees up|gets freed up|is freed up|comes in|comes back|comes out|brings(?: in)?|raises|makes|rauskommt|reinkommt|frei wird))(?: (?:that|die|das))?'), // prettier-ignore
  BUYS = w('buy|kauf(?:e|en)?|hol(?:e|en)?|get|grab|put|move|roll|pour|shove|stick|sweep|throw|dump|invest(?:ier(?:e|en)?)?|reinvest|park|channel|funnel|send|turn|use|nimm|nutz(?:e|en)?|steck(?:e|en)?|leg(?:e|en)?|anlegen|pack(?:e|en)?|schieb(?:e|en)?|tu|schicht(?:e|en)?|umschichten|swap|tausch(?:e|en)?|in|into|to'), // prettier-ignore
  BACK = /^(?:buy|kauf(?:e|en)?|hol(?:e|en)?|get|grab|put|move|roll|pour|shove|stick|sweep|throw|dump|invest(?:ier(?:e|en)?)?|reinvest|park|channel|funnel|send|turn|use|take|nimm|nutz(?:e|en)?|steck(?:e|en)?|leg(?:e|en)?|anlegen|pack(?:e|en)?|schieb(?:e|en)?|tu|schicht(?:e|en)?|umschichten|swap|tausch(?:e|en)?|swappen|umswappen|tauschen|umtauschen|wechseln|umwandeln|stecken|investieren|in|into|to|for|für|gegen|with|mit|from|von|vom|davon|daraus|dafür|damit|it|them|that|this|those|alles|everything|all|the|das|die|der|den|dem|ganze[nrms]?|of|out|some|me|mir|ein|paar|instead|stattdessen|directly|direct|direkt|gleich|sofort|straight|right|komplett|immediately|now|jetzt|then|dann|just|back|and|und|an|rein|um|please|bitte|frei|gewordene|freigewordene|freed|freed-up|up|i|ich|will|möchte|my|meinem|aus|bestand)$/iu; // prettier-ignore

export function swapped(sentence: string): string {
  if (/\?\s*$/.test(sentence) || sentence.length > 260 || /\$/.test(sentence)) return sentence;
  const s = compileSpokenNumbers(sentence);
  if (/\$/.test(s)) return sentence;
  const at = [...s.matchAll(NAME)].map((m) => ({ x: m[0].replace(/(?<=\p{Ll}{3})s$/u, ''), from: m.index, to: m.index + m[0].length })),
    sold = at[0],
    got = at.at(-1);
  if (
    !sold ||
    !got ||
    at.slice(0, -1).some((x) => x.x.toLowerCase() !== sold.x.toLowerCase()) ||
    got.x.toLowerCase() === sold.x.toLowerCase()
  )
    return sentence;
  const last = at.at(-2)!,
    swap = SWAPS.test(s),
    // Its kind belongs to it: "XRP tokens", "BTC-Trade".
    kind = /^(?:[- ](?:coins?|münzen|tokens?|\p{L}*trade|long|short|position|stash))?/iu.exec(s.slice(last.to))![0],
    end = last.to + kind.length,
    between = s.slice(end, got.from),
    join = [...between.matchAll(JOIN)][0];
  if (!join && !swap) return sentence;
  const front = s.slice(0, join ? end + join.index : end),
    back = s.slice(join ? end + join.index + join[0].length : end),
    arrow = join ? /->|→|=>/.test(join[0]) : false;
  // What goes, and how much of it.
  const bare = front.replace(NAME, ' '),
    half = front.match(HALF) !== null,
    figures = [...bare.replace(HALF, ' ').matchAll(/(?<![\p{L}\d.,])(?:\d[\d.,]*\d|\d)(?![\p{L}\d]| ?%)/gu)].map((m) => m[0]),
    frontWords = bare.replace(HALF, ' ').match(/[\p{L}%]+/gu) ?? [],
    coin = COIN.test(front),
    trade = TRADE.test(front);
  if (coin && trade) return sentence;
  if (/%/.test(bare.replace(HALF, ' ')) || !frontWords.every((x) => FRONT.test(x) || COIN.test(x) || TRADE.test(x))) return sentence;
  if (!swap && !SELLS.test(front)) return sentence;
  // "Half of my twelve", "300 of my 900": the figure behind "my" is what there is of them.
  const total = /(?<!\p{L})(?:my|mein\p{L}*|der|the) (?<n>\d[\d.,]*\d|\d)(?![\p{L}\d%])/iu.exec(bare)?.groups!['n'],
    parts = figures.filter((x) => x !== total);
  if (figures.length > 2 || parts.length > 1 || (half && parts.length) || (trade && figures.length)) return sentence;
  // Where it goes.
  const behind = back.replace(NAME, ' '),
    share = behind.match(HALF) !== null,
    money = behind.replace(HALF, ' ').replace(MONEY, ' § '),
    words: readonly string[] = money.match(/[\p{L}§-]+/gu) ?? [];
  if (/\d|%/.test(money) || TRADE.test(behind) || !words.every((x) => x === '§' || /^-+$/.test(x) || BACK.test(x) || COIN.test(x)))
    return sentence;
  const it = words.includes('§') || w('it|them|that|alles|everything|davon|daraus').test(money);
  if (!it && !arrow && !(swap && !join)) return sentence;
  if (!arrow && !swap && !BUYS.test(behind)) return sentence;
  const x = sold.x,
    amount = parts[0]?.replace(',', '.'),
    kindOf = coin || (swap && !trade) ? ' coins' : '',
    goes = trade
      ? half
        ? `close half of my ${x} trade`
        : `close my ${x} trade`
      : half
        ? `sell half of my ${x}${kindOf}`
        : amount
          ? `sell ${amount} of my ${x}${kindOf}`
          : `sell all of my ${x}${kindOf}`;
  return `${goes} and put ${share ? 'half of ' : ''}the proceeds into ${got.x}${COIN.test(behind) || swap ? ' coins' : ''}`;
}
