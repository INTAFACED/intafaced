/**
 * A trade that is to be so many dollars big: "bring Nvidia down to 500 dollars", "make it a 1,000 dollar position". What has to go or come is the
 * difference to what it is worth now, never the figure that was said.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { div, mul, ONE, parse, round, text, toStep, ZERO, type Look, type Mine } from './seen';
import { take } from './talk-words';

const MY = '(?:my |the |mein(?:e[nmrs]?)? |den |die |das |dem )?',
  X = `(?<x>${NAMES})`,
  KIND = "(?<k>[- ](?:trade|position|long|short|bet|wette|perp|future))?(?:[’']?s size| size|[- ]größe)?",
  N = '\\$ ?(?<a>\\d[\\d.,]*\\d|\\d)|(?<b>\\d[\\d.,]*\\d|\\d) ?(?:\\$|dollars?|bucks|usd)',
  ONLY = '(?:(?:just|only|about|around|a total of|nur(?: noch)?|noch|etwa|rund|insgesamt|genau|exactly|ungefähr) )*',
  FRONT =
    '^(?:(?:please|bitte|hey|ok|okay|now|jetzt|so|just|kannst du|can you|could you|let[’\\x27]?s|i want to|i[’\\x27]?d like to|ich will|ich möchte) )*',
  BACK = '(?:,? (?:please|bitte|now|jetzt|in total|total|overall|insgesamt|gesamt|in size|big|groß|worth|wert))*[\\s.!]*$',
  VERB =
    '(?:reduce|bring|trim|cut|lower|shrink|take|get|scale|size|make|raise|increase|grow|build|reduzier(?:e|en)?|verringer(?:e|n)?|verkleiner(?:e|n)?|senk(?:e|en)?|kürz(?:e|en)?|bring(?:e|en)?|fahr(?:e|en)?|erhöh(?:e|en)?|vergrößer(?:e|n)?|stock(?:e|en)?|mach(?:e|en)?)',
  AFTER =
    '(?:reduzieren|verringern|verkleinern|senken|kürzen|bringen|runterfahren|zurückfahren|runter|hoch|herunter|rauf|erhöhen|vergrößern|aufstocken|runterbringen|hochfahren|ausbauen|abbauen|eindampfen|stutzen|trimmen)',
  TO: readonly RegExp[] = [
    `${FRONT}${VERB} ${MY}${X}${KIND} (?:back |down |up |runter |hoch |zurück )?(?:to|auf) ${ONLY}(?:${N})(?: ${AFTER})?${BACK}`,
    `${FRONT}${MY}${X}${KIND} (?:back |down |up |bitte |wieder )*(?:to|auf) ${ONLY}(?:${N}) ${AFTER}${BACK}`,
    `${FRONT}(?:make|turn) ${MY}${X}${KIND} (?:into )?an? (?:${N})[- ](?:position|trade|long|short|bet)${BACK}`,
    `${FRONT}(?:i want )?${MY}${X}${KIND} (?:to be|should be|has to be|soll) ${ONLY}(?:${N}|worth ${ONLY}(?:${N.replace('<a>', '<a2>').replace('<b>', '<b2>')}|(?<c>\\d[\\d.,]*\\d)))(?: (?:groß|wert|big|worth))*(?: sein)?${BACK}`,
  ].map((one) => patterned(one, 'iu'));

/** "Get Nvidia up to 8 shares", "Hype-Position auf 5 Stück", "get my XRP stack to 1000": how many there are to be, and not how many come or go. */
const UNIT =
    '(?: ?(?<r>shares?|coins?|aktien?|münzen|stück|units?|contracts?|kontrakte|pieces|ounces?|barrels?|unzen?|btc|eth|sol|xrp|bitcoins?|ether|solana))?',
  HOARD = '(?<h>[- ](?:coins?|münzen|stack|holdings?|bestand|stash|spot|bag|coinbestand))?',
  UPDOWN = '(?:back |down |up |bitte |wieder |runter |hoch |zurück |nur (?:noch )?)*',
  Q = '(?<q>\\d[\\d.,]*\\d|\\d)',
  SO_BIG: readonly RegExp[] = [
    `${FRONT}(?:${VERB}|round|top|fill|stock|aufstock\\p{L}*|set|put|setz(?:e)?) ${MY}${X}${HOARD}${KIND} ${UPDOWN}(?:to|auf) ${ONLY}${Q}${UNIT}(?: ${AFTER}| aufrunden| auffüllen)?${BACK}`,
    `${FRONT}${MY}${X}${HOARD}${KIND} ${UPDOWN}(?:to|auf) ${ONLY}${Q}${UNIT}(?: (?:${AFTER}|aufrunden|auffüllen))${BACK}`,
    `${FRONT}${MY}${X}${HOARD}(?<k>[- ](?:trade|position|long|short)) ${UPDOWN}(?:to|auf) ${ONLY}${Q}(?: ?(?<r>shares?|coins?|aktien?|münzen|stück|units?))${BACK}`,
    `${FRONT}make ${MY}${X}${HOARD}${KIND} ${ONLY}${Q}${UNIT} (?:big|in size|in total)${BACK}`,
    `${FRONT}(?:i want )?${MY}${X}${HOARD}${KIND} (?:to be|should be|has to be|soll) ${ONLY}${Q}${UNIT}(?: (?:groß|big))?(?: sein)?${BACK}`,
  ].map((one) => patterned(one, 'iu')),
  FEWER =
    /(?<!\p{L})(?:reduce|trim|cut|lower|shrink|down|\p{L}*reduzier\p{L}*|verringer\p{L}*|\p{L}*verkleiner\p{L}*|senk\p{L}*|kürz\p{L}*|runter\p{L}*|herunter|abbauen|only|nur)(?!\p{L})/iu,
  LARGER =
    /(?<!\p{L})(?:raise|increase|grow|up|top|round|fill|erhöh\p{L}*|vergrößer\p{L}*|\p{L}*aufstock\p{L}*|stock\p{L}*|hoch\p{L}*|rauf|aufrunden|auffüllen|ausbauen)(?!\p{L})/iu;
export function soBig(s: Mine, look: Look, all: readonly Market[], sentence: string): string {
  if (sentence.length > 120 || s.unread) return sentence;
  const said = compileSpokenNumbers(sentence),
    g = SO_BIG.map((one) => one.exec(said)?.groups).find((x) => x);
  if (!g || /\d ?(?:%|percent|prozent|x|fach|\$|dollars?|bucks)(?!\p{L})|\$/iu.test(said)) return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    p = g['h'] ? undefined : s.pos.find((one) => ids.has(base(one.market))),
    c = g['k'] || s.coinsUnread ? undefined : s.coins.find((one) => ids.has(base(one.market))),
    is = (g['k'] ?? '').trim().replace('-', '').toLowerCase();
  // Both of the same name: then it is asked which. And a trade the other way isn't the one that was named.
  if (!p === !c || (!g['k'] && !g['h'] && s.coinsUnread)) return sentence;
  if (p && ((is === 'long' && p.dir !== 1) || (is === 'short' && p.dir !== -1))) return sentence;
  const has = p ? p.size : c!.amount,
    mark = look.mark(p ? p.market : c!.market),
    wanted = parse(g['q']!.replace(/[.,](?=\d{3}(?!\d))(?<!(?<![\d])0[.,])/g, '').replace(',', '.'));
  if (!mark || wanted <= ZERO || wanted === has) return sentence;
  // Without its unit it may be dollars: taken for so many only where dollars make no sense.
  const near = (one: bigint, other: bigint): boolean => one * 10n >= other && one <= other * 10n;
  if (!g['r'] && (!near(wanted, has) || near(wanted, mul(has, mark)))) return sentence;
  if ((wanted > has && FEWER.test(said)) || (wanted < has && LARGER.test(said))) return sentence;
  const name = base(p ? p.market : c!.market),
    by = text(wanted > has ? wanted - has : has - wanted);
  return p
    ? wanted > has
      ? `add ${by} ${/^(?:BTC|ETH|SOL|XRP|DOGE|LINK|HYPE)$/.test(name) ? name : 'shares'} to my ${name} trade`
      : `close ${by} of my ${name} trade`
    : wanted > has
      ? `buy ${by} ${name} coins`
      : `sell ${by} of my ${name} coins`;
}

/** "Loosen the Ether stop by 20 dollars": which way that is, the side of the trade says. */
const LOOSER = patterned(
  `${FRONT}(?<v>loosen|widen|relax|tighten|narrow|locker(?:e)?|zieh(?:e)? enger) ${MY}${X}${KIND}(?:[’']?s)?[- ]stopp?(?:s)? (?:by |um )?(?:${N})${BACK}`,
  'iu',
);
export function looser(s: Mine, all: readonly Market[], sentence: string): string {
  const g = sentence.length > 100 || s.unread ? undefined : LOOSER.exec(compileSpokenNumbers(sentence))?.groups;
  if (!g) return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    p = s.pos.find((one) => ids.has(base(one.market)));
  if (!p?.stop) return sentence;
  const away = /^(?:loosen|widen|relax|locker)/iu.test(g['v']!);
  return `${(p.dir === 1) === away ? 'lower' : 'raise'} my ${base(p.market)} stop by ${(g['a'] ?? g['b'])!} dollars`;
}

/** "Buy Tesla back at 370": out of the short they have, and with none it is bought. */
const BACK_AGAIN: readonly RegExp[] = [
  `${FRONT}buy (?:back ${MY}(?:(?<n>\\d[\\d.,]*|half|all)(?: of)? (?:of )?(?:my |the )?)?${X}|${MY}(?:(?<n2>\\d[\\d.,]*|half|all)(?: of)? (?:of )?(?:my |the )?)?${X.replace('<x>', '<x2>')} back)(?<c> (?:coins?|short|trade|position))?(?<e>(?: (?:at|for|if|when) .*)?)${BACK}`,
  `${FRONT}kauf(?:e)? ${MY}(?:(?<n>\\d[\\d.,]*|hälfte)(?: von| der)? )?${X}(?<c> (?:coins?|münzen|short|trade|position))? (?:zurück|wieder)(?<e>(?: (?:bei|für|wenn) .*)?)${BACK}`,
].map((one) => patterned(one, 'iu'));
export function boughtBack(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 120 || s.unread) return sentence;
  const g = BACK_AGAIN.map((one) => one.exec(sentence)?.groups).find((x) => x);
  if (!g) return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    x = (g['x'] ?? g['x2'])!,
    n = (g['n'] ?? g['n2'] ?? '').trim(),
    ids = new Set(take(`my ${x}`, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    p = s.pos.find((one) => ids.has(base(one.market))),
    coin = /coin|münze/iu.test(g['c'] ?? '');
  if (p?.dir === -1 && !coin)
    return `close ${/^\d/.test(n) ? `${n} units of ` : /half|hälfte/iu.test(n) ? 'half of ' : ''}my ${x} short${g['e'] ?? ''}`;
  return /^(?:half|hälfte|all)$/iu.test(n) ? sentence : `buy ${n ? `${n} ` : ''}${x}${n || coin ? ' coins' : ''}${g['e'] ?? ''}`;
}

/** "Keep 2 Nvidia, sell the rest", "all but one Nvidia share", "I only want to hold 20 Link": the others go. */
const REST = '(?:shares?|coins?|aktien?|münzen|stück|units?|contracts?|ounces?|barrels?|unzen?)',
  SO_MANY = `(?<n>one|eine?n?|\\d[\\d.,]*\\d|\\d) (?:${REST} )?(?:of )?(?:my |the |meiner? )?${X}(?:[- ]${REST})?`,
  SOLD = '(?:sell|close|dump|shut|exit|cash out|get rid of|offload|verkauf(?:e|en)?|schließ(?:e|en)?|mach(?:e)?|weg mit)',
  LESS = '(?:but(?: for)?|except(?: for)?|apart from|bis auf|außer|minus)',
  LEFT_OVER: readonly RegExp[] = [
    `${FRONT}(?:keep|hold|leave|behalt(?:e)?|lass(?:e)?) ${ONLY}${SO_MANY},? (?:(?:and|und|but|aber) )?(?:${SOLD} )?(?:(?:the|den|der|die) )?(?:rest|others?|remainder)(?: (?:weg|goes|can go|kann weg|raus|zu|verkaufen|schließen|sell))?${BACK}`,
    `${FRONT}(?:${SOLD} )?(?:all|everything|alle?s?) (?:but|except(?: for)?|bis auf|außer) ${SO_MANY}(?: (?:verkaufen|weg|schließen))?${BACK}`,
    `${FRONT}${SOLD} (?:(?:all|alle?) )?(?:of )?(?:(?:my|the|meine[nr]?|die|den) )?${X}(?:[- ](?:${REST}|trade|position|long|short))? ${LESS} (?<n>one|eine?n?|zwei|\\d[\\d.,]*\\d|\\d)(?: (?:${REST}|of (?:them|those)|davon))?(?: (?:verkaufen|weg|schließen))?${BACK}`,
    `${FRONT}(?:i |ich )?(?:only want to|just want to|only|will|möchte|want to)? ?(?:only |just |nur (?:noch )?)?(?:hold|keep|have|own|behalten|halten|haben) ${ONLY}${SO_MANY}${BACK}`,
    `${FRONT}(?:ich )?(?:nur(?: noch)?) ${SO_MANY} (?:behalten|halten|haben)${BACK}`,
  ].map((one) => patterned(one, 'iu'));
export function leftOver(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 120 || s.unread || s.coinsUnread) return sentence;
  const said = compileSpokenNumbers(sentence),
    g = LEFT_OVER.map((one) => one.exec(said)?.groups).find((x) => x);
  if (
    !g ||
    !/(?<!\p{L})(?:only|just|nur|all|alles?|everything|rest|others?|remainder|but|except|apart from|bis auf|außer|minus)(?!\p{L})/iu.test(
      said,
    )
  )
    return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    // Which of the two it is, where they have both, is in the words.
    asCoins = /(?<!\p{L})(?:coins?|münzen|tokens?|spot)(?!\p{L})/iu.test(said),
    asTrade = !asCoins && /(?<!\p{L})(?:trade|position|long|short)(?!\p{L})/iu.test(said),
    p = asCoins ? undefined : s.pos.find((one) => ids.has(base(one.market))),
    c = asTrade ? undefined : s.coins.find((one) => ids.has(base(one.market))),
    left = /^\d/.test(g['n']!) ? parse(g['n']!.replace(',', '.')) : ONE,
    has = p && !c ? p.size : c && !p ? c.amount : null;
  // Both of the same name: then it is asked which.
  if (has === null || left <= ZERO || left >= has) return sentence;
  return p ? `close ${text(has - left)} of my ${base(p.market)} trade` : `sell ${text(has - left)} of my ${base(c!.market)} coins`;
}

/** "Leave 500 in cash and buy Solana with the rest", "spend all but 500 on Bitcoin": what is free, without that much. */
const CASH = '(?:of )?(?:(?:my|the|mein(?:e[mnrs]?)?|das|dem) )?(?:free |freie[nms]? )?(?:cash|money|dollars|geld|bargeld|guthaben)',
  SUM = `(?:${N}|(?<c>\\d[\\d.,]*\\d))`,
  BUT = '(?:but|except(?: for)?|bis auf|außer)',
  SPARE: readonly RegExp[] = [
    `${FRONT}(?:leave|keep|lass(?:e)?|behalt(?:e)?) ${ONLY}${SUM}(?: (?:(?:in|as|als|an) )?(?:cash|free|bargeld|frei|übrig|aside|left))*,? (?:(?:and|und|then|dann) )*(?:buy|kauf(?:e)?|get|hol(?:e)?|put|steck(?:e)?|pack(?:e)?) (?:(?:me|mir) )?(?:${X} (?:with|for|für|mit) (?:the|dem|den) rest|(?:with|mit) (?:the|dem) rest ${X.replace('<x>', '<x2>')}|(?:the|den) rest (?:into|in|on) ${X.replace('<x>', '<x3>')})${BACK}`,
    `${FRONT}(?:spend|use|put|invest|buy|kauf(?:e)?|steck(?:e)?) (?:all|everything|alles)(?: ${CASH})? ${BUT} ${SUM} (?:on|in|into|for) ${X}${BACK}`,
    `${FRONT}(?:buy|get|kauf(?:e)?|hol(?:e)?) ${X} (?:with|for|mit|für) (?:all|everything|alles)(?: ${CASH})? ${BUT} ${SUM}${BACK}`,
  ].map((one) => patterned(one, 'iu'));
export function spare(s: Mine, sentence: string): string {
  if (sentence.length > 120) return sentence;
  const said = compileSpokenNumbers(sentence),
    g = SPARE.map((one) => one.exec(said)?.groups).find((x) => x),
    cash = s.money?.cash;
  if (!g || cash === undefined || cash === null) return sentence;
  const left = parse((g['a'] ?? g['b'] ?? g['c'])!.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.'));
  return left > ZERO && left < cash ? `buy ${(g['x'] ?? g['x2'] ?? g['x3'])!} for $${text(cash - left)}` : sentence;
}

/** "Sell my Solana coins 10% higher", "buy 200 of Bitcoin 1,000 dollars below the market": at that price. */
const FAR_OFF = patterned(
  `^(?<f>(?:(?:please|bitte|now|jetzt|then|dann) )*(?:sell|buy|long|short|get|close|verkauf(?:e)?|kauf(?:e)?|schließ(?:e)?)(?!\\p{L})[^;?!]*?),? (?:at |bei |limit |with a limit )?(?:(?<p>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent)|${N}) (?<d>higher|above|over|höher|über|drüber|darüber|teurer|lower|below|under|unter|tiefer|drunter|darunter|billiger|cheaper)(?: (?:than )?(?:now|here|(?:the |dem )?(?:current |aktuellen )?(?:market|price|markt|kurs|preis)|jetzt|als jetzt|than now))?${BACK}`,
  'iu',
);
export function farOff(look: Look, all: readonly Market[], sentence: string): string {
  if (
    sentence.length > 120 ||
    /(?<!\p{L})(?:entry|einstieg|stopp?|sl|tp|target|ziel|profit|gewinn|loss|verlust|if|when|wenn|falls|margin)(?!\p{L})/iu.test(sentence)
  )
    return sentence;
  const g = FAR_OFF.exec(compileSpokenNumbers(sentence))?.groups,
    { coins } = take(sentence, all),
    m = coins.length === 1 ? coins[0]!.ms.find((one) => look.mark(one.id)) : undefined,
    mark = m && look.mark(m.id);
  if (!g || !m || !mark || /\d ?(?:%|percent|prozent)/iu.test(g['f']!)) return sentence;
  const of = (x: string): bigint => parse(x.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.')),
    way = g['p'] ? mul(mark, of(g['p'])) / 100n : of((g['a'] ?? g['b'])!),
    at = /^(?:higher|above|over|höher|über|drüber|darüber|teurer)$/iu.test(g['d']!) ? mark + way : mark - way;
  return at > ZERO ? `${g['f']!} at ${text(toStep(m, at))}` : sentence;
}

/** "Stop one dollar above my entry", "entry minus 2 percent", "5 dollars under the price": which side of it was said, so that is where it goes. */
const MINE = '(?:(?:the|my|mein(?:e[nmrs]?)?|de[nmr]|die|das) )?',
  SORT = '(?: (?:trade|position|long|short))?';
const SUM_OR_SHARE = `(?:(?<p>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent)|\\$? ?(?<n>\\d[\\d.,]*\\d|\\d) ?(?:\\$|dollars?|bucks|usd|points?|punkte?)?)`,
  ENTRY =
    '(?:entry|entry price|entries|einstieg(?:s(?:preis|kurs)(?:es)?)?|einstand(?:s(?:preis|kurs)(?:es)?)?|buy(?:ing)? price|purchase price|kaufpreis|break ?-?even|where i got in|what i paid)',
  THE = '(?:(?:my|the|its|current|mein(?:e[mnrs]?)?|de[mnrs]|dem jetzigen|aktuellen|jetzigen|vom|of|von) )*',
  OVER = '(?:above|over|higher than|over top of|über|oberhalb|höher als)',
  UNDER = '(?:below|under|beneath|underneath|lower than|unter|unterhalb|tiefer als)',
  BESIDE = patterned(
    `(?<!\\p{L})(?<v>(?:falls?|drops?|goes|gets|rises?|climbs?|fällt|steigt|geht) )?(?:(?<w>at|to|bei|auf|zu) )?(?:just )?(?<![\\d.,$])${SUM_OR_SHARE} (?:(?<over>${OVER})|(?<under>${UNDER})) ${THE}(?:(?<e>${ENTRY})|(?<m>price|market(?: price)?|kurs(?:es)?|preis(?:es)?|marktpreis(?:es)?))(?!\\p{L})`,
    'giu',
  ),
  PLUS = patterned(
    `(?<!\\p{L})(?:(?<w>at|to|bei|auf|zu) )?${THE}(?<e>${ENTRY}) ?(?:(?<over>plus|\\+)|(?<under>minus|[-–](?= ?[\\d$]))) ?${SUM_OR_SHARE}(?![\\d.,]*\\d)(?!\\p{L})`,
    'giu',
  );
const STOPS = patterned('(?<!\\p{L})(?:stopp?s?|sl|stop ?loss)(?!\\p{L})', 'giu'),
  GOALS = patterned('(?<!\\p{L})(?:targets?|tp|ziel|kursziel|take ?profits?|gewinnziel)(?!\\p{L})', 'giu'),
  /** Something new is opened: "entry" is then where that goes in. */
  OPENING = patterned(
    '(?<!\\p{L})(?:buy|add|open|enter|kauf\\p{L}*|nachkauf\\p{L}*|nachleg\\p{L}*|more|mehr|another|if|when|wenn|falls)(?!\\p{L})|(?<!\\p{L})(?:long|short) (?:\\p{L}+ ){0,2}\\$?\\d|\\d(?: ?(?:x|\\$|dollars?|bucks))? (?:\\p{L}+ )?(?:long|short)(?!\\p{L})',
    'iu',
  );
/** A distance from the price or from where they got in is in the words. */
export const saysBeside = (sentence: string): boolean => {
  const said = compileSpokenNumbers(sentence);
  return said.search(BESIDE) >= 0 || said.search(PLUS) >= 0;
};
export function beside(s: Mine, look: Look, all: readonly Market[], sentence: string): string {
  if (sentence.length > 200 || s.unread || /\?\s*$/.test(sentence)) return sentence;
  const said = compileSpokenNumbers(sentence);
  if (said.search(BESIDE) < 0 && said.search(PLUS) < 0) return sentence;
  if (OPENING.test(said.replace(BESIDE, ' ').replace(PLUS, ' '))) return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    { coins } = take(said, all),
    names = new Set(coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    there = names.size ? s.pos.filter((p) => names.has(base(p.market))) : s.pos;
  if (there.length !== 1 || coins.length > 1) return sentence;
  const p = there[0]!,
    m = look.market(p.market),
    mark = look.mark(p.market);
  if (!m || !mark || p.size <= ZERO) return sentence;
  const of = (x: string): bigint => parse(x.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.')),
    put = (...found: unknown[]): string => {
      const g = found.at(-1) as Record<string, string | undefined>,
        whole = String(found[0]),
        from = g['e'] ? div(p.cost, p.size) : mark,
        way = g['p'] ? mul(from, of(g['p'])) / 100n : of(g['n']!),
        at = g['over'] ? from + way : from - way;
      if (at <= ZERO || way >= from / 2n) return whole;
      const near = toStep(m, at),
        step = parse(m.priceStep(text(at))),
        // A stop is never further away than was said.
        close = p.dir === 1 ? (near < at ? near + step : near) : near > at ? near - step : near,
        before = said.slice(0, Number(found.at(-3))).toLowerCase(),
        last = (words: RegExp): number => [...before.matchAll(words)].at(-1)?.index ?? -1,
        guard = last(STOPS) >= 0 ? last(STOPS) > last(GOALS) : said.search(STOPS) >= 0 && last(GOALS) < 0;
      return `${g['v'] ? `${g['v']}to` : (g['w'] ?? 'at')} ${text(guard ? close : near)}`;
    };
  return said.replace(BESIDE, put).replace(PLUS, put);
}

/** "Raise my Nvidia by 50 percent", "add 50 percent to my Nvidia": half as many again as there are. */
const GROWN = patterned(
  `^(?:please |bitte )?(?:(?:raise|increase|grow|bump(?: up)?|enlarge|erhöh(?:e)?|vergrößer(?:e)?) (?<x>${MINE}${NAMES}${SORT}) (?:by|um) (?<n>\\d+) ?(?:%|percent|prozent)|(?<x2>${MINE}${NAMES}${SORT}) um (?<n2>\\d+) ?(?:%|prozent) (?:erhöhen|vergrößern|aufstocken)|add (?<n3>\\d+) ?(?:%|percent) (?:more )?to (?<x3>${MINE}${NAMES}${SORT}))[\\s.!]*$`,
  'iu',
);
export function grown(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 90 || s.unread || s.coinsUnread) return sentence;
  const g = GROWN.exec(compileSpokenNumbers(sentence))?.groups,
    said = g && (g['x'] ?? g['x2'] ?? g['x3'])!;
  if (!g || !said) return sentence;
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    ids = new Set(take(said, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    p = s.pos.find((one) => ids.has(base(one.market)));
  if (!p || s.coins.some((c) => ids.has(base(c.market)) && c.amount > ZERO)) return sentence;
  if ((/short$/iu.test(said) && p.dir === 1) || (/long$/iu.test(said) && p.dir === -1)) return sentence;
  const more = (p.size * parse((g['n'] ?? g['n2'] ?? g['n3'])!)) / (100n * ONE);
  return more > ZERO ? `add ${text(more)} ${base(p.market)} to my ${base(p.market)} trade` : sentence;
}

/** "Sell the 4 Hype at 80 instead of 78", and an order waits at 78: that one moves, and no second one comes beside it. */
const RATHER = patterned(
  `^(?=.*(?<!\\p{L})(?:buy|sell|short|long|order|bid|offer|verkauf\\p{L}*|kauf\\p{L}*)(?!\\p{L}))(?<f>.{2,60}?)(?<!\\p{L})(?:at|bei|zu|um|for|für|to|auf) \\$?(?<p>\\d[\\d.,]*)(?<g> \\p{L}+(?: \\p{L}+)?)?,? (?:instead of|rather than|statt|anstatt|not|and not|und nicht|nicht) (?:(?:at|bei|zu|um|for|für) )?\\$?(?<q>\\d[\\d.,]*)[\\s.!]*$`,
  'iu',
);
const INSTEAD = patterned(
    `^(?:please |bitte )?(?:sell|buy|short|long|verkauf(?:e)?|kauf(?:e)?) (?:the |die |my |meine )?(?<n>\\d+(?:[.,]\\d+)?) (?<x>${NAMES})(?:[- ](?:coins?|shares?|aktien?))? (?:at|for|bei|zu|für) \\$?(?<p>\\d[\\d.,]*)(?: (?:dollars?|bucks))? (?:instead|stattdessen)[\\s.!]*$`,
    'iu',
  ),
  plainBase = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');
export function rather(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 110 || s.ordersUnread) return sentence;
  const g = RATHER.exec(compileSpokenNumbers(sentence))?.groups;
  if (!g) {
    // "Sell the 4 Hype at 80 instead": as many as wait in the one order there is for it.
    const i = INSTEAD.exec(compileSpokenNumbers(sentence))?.groups,
      names = i ? new Set(take(i['x']!, all).coins.flatMap((c) => c.ms.map((m) => plainBase(m.id)))) : new Set<string>(),
      there = s.orders.filter((o) => names.has(plainBase(o.market)) && o.price),
      same = there.length === 1 && there[0]!.size && i && parse(there[0]!.size) === parse(i['n']!.replace(',', '.'));
    return same ? `move the ${plainBase(there[0]!.market)} order to ${i['p']!}` : sentence;
  }
  const base = plainBase,
    of = (x: string): bigint =>
      parse(
        x
          .replace(/[.,]$/, '')
          .replace(/[.,](?=\d{3}(?!\d))/g, '')
          .replace(',', '.'),
      ),
    ids = new Set(take(g['f']!, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    // Two orders at that price: which one is asked.
    those = s.orders.filter((o) => o.price && parse(o.price) === of(g['q']!) && ids.has(base(o.market))),
    said = [...g['f']!.matchAll(/(?<![\d.,])\d[\d.,]*/g)].map((m) => of(m[0])),
    o = those[0];
  if (those.length !== 1 || !o || said.length > 1) return sentence;
  if (said[0] !== undefined && (!o.size || parse(o.size) !== said[0])) return sentence;
  return `move the ${base(o.market)} order to ${g['p']!}`;
}

/** "Leave a quarter, close the rest", "ein Viertel lassen, Rest zu": the other three quarters go. */
const PART: Readonly<Record<string, bigint>> = { quarter: 4n, viertel: 4n, third: 3n, drittel: 3n, half: 2n, hälfte: 2n, fifth: 5n, fünftel: 5n, tenth: 10n, zehntel: 10n }, // prettier-ignore
  SHARE_LEFT =
    '(?:(?:an? |ein |die |one )?(?<f>quarter|viertel|third|drittel|half|hälfte|fifth|fünftel|tenth|zehntel)|(?<n>\\d{1,2}) ?(?:%|percent|prozent))',
  GO = '(?:close|sell|dump|shut|exit|cash(?: in)?|take off|verkauf(?:e|en)?|schließ(?:e|en)?|zu|weg|raus|zumachen)',
  THE_REST = '(?:the |den |der |die )?(?:rest|others?|remainder|other half)',
  LEAVES: readonly RegExp[] = [
    `^(?:please |bitte )?(?:leave|keep|let|lass(?:e)?|behalt(?:e)?) ${SHARE_LEFT}(?: (?:of|von|vom)(?: it| that|${MINE.replace('(?:(?:', '(?: (?:').replace(') )?', '))?')} (?<x>${NAMES})(?<k>${SORT}))?)?(?: (?:in|on|open|running|stehen|drin|offen|laufen))?,? (?:(?:and|und|then|dann) )*(?:${GO} ${THE_REST}|${THE_REST} (?:${GO}|can go|kann weg))[\\s.!]*$`,
    `^${MINE}(?:(?<x>${NAMES})(?<k>${SORT}) )?${SHARE_LEFT} (?:(?:von|of) ${MINE}(?<y>${NAMES}) )?(?:lassen|behalten|stehen lassen|drin lassen|stays|bleibt),? (?:(?:and|und) )?(?:${THE_REST} ${GO}|${GO} ${THE_REST})[\\s.!]*$`,
    `^${SHARE_LEFT} (?:von|of|vom) ${MINE}(?<x>${NAMES})(?<k>${SORT}) (?:lassen|behalten|stehen lassen|stays|bleibt),? (?:(?:and|und) )?(?:${THE_REST} ${GO}|${GO} ${THE_REST})[\\s.!]*$`,
  ].map((one) => patterned(one, 'iu'));
export function partLeft(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 110 || s.unread || s.coinsUnread) return sentence;
  const g = LEAVES.map((one) => one.exec(sentence)?.groups).find((x) => x);
  if (!g) return sentence;
  const of = PART[(g['f'] ?? '').toLowerCase()],
    left = of ? null : BigInt(g['n'] ?? '0'),
    share = of === 3n ? '66.67' : String(of ? 100n - 100n / of : 100n - left!),
    name = g['x'] ?? g['y'],
    ids = name ? new Set(take(`my ${name}`, all).coins.flatMap((c) => c.ms.map((m) => plainBase(m.id)))) : null,
    p = ids ? s.pos.find((one) => ids.has(plainBase(one.market))) : s.pos.length === 1 ? s.pos[0] : undefined,
    c = ids ? s.coins.find((one) => ids.has(plainBase(one.market)) && one.amount > ZERO) : undefined;
  if (left === 0n || (!p && !c)) return sentence;
  if (p && c && !g['k']) return `close ${share}% of ${plainBase(p.market)}`;
  return p ? `close ${share}% of my ${plainBase(p.market)} trade` : `sell ${share}% of my ${plainBase(c!.market)} coins`;
}

/** "Sell five Hype coins at 80 and the rest at 90": the rest is what is left of all there are, worked out here and never the same number twice. */
const SO_MUCH = (n: string): string =>
    `(?:(?:an? |ein |die |one )?(?<f${n}>quarter|viertel|third|drittel|half|hälfte|fifth|fünftel)|(?<p${n}>\\d{1,2}) ?(?:%|percent|prozent)|(?<n${n}>\\d[\\d.,]*))`,
  WHERE = (n: string): string =>
    `(?:(?:at|for|bei|zu|für) \\$?(?<l${n}>\\d[\\d.,]*\\d|\\d)(?: ?(?:dollars?|bucks))?|(?<j${n}>now|jetzt|sofort|at market))`,
  REMAINS = patterned(
    `^(?:please |bitte )?${GO} ${SO_MUCH('1')} (?:(?:of|von|vom) )?${MINE}(?<x>${NAMES})(?<k>[- ](?:coins?|münzen|shares?|aktien?|trade|position|long|short))? ${WHERE('1')}(?:,? (?:(?:and|und) )?(?:(?:another|noch) )?${SO_MUCH('2')} ${WHERE('2')})?,? (?:(?:and|und|then|dann) )*${THE_REST} ${WHERE('3')}[\\s.!]*$`,
    'iu',
  );
export function theRest(s: Mine, all: readonly Market[], sentence: string): string {
  if (sentence.length > 130 || s.unread || s.coinsUnread) return sentence;
  const g = REMAINS.exec(compileSpokenNumbers(sentence))?.groups;
  if (!g) return sentence;
  const ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => plainBase(m.id)))),
    asCoins = /coin|münze/iu.test(g['k'] ?? ''),
    asTrade = /trade|position|long|short/iu.test(g['k'] ?? ''),
    p = asCoins ? undefined : s.pos.find((one) => ids.has(plainBase(one.market))),
    c = asTrade ? undefined : s.coins.find((one) => ids.has(plainBase(one.market)) && one.amount > ZERO),
    has = p && !c ? p.size : c && !p ? c.amount : null;
  // Both of the same name: then it is asked which.
  if (has === null) return sentence;
  const part = (n: string): bigint | null => {
    const f = PART[(g[`f${n}`] ?? '').toLowerCase()],
      share = g[`p${n}`],
      many = g[`n${n}`];
    // Rounded down, so that the parts never come to more than there is.
    return f ? has / f : share ? (has * BigInt(share)) / 100n : many ? parse(many.replace(/[.,]$/, '').replace(',', '.')) : null;
  };
  const one = part('1'),
    two = part('2'),
    left = has - (one ?? ZERO) - (two ?? ZERO);
  // Half now and the rest later is read as it stands.
  if (!one || left <= ZERO || (!two && !g['n1'])) return sentence;
  const name = `my ${plainBase((p ?? c)!.market)} ${p ? 'trade' : 'coins'}`,
    say = (much: bigint, n: string): string => `close ${text(much)} of ${name}${g[`l${n}`] ? ` at ${g[`l${n}`]!}` : ' now'}`;
  return [say(one, '1'), ...(two ? [say(two, '2')] : []), say(left, '3')].join(' and ');
}

/** "Get out of Nvidia at 155 or if it drops to 135": the one is the target and the other the stop, and which is which the side of the trade says. */
const EITHER_END = patterned(
  `^(?:please |bitte )?(?:(?:get (?:me )?out of|exit|close|sell|schließ(?:e)?|raus aus) ${MINE}(?<x>${NAMES})(?<k>${SORT})|${MINE}(?<y>${NAMES})(?<k2>${SORT})[:,]? (?:raus|zu|out|exit|close)) (?:at|bei|wenn|if it (?:hits|reaches)) \\$?(?<a>\\d[\\d.,]*),? (?:or|oder|and|und) (?:(?:at|bei|if it (?:falls|drops|goes|rises|climbs|gets)(?: back)?(?: up| down)? to|when it (?:falls|drops|goes|rises|climbs|gets)(?: back)?(?: up| down)? to) )?\\$?(?<b>\\d[\\d.,]*)[\\s.!]*$`,
  'iu',
);
export function eitherEnd(s: Mine, look: Look, all: readonly Market[], sentence: string): string {
  const g = sentence.length > 110 || s.unread || s.coinsUnread ? undefined : EITHER_END.exec(compileSpokenNumbers(sentence))?.groups;
  if (!g) return sentence;
  const ids = new Set(take(`my ${(g['x'] ?? g['y'])!}`, all).coins.flatMap((c) => c.ms.map((m) => plainBase(m.id)))),
    p = s.pos.find((one) => ids.has(plainBase(one.market))),
    mark = p && look.mark(p.market),
    of = (x: string): bigint =>
      parse(
        x
          .replace(/[.,]$/, '')
          .replace(/[.,](?=\d{3}(?!\d))/g, '')
          .replace(',', '.'),
      );
  if (!p || !mark || (!(g['k'] ?? g['k2']) && s.coins.some((c) => ids.has(plainBase(c.market)) && c.amount > ZERO))) return sentence;
  const [a, b] = [of(g['a']!), of(g['b']!)],
    [low, high] = a < b ? [a, b] : [b, a];
  // One on each side of the price there is, and neither of them half a world away.
  if (!(low < mark && mark < high) || low * 2n < mark || high > mark * 2n) return sentence;
  return `my ${plainBase(p.market)} trade stop ${text(p.dir === 1 ? low : high)} target ${text(p.dir === 1 ? high : low)}`;
}

/** "A 10 percent stop on my 10x Bitcoin long": the leverage says which one, and is nothing to set. */
const RUNS_AT = patterned(
  `(?<=(?<!\\p{L})(?:my|the|mein(?:e[nmrs]?)?|de[nmr]) )(?<n>\\d+)(?: ?x|[- ]?fach(?:e[nmrs]?)?) (?=(?<x>${NAMES}) (?:long|short|trade|position)(?!\\p{L}))`,
  'iu',
);
export function runsAt(s: Mine, all: readonly Market[], sentence: string): string {
  const g = RUNS_AT.exec(sentence)?.groups;
  if (!g || s.unread) return sentence;
  const ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => plainBase(m.id)))),
    p = s.pos.find((one) => ids.has(plainBase(one.market)));
  return p && p.lev === BigInt(g['n']!) * ONE ? sentence.replace(RUNS_AT, '') : sentence;
}

export function sized(s: Mine, look: Look, all: readonly Market[], sentence: string): string {
  if (sentence.length > 140 || s.unread) return sentence;
  const said = compileSpokenNumbers(sentence),
    g = TO.map((one) => one.exec(said)?.groups).find((x) => x);
  if (!g) return soBig(s, look, all, sentence);
  const base = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    ids = new Set(take(`my ${g['x']!}`, all).coins.flatMap((c) => c.ms.map((m) => base(m.id)))),
    p = s.pos.find((one) => ids.has(base(one.market))),
    mark = p && look.mark(p.market),
    is = (g['k'] ?? '').trim().replace('-', '').toLowerCase();
  // The coins of the same name may be meant, or a trade that goes the other way.
  if (!p || !mark || (!is && (s.coinsUnread || s.coins.some((c) => ids.has(base(c.market)))))) return sentence;
  if ((is === 'long' && p.dir !== 1) || (is === 'short' && p.dir !== -1)) return sentence;
  const wanted = parse((g['a'] ?? g['b'] ?? g['a2'] ?? g['b2'] ?? g['c'])!.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.')),
    // To the cent, to the nearest: the price moves on by more than that before anybody has pressed.
    worth = round(mul(p.size, mark), 2),
    name = `my ${base(p.market)} trade`;
  if (wanted === worth || wanted <= ZERO) return sentence;
  return wanted < worth ? `close ${text(worth - wanted)} dollars of ${name}` : `add ${text(wanted - worth)} dollars to ${name}`;
}
