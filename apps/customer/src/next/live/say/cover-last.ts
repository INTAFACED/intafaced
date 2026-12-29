/**
 * The last look at an order before it may stand, whoever read it. It knows nothing of the sentence as a whole, only a few things that make an order wrong
 * however it came about: the same thing twice, money that goes the other way, "the rest" of what was closed before, and a word for one trade where two fit.
 */
import { patterned } from './patterns';
import type { Market, Said } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import { wordsIn } from './cover';
import { held } from './cover-held';
import { goesAlong, within } from './cover-limits';
import { said as basesIn } from './cover-pick';
import { div, mul, ONE, parse, text, ZERO, type Amount, type Look, type Mine } from './seen';
import { take } from './talk-words';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  CENT = ONE / 100n;
const cents = (a: Amount): string => text(a - (a % CENT));
const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');
const OUT = w(
    'freigeb\\p{L}*|freimach\\p{L}*|frei|zurück|zurückhol\\p{L}*|back|return|release|withdraw|take|pull|claw|free up|raus\\p{L}*|heraus\\p{L}*|abzieh\\p{L}*|entnehm\\p{L}*|entnahme|schlanker|slimmer|weniger|less|lower|reduce|reduzier\\p{L}*|verringer\\p{L}*|senk\\p{L}*|remove|out of|aus|minus|hol|nimm|kleiner|smaller',
  ),
  LESS = /(?:margin|einsatz|sicherheit|collateral)\p{L}* ?:? ?[-–−] ?\$?\d/iu,
  IN = w(
    'add|onto|into|drauf\\p{L}*|nachleg\\p{L}*|nachschie(?:ß|ss)\\p{L}*|schie(?:ß|ss)|nach|erhöh\\p{L}*|increase|raise|more|mehr|zusätzlich\\p{L}*|extra|another|top|toss|throw|stick|chuck|put|pack\\p{L}*|leg\\p{L}*|hinterleg\\p{L}*|einzahl\\p{L}*|behind|under|unter|hinter|dazu\\p{L}*|rein|onto|over to|rüber|schieb\\p{L}*|give|gib|slam|shove|bolster|buffer|cushion|stütz\\p{L}*|needs?|braucht',
  ),
  ONE_OF_THEM = w(
    '(?:mein(?:en|em)?|my|the|den|dem|der|that|diesen) (?:\\p{L}+ )?(?:rot|grün|losing|winning|red|green|verlust|gewinn|bleeding|schlecht)\\p{L}* ?(?:short|long|trade|position|bet|one)',
  );

/** Somebody who leaves the chat, or wants none of it now: "ok cool, bin weg", "no trades today". */
const LEAVES =
    /^(?:(?:ok(?:ay)?|cool|alles klar|so|na|gut|chalo|well|right|alright|jo|thanks|thx|danke|super|nice|perfekt|perfect|passt)[,.!\s]+)*(?:(?:ich )?bin (?:dann |mal |kurz |jetzt |erstmal )*(?:weg|off|afk)|bye(?:[ -]?bye)?|tschüss?i?|tschau|ciao|see (?:you|ya)|bis (?:dann|später|morgen|bald)|good ?night|gute nacht|servus)(?: (?:erstmal|leute|folks|all|then|dann|now))?[\s.!]*$/iu,
  NONE_NOW =
    /(?<!\p{L})(?:keine?n?|no|kein bock auf|zero) (?:trades?|trading|orders?) (?:für mich |for me )?(?:jetzt|now|today|heute|right now|atm|gerade|grad|tonight|this week|diese woche|for a while|erstmal)(?!\p{L})/iu;
/** "Putting my phone away", "die App bleibt jetzt zu", "Feierabend für heute": it is the day that ends, and no trade. */
const DAY_IS_OVER =
    /(?<!\p{L})(?:putting (?:my |the )?(?:phone|app|laptop) (?:away|down)|(?:die |the |my |diese )?(?:app|handy|phone|laptop|rechner) (?:bleibt|stays|kommt|geht|ist|is|goes) (?:\p{L}+ ){0,3}(?:zu|weg|aus|closed|off|away|shut)|(?:leg|pack|mach)\p{L}* (?:das |mein |den |meinen |die )?(?:handy|app|rechner|laptop) (?:\p{L}+ )?(?:weg|zu|aus)|(?:schönes|schönen) (?:wochenende|feierabend|abend|tag)(?: (?:allen|zusammen|euch|noch))?|have a (?:nice|good|great|lovely) (?:weekend|day|evening|one)|feierabend für heute|(?:lunch|coffee) break is over|(?:mittagspause|pause) ist (?:vorbei|um|rum))(?!\p{L})/iu,
  /** Something of theirs, or an order in so many words. */
  THEIRS =
    /\d|(?<!\p{L})(?:trades?(?! mehr)|positions?|position\p{L}*|longs?|shorts?|coins?|münzen|sell|buy|close|cancel|stop|kauf\p{L}*|verkauf\p{L}*|schließ\p{L}*|streich\p{L}*|setz\p{L}*|orders?|btc|bitcoin|eth|ether|sol|gold|everything|alles)(?!\p{L})/iu;
export const leaves = (sentence: string): boolean =>
  (DAY_IS_OVER.test(sentence) && !THEIRS.test(sentence)) || LEAVES.test(sentence.trim()) || NONE_NOW.test(sentence);
/** Words before "shares" that are no company. */
const COMMON =
  /^(?:the|my|some|more|few|any|all|those|these|of|new|real|meine\p{L}*|die|der|den|paar|mehr|echte\p{L}*|weitere\p{L}*|alle|von|\p{L}*(?:one|two|three|four|five|six|seven|eight|nine|ten|teen|ty|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zig))$/iu;
/** What says which of the two is meant: the coins somebody owns, or the trade. */
const WHICH_OF_BOTH = w(
    '\\p{L}*trades?|\\p{L}*positions?|\\p{L}*position\\p{L}*|posi|long|short|shorts|longs|one(?! of)|(?<!know the |, the )ones|thing|handel|profits?|gewinne?|leverage|bet|wager|punt|wette|leveraged?|hebel\\p{L}*|gehebelt\\p{L}*|futures?|perps?|deal|play|coins?|münzen?|spot|tokens?|bags?|stash|holdings?|bestand|wallet|physical|actual|echte\\p{L}*|real|own|outright|owned|hodl|stack|orders?|auftr\\p{L}*',
  ),
  SHORT_FORM =
    /^[\p{L}\d]+ (?:out|close|raus|zu)$|^(?:close|exit|flat|schließe?|schliesse?) (?:\d+% (?:of )?|half (?:of )?)?[\p{L}\d]+[.!]?$/iu;
/** "Get me out of Solana", by somebody who has the coins and a trade in them. Only the short form of a line, "close sol", means the trade. */
export function whichOfBoth(s: Mine, all: readonly Market[], sentence: string, line: string): Want | null {
  const m = /^close ((?:exactly )?[\d.]+%? |\$[\d.]+ )?(\S+)-(?:PERP|USDC)$/.exec(line);
  if (
    !m ||
    !s.coins.some((c) => c.market === `${m[2]!}-USDC`) ||
    !s.pos.some((p) => p.market === `${m[2]!}-PERP`) ||
    (SHORT_FORM.test(sentence.trim()) && w(m[2]!).test(sentence)) ||
    WHICH_OF_BOTH.test(sentence)
  )
    return null;
  // Without a name it is the trade they talk about, unless it is to be sold or only gone.
  const words = wordsIn(sentence, all);
  if (
    !Array.isArray(words) ||
    (!words.some((k) => k.sort === 'market') &&
      (!w('sell|verkauf\\p{L}*|dump|weg|get rid|rid of|loswerden|cash').test(sentence) ||
        words.some((k) => ['win', 'lose', 'oldest', 'newest', 'biggest', 'smallest', 'best', 'worst', 'toplever', 'lowlever', 'only', 'all'].includes(k.sort)))) // prettier-ignore
  )
    return null;
  // "My twelve Solana", by somebody with twelve of the coins and twenty in the trade.
  const held = s.coins.find((c) => c.market === `${m[2]!}-USDC`)!.amount,
    size = s.pos.find((p) => p.market === `${m[2]!}-PERP`)!.size;
  if (line.endsWith('-USDC') && held !== size && words.some((k) => k.fig?.is === 'N' && k.fig.v === held)) return null;
  return {
    is: 'ask',
    words: `Your ${m[2]!} coins or the ${m[2]!} trade?`,
    next: ['USDC', 'PERP'].map((q) => `close ${m[1] ?? ''}${m[2]!}-${q}`),
  };
}

export function settled(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  heard: Heard,
  strict: (line: string) => Said,
): Heard {
  const ask = (words: string, next: readonly string[] = []): Heard => ({ wants: [{ is: 'ask', words, next }], sure: 2 }),
    order = (line: string): Want => ({ is: 'order', line, said: strict(line) });
  const named = wordsIn(sentence, all);
  // The same thing said twice is wanted once.
  let wants: readonly Want[] = heard.wants.filter(
      (k, i, of) => k.is === 'ask' || of.findIndex((y) => y.is !== 'ask' && y.line === k.line) === i,
    ),
    changed = wants.length !== heard.wants.length;
  // "Remove all stops": where there is none, nothing is left to do.
  if (w('all|alle|every|each|jede\\p{L}*|sämtliche\\p{L}*|both|beide\\p{L}*').test(sentence)) {
    const has = wants.filter((k) => !(k.is === 'ask' && /^There is no (?:stop|target) on /.test(k.words)));
    if (has.length && has.length < wants.length && has.every((k) => k.is !== 'ask')) {
      wants = has;
      changed = true;
    }
  }
  // "I don't know that word. Is this what you mean: a stop at 48,500?" is no answer to somebody who wants one that moves.
  if (goesAlong(sentence) && wants.some((k) => k.is === 'ask' && / stop [\d.]+/.test(k.words)))
    return ask('A stop that follows the price isn’t possible here.');
  // Nothing of a market nobody spoke of stands beside a question: "short Coinbase …" sets no leverage on Bitcoin.
  const spoken = take(sentence, all).coins.map((c) => c.ms.map((m) => baseOf(m.id))),
    unsaid = (l: string): boolean => {
      const of = l.split(/[ ,]+/).filter((x) => /-(?:PERP|USDC)$/.test(x)).map(baseOf); // prettier-ignore
      return spoken.length > 0 && of.length > 0 && !of.some((b) => spoken.some((c) => c.includes(b)));
    };
  if (wants.some((k) => k.is === 'ask') && wants.some((k) => k.is === 'order' && unsaid(k.line))) {
    wants = wants.filter((k) => k.is !== 'order' || !unsaid(k.line));
    changed = true;
  }
  // A second look at what was put right finds nothing more.
  const put = held(s, look, all, sentence, wants, strict);
  if (put) {
    if (!put.wants.length || put.wants.some((k) => k.is === 'ask')) return put;
    wants = put.wants;
    changed = true;
  }
  if (!wants.length || wants.some((k) => k.is === 'ask')) return changed ? { ...heard, wants } : heard;
  const lines = (): string[] => wants.flatMap((k) => (k.is === 'ask' ? [] : [k.line]));
  const other = within(s, look, all, sentence, wants, strict);
  if (other) return other;
  // "Move my open Bitcoin order": it is not to go, it is to stand elsewhere.
  if (
    lines().every((l) => l.startsWith('cancel ')) &&
    w('move|shift|adjust|change|verschieb\\p{L}*|versetz\\p{L}*|änder\\p{L}*|anpass\\p{L}*').test(sentence) &&
    !w(
      'cancel\\p{L}*|scrap|kill|delete|remove|drop|bin|pull|clear|storn\\p{L}*|streich\\p{L}*|lösch\\p{L}*|weg|raus|mind|plans?|meinung',
    ).test(sentence)
  )
    return ask('To which price?');
  // "Set a buy limit for $200 of ETH": at which price, only they can say.
  if (
    /(?<!\p{L})(?:\p{L}*limit(?:s|preis|order|auftrag)?|\p{L}+gebote?|limitiert\p{L}*|(?:resting|waiting|standing) (?:bid|buy|sell|offer|order))(?!\p{L})/iu.test(
      sentence,
    ) &&
    lines().some((l) => /^(?:buy|long|short|close) /.test(l)) &&
    !lines().some((l) => / at [\d.]+|^if |^cancel |^move |^size /.test(l))
  )
    return ask('At which price?');
  // "Short Brent, taking profit at 78 and stopping at 93": 93 is the stop, and never where it goes in.
  const stopped = /(?<!\p{L})stopp?(?:ed|ing|s)?(?:[- ]?loss)?(?: (?:it|me|out))* (?:at|bei|auf|@) \$?(\d[\d.,]*\d|\d)/iu
    .exec(sentence)?.[1]
    ?.replace(/,(?=\d{3})/g, '');
  if (stopped && lines().some((l) => l.endsWith(` at ${stopped}`)) && !lines().some((l) => l.includes(` stop ${stopped}`)))
    return ask(`${stopped}: is that the stop, or the price to go in at?`);

  // "Cover all": what was sold short is bought back, and nothing else.
  if (
    /^\W*(?:please |bitte )?(?:cover|deck\p{L}* .*ein|eindecken)(?: (?:all|them all|everything|alle\p{L}*|my shorts))?\W*$/iu.test(
      sentence,
    ) &&
    lines().join() === 'close everything'
  ) {
    wants = [order('close all shorts')];
    changed = true;
  }
  // "Pull 150 margin out of SOL and throw 100 onto the Tesla short": margin again, or more of that trade?
  if (
    lines().some((l) => / margin (?:to|from) /.test(l)) &&
    lines().some((l) => /^(?:long|short|buy) /.test(l)) &&
    !w('buy|kauf\\p{L}*|open|öffne\\p{L}*|new|neue\\p{L}*|go (?:long|short)|spot|coins?|münzen').test(sentence)
  )
    return ask('Is the second amount margin as well, or more of that trade?');
  // All of it closed, and something set on what is no longer there: one of the two was misheard.
  const shut = lines().flatMap((l) => /^close (\S+)$/.exec(l)?.[1] ?? []),
    after = shut.find((id) =>
      lines().some(
        (l) => l !== `close ${id}` && l.split(/[ ,]+/).includes(id) && !/^(?:long|short|buy|cancel|close|if|when|tell) /.test(l),
      ),
    );
  if (after && !/everything|all/.test(after)) return ask(`Close ${baseOf(after)}, or keep it and change it?`, lines().slice(0, 3));
  // "Lunch break is over, putting my phone away": nothing of theirs was spoken of, so nothing is closed.
  if (
    lines().length > 0 &&
    lines().every((l) => /^close (?:everything|\S+)$/.test(l)) &&
    !(Array.isArray(named) && named.some((k) => k.sort === 'market')) &&
    !w(
      'trades?|positions?|position\\p{L}*|posi|longs?|shorts?|coins?|münzen|bets?|wetten?|deals?|everything|all|alles|alle[nrsm]?|both|beide\\p{L}*|it|them|that|this|these|those|one|ones|ihn|sie|davon|damit|das|dings?|dinger|winners?|losers?|gewinner|verlierer|profits?|gewinne?|half|hälfte|account|konto|portfolio|depot|out|exit|raus|flat|liquidate|sell|verkauf\\p{L}*|schlie(?:ß|ss)\\p{L}*|closed?|closing|dump|bin|flatten|kill|bail|weg|zu|dicht|cut|trim|halve|halbier\\p{L}*|cash|end|beend\\p{L}*|stop|unwind|ditch|scrap|drop|finish|abbauen|auflös\\p{L}*|glattstell\\p{L}*|exit\\p{L}*|shut',
    ).test(sentence)
  )
    return { wants: [], sure: 0 };
  // "Nvidia long: two shares off": less of it, and never more.
  if (
    lines().some((l) => {
      const m = /^(long|short) (?:exactly [\d.]+ )?(\S+)/.exec(l);
      return m && s.pos.some((p) => p.market === m[2] && (p.dir === 1) === (m[1] === 'long'));
    }) &&
    w(
      '(?:shares?|coins?|aktien?|dollars?|barrels?|ounces?|unzen?|stück|half|hälfte|\\d) (?:off|out|raus|weg)|reduc\\p{L}*|reduzier\\p{L}*|trim|verkleiner\\p{L}*|abbauen',
    ).test(sentence) &&
    !w(
      'add|more|another|buy|kauf\\p{L}*|open|öffne\\p{L}*|new|neue\\p{L}*|increase|grow|erhöh\\p{L}*|aufstock\\p{L}*|nachleg\\p{L}*|dazu|onto|re-?open|proceeds|erlös',
    ).test(sentence)
  )
    return ask('Close part of it, or add to it?');
  // "Siemens shares for 50 dollars": a company nobody trades here is no order for something else.
  const strange = /(?<!\p{L})(\p{L}{3,})(?:[- ](?:aktien?|anteile?|shares?|stocks?))(?!\p{L})/iu.exec(sentence)?.[1];
  if (
    strange &&
    lines().some((l) => /^(?:buy|long|short) /.test(l)) &&
    !COMMON.test(strange) &&
    !(Array.isArray(named) && named.some((k) => k.sort === 'market'))
  )
    return ask('Which market?');
  // Turned round only where that was said.
  if (
    lines().some((l) => l.startsWith('flip ')) &&
    !/flip|revers|turn|dreh|kehr|switch|other (?:way|side)|round|opposite|ander(?:e|sr)|invert|swap|chang|wechs|statt|instead|make|mach|one[- ]?eighty|180|long|short|wend|gegenteil/iu.test(sentence) // prettier-ignore
  )
    return ask('Close it, or turn it round?');
  // "ETH short stop: gone": the stop, or the trade?
  const all1 = lines().length === 1 ? /^close (\S+)$/.exec(lines()[0]!)?.[1] : undefined;
  if (
    all1 &&
    w('(?:stopp?|stop[- ]?loss|target|ziel|limit)(?::| is| ist)? (?:gone|off|weg|raus)').test(sentence) &&
    !w('close|schließ\\p{L}*|sell|verkauf\\p{L}*|exit').test(sentence)
  )
    return ask(`Take the stop or the target off, or close ${baseOf(all1)}?`);
  // "0.002 of my spot BTC": the coins, whoever read it. Not the trade.
  const perp = lines().flatMap((l) => /^close .*?([A-Z0-9]+)-PERP$/.exec(l)?.[1] ?? []).find((b) => s.coins.some((c) => c.market === `${b}-USDC`)); // prettier-ignore
  if (
    perp &&
    !lines().some((l) => l.includes(`${perp}-USDC`)) &&
    w('(?:my|the|mein\\p{L}*) (?:[\\p{L}\\d.,]+ ){0,2}(?:spot|coins|münzen)|spot').test(sentence) &&
    !w('trades?|positions?|position\\p{L}*|longs?|shorts?|leveraged?|hebel|perps?|bet|wette').test(sentence)
  )
    return ask(`Your ${perp} coins or the ${perp} trade?`, [`close ${perp}-USDC`, `close ${perp}-PERP`]);
  // "Back the short with 65 dollars": behind it, or more of it.
  if (
    lines().some((l) => /^(?:long|short|add) /.test(l)) &&
    w('stärk(?:e|en)? (?:den|die|das|mein\\p{L}*)|strengthen|unterstütz\\p{L}*|shore up|prop up|beef up|fortify').test(sentence) &&
    !w('margin|sicherheit|collateral|bigger|größer|size').test(sentence)
  )
    return ask('More margin behind it, or more of that trade?');
  // "The long trade: make it 0.002 coins off": so many of it, and nothing says that the coins they own are meant.
  const own = lines().length === 1 ? /^close (?:exactly )?[\d.]+ (\S+)-USDC$/.exec(lines()[0]!)?.[1] : undefined;
  if (
    own &&
    s.pos.some((p) => p.market === `${own}-PERP`) &&
    /(?<!\p{L})(?:my|the|mein\p{L}*|den|dem|der) (?:\p{L}+[- ]){0,2}(?:long|short|trade|position)(?!\p{L})/iu.test(sentence) &&
    !/(?<!\p{L})(?:not|nicht|without|ohne|spot|real|echte\p{L}*)(?!\p{L})/iu.test(sentence) &&
    !/(?<!\p{L})(?:my|mein\p{L}*|the|die|der|own\p{L}*) (?:[\p{L}\d.,]+[- ]){0,2}(?:coins?|münzen)(?!\p{L})/iu.test(sentence)
  )
    return ask(
      `Your ${own} coins or the ${own} trade?`,
      ['USDC', 'PERP'].map((q) => lines()[0]!.replace(/USDC$/, q)),
    );
  // An order that waits for something nobody has an order in: which one is meant is asked.
  const none = lines().flatMap((l) => /^cancel (\S+)$/.exec(l)?.[1] ?? []).filter((id) => /-/.test(id) && !s.ordersUnread && !s.orders.some((o) => baseOf(o.market) === baseOf(id))); // prettier-ignore
  if (none.length && s.orders.length)
    return ask(
      'Which order?',
      s.orders.slice(0, 4).map((o) => `cancel ${o.market}`),
    );
  // An order to sell never buys, whoever read it, and an order to buy never sells.
  const sells = w('(?:sell(?:ing)?|sale)[- ](?:limit[- ])?orders?|sell[- ]limit|verkaufs?[- ]?(?:order|auftrag|limit)\\p{L}*').test(
      sentence,
    ),
    buys = w('(?:buy(?:ing)?|purchase)[- ](?:limit[- ])?orders?|buy[- ]limit|kauf[- ]?(?:order|auftrag|limit)\\p{L}*').test(sentence);
  if (
    sells !== buys &&
    lines().some((l) => (sells ? ['buy', 'long'] : ['short']).includes(l.split(' ')[0]!)) &&
    !w(sells ? 'buy|kauf\\p{L}*|long' : 'sell|short|verkauf\\p{L}*').test(sentence)
  )
    return ask('Buy or sell?');
  // "Sell the coins, then add it all to the long": the second half of it isn't lost without a word.
  if (
    lines().length === 1 &&
    lines()[0]!.startsWith('close ') &&
    w('(?:then|dann|danach|afterwards|anschließend)').test(sentence) &&
    patterned(
      '(?<!\\p{L})(?:then|dann|danach|afterwards|anschließend)(?!\\p{L})[^.;!?]*(?<!\\p{L})(?:add|buy|kauf\\p{L}*|open|put|invest\\p{L}*|steck\\p{L}*|hol\\p{L}*|go (?:long|short)|nachleg\\p{L}*|aufstock\\p{L}*)(?!\\p{L})',
      'iu',
    ).test(sentence)
  )
    return ask('That is the first part of it. What should be bought after it, and for how much?', [lines()[0]!]);
  // "Get me out of everything", by somebody with trades and coins: which of the two is all of it isn't said.
  if (
    s.coins.length > 0 &&
    s.pos.length > 0 &&
    (lines().join() === 'close everything' || (s.pos.length === 1 && lines().join() === `close ${s.pos[0]!.market}`)) &&
    w(
      '(?:out of|raus aus|sell|liquidate|cash out|get rid of|verkauf\\p{L}*) (?:of )?(?:absolutely |literally |really )?(?:everything|alle[ms]|it all|the lot)|alles (?:\\p{L}+ ){0,3}?verkauf\\p{L}*|(?:everything|alles),? (?:that )?(?:i|was ich) (?:have|own|hold|hab|habe|besitze)',
    ).test(sentence) &&
    !w('trades?|positions?|positionen|position|coins?|münzen|spot|long|short|longs|shorts').test(sentence)
  )
    return ask('Only what is open as a trade, or your coins too?', [lines()[0]!]);
  // "Take half off now and close the rest at 1,460": the rest of all of it, and not all of it once more.
  if (w('rest|remaining|remainder|other half|andere hälfte|restlich\\p{L}*|übrig\\p{L}*').test(sentence)) {
    const part = lines().flatMap((l) => {
      const m = /^close ([\d.]+)% (\S+)$/.exec(l);
      return m ? [{ share: parse(m[1]!), id: m[2]! }] : [];
    });
    // "Sell 400 of my 900 now and the rest at 0.95": five hundred of them, and not all of them once more.
    const some = lines().flatMap((l) => {
      const m = /^close exactly ([\d.]+) (\S+)$/.exec(l),
        there = m && (s.coins.find((c) => c.market === m[2])?.amount ?? s.pos.find((p) => p.market === m[2])?.size);
      return m && there && there > parse(m[1]!) ? [{ left: there - parse(m[1]!), id: m[2]! }] : [];
    });
    if (!part.length && some.length === 1)
      wants = wants.map((k) => {
        const at = k.is === 'order' ? /^close (\S+)( at [\d.]+)$/.exec(k.line) : null;
        if (!at || at[1] !== some[0]!.id) return k;
        changed = true;
        return order(`close exactly ${text(some[0]!.left)} ${at[1]}${at[2]!}`);
      });
    if (part.length === 1)
      wants = wants.map((k) => {
        const at = k.is === 'order' ? /^close (\S+)( at [\d.]+)$/.exec(k.line) : null;
        if (!at || at[1] !== part[0]!.id) return k;
        changed = true;
        return order(`close ${text(100n * ONE - part[0]!.share)}% ${at[1]}${at[2]!}`);
      });
  }
  // "100 dollars of LINK now and 100 at 7": the second is money as well, or so many. Never the one of the two that nobody named.
  const spent = lines().flatMap((l) => {
      const m = /^(?:buy|long|short) (\S+) \$([\d.]+)(?: |$)/.exec(l);
      return m ? [`${m[2]!} ${m[1]!}`] : [];
    }),
    same = lines().flatMap((l) => {
      const m = /^(?:buy|long|short) exactly ([\d.]+ \S+)(?: |$)/.exec(l);
      return m && spent.includes(m[1]!) ? [m[1]!.split(' ')] : [];
    })[0];
  if (same) return ask(`${same[0]!} ${baseOf(same[1]!)}, or $${same[0]!} of it?`);
  // "Fifty coins instead of thirty", where an order for thirty waits: that one, and no second beside it.
  if (w('instead|statt|anstatt|rather').test(sentence)) {
    const figs = wordsIn(sentence, all),
      said = Array.isArray(figs) ? figs.flatMap((k) => (k.fig ? [k.fig.v] : [])) : [],
      again = s.orders.some(
        (o) =>
          o.size &&
          said.includes(parse(o.size)) &&
          lines().some((l) => /^(?:buy|long|short) /.test(l) && l.includes(`${baseOf(o.market)}-`)),
      );
    if (again) return ask('Change the order that waits, or place a new one?');
  }
  // "Change the LINK order to 25 at 6.75" is about the one that waits: a second one beside it would buy twice.
  if (
    w('change|update|amend|edit|adjust|änder\\p{L}*|instead|statt|lieber|rather').test(sentence) &&
    w('orders?|\\p{L}*order|bids?|limits?|auftr\\p{L}*').test(sentence) &&
    !w('buy|kauf\\p{L}*|new|neue\\p{L}*|another|add|extra|second|weitere\\p{L}*').test(sentence)
  ) {
    const opened = lines().flatMap(
      (l) =>
        /^(?:buy|long|short) (?:exactly [\d.]+ )?(\S+) .* at [\d.]+/.exec(l)?.[1] ??
        /^(?:buy|long|short) exactly [\d.]+ (\S+) at /.exec(l)?.[1] ??
        [],
    );
    if (opened.some((id) => s.orders.some((o) => baseOf(o.market) === baseOf(id))))
      return ask('Change the order that waits, or place a new one?');
  }
  // Money behind a trade: which way it goes.
  for (const k of wants) {
    const m = k.is === 'order' ? /^(add|remove) \$([\d.]+) margin (?:to|from) (\S+)$/.exec(k.line) : null;
    if (!m) continue;
    const id = m[3]!,
      v = parse(m[2]!),
      // Only the part of the sentence that is about the margin: "… and put a stop in" puts nothing behind the trade.
      parts = sentence.split(/[;!?]|[.,](?!\d)|(?<!\p{L})(?:and|und|then|dann)(?!\p{L})/iu),
      // "Pull 200 margin out of SOL and shift 100 of it onto ETH": each by the part that names it.
      named1 = parts.filter((part) => basesIn(part, all).has(baseOf(id))),
      about =
        named1.length === 1 && lines().filter((l) => / margin (?:to|from) /.test(l)).length > 1
          ? named1
          : parts.filter((part) => /(?<!\p{L})(?:margin|sicherheit|collateral|einsatz)/iu.test(part)),
      told = about.length === 1 && (OUT.test(about[0]!) || IN.test(about[0]!)) ? about[0]! : sentence,
      off = OUT.test(told) || LESS.test(told),
      on = IN.test(told),
      both = [`add $${m[2]!} margin to ${id}`, `remove $${m[2]!} margin from ${id}`];
    if (off && on && !heard.every) return ask('Put it in, or take it out?', both);
    const way = off === on ? m[1]! : off ? 'remove' : 'add',
      pos = s.pos.find((p) => p.market === id),
      mark = look.mark(id),
      free = s.money?.cash ?? null,
      inside =
        !pos || mark === null || pos.lev <= ZERO
          ? null
          : (pos.iso ?? div(mul(pos.size, mark), pos.lev)) + (pos.profit !== undefined && pos.profit > ZERO ? pos.profit : ZERO),
      // A tenth of what the trade is worth has to stay behind it.
      most = inside === null || !pos || mark === null ? null : inside - mul(pos.size, mark) / 10n;
    if (way === 'add' && free !== null && v > free)
      return ask(`That is more than the $${cents(free)} that is free. How much margin should go in?`);
    if (way === 'remove' && inside !== null && v >= inside)
      return ask(`Only about $${cents(inside)} is in it. How much margin should come out?`);
    if (way === 'remove' && most !== null && v > most)
      return ask(
        most > ZERO
          ? `About $${cents(most)} of it can come out at most. How much margin should it be?`
          : 'None of its margin can come out now. Something else?',
      );
    if (way !== m[1]) {
      wants = wants.map((y) => (y === k ? order(both[way === 'add' ? 0 : 1]!) : y));
      changed = true;
    }
  }
  for (const k of wants) {
    // "Twenty times is too much for me": what it has already is no wish.
    const lev = k.is === 'order' ? /^(\S+) ([\d.]+)x$/.exec(k.line) : null,
      pos = lev && s.pos.find((p) => p.market === lev[1]);
    if (pos && pos.lev === parse(lev[2]!)) return ask(`${baseOf(pos.market)} runs at ${text(pos.lev)}× already. Which leverage?`);
    // "Half of the Hype" is a part of theirs, and no half a coin to buy.
    if (
      k.is === 'order' &&
      /^(?:long|short|buy) exactly 0\.5 /.test(k.line) &&
      w('(?:die )?h(?:ä|ae)lfte|half (?:of )?(?:the|my)').test(sentence)
    )
      return ask('Half of what you have there? Close it, or something else?');
    // A coin is bought with what is there.
    const buys = k.is === 'order' ? /^buy (\S+) \$([\d.]+)(?: |$)/.exec(k.line) : null,
      m = buys && look.market(buys[1]!),
      free = m && s.money ? s.money.free(m, null, 'long') : null;
    if (buys && free !== null && wants.length === 1 && parse(buys[2]!) > free)
      return ask(`That is about $${cents(parse(buys[2]!))}, more than the $${cents(free)} that is free. How much?`);
  }
  const shuts = lines().filter((l) => /^close (?:\S+% )?\S+$/.test(l) && !/^close (?:all|everything)/.test(l));
  if (shuts.length > 1 && ONE_OF_THEM.test(sentence)) {
    const named = shuts.filter((l) => patterned(`(?<!\\p{L})${baseOf(l.split(' ').at(-1)!)}(?!\\p{L})`, 'iu').test(sentence));
    if (!named.length) return ask('Which one?', shuts.slice(0, 4));
  }
  // One trade closed twice: "half of it, so three of them". The same twice is one, and anything else is asked.
  const gone = wants.flatMap((k) => {
      const d = k.is === 'order' ? k.said.draft : null;
      return d?.do === 'close' && !d.price && !d.stopTo && !d.targetTo ? [{ k, id: d.market, part: parse(d.share) }] : [];
    }),
    twice = gone.find((x, i) => gone.findIndex((y) => y.id === x.id) !== i);
  if (twice) {
    const parts = gone.filter((x) => x.id === twice.id);
    if (parts.some((x) => cents(x.part) !== cents(parts[0]!.part))) return ask(`How much of ${baseOf(twice.id)} should go?`);
    wants = wants.filter((k) => !parts.slice(1).some((x) => x.k === k));
    changed = true;
  }
  // The coins as well as the trade.
  const single = lines().length === 1 ? /^close (\S+)-(?:USDC|PERP)$/.exec(lines()[0]!)?.[1] : undefined;
  if (
    single &&
    w('everything|alles(?! klar)|trades?|positions?|position\\p{L}*|long|short').test(sentence) &&
    w(
      '(?:and|und|plus|also|auch|incl\\p{L}*|samt|mitsamt|including) (?:(?:the|my|die|meine) )?(?:coins|münzen|spot)|(?:coins|münzen|spot) (?:too|as well|also|auch|inklusive)',
    ).test(sentence) &&
    s.coins.some((c) => c.market === `${single}-USDC`) &&
    s.pos.some((p) => p.market === `${single}-PERP`)
  )
    return { ...heard, wants: [order(`close ${single}-PERP`), order(`close ${single}-USDC`)] };
  // "I want the Bitcoin trade short", said of one that is long: it is turned round.
  const turns = lines().length === 1 ? /^(long|short) (\S+)$/.exec(lines()[0]!) : null,
    theirs = turns && s.pos.find((p) => p.market === turns[2]);
  if (
    theirs &&
    (theirs.dir === 1) !== (turns[1] === 'long') &&
    w('(?:the|my|den|die|der|mein\\p{L}*) (?:\\p{L}+[- ]){1,2}(?:trade|position)').test(sentence) &&
    !w('down|runter|off|weg').test(sentence)
  )
    return { ...heard, wants: [order(`flip ${theirs.market}`)] };
  const both = lines().length === 1 ? whichOfBoth(s, all, sentence, lines()[0]!) : null;
  if (both) return { wants: [both], sure: 2 };
  // "Ether 20, no, 25": so many of it, or dollars? Only the reader that knows every word asks that itself.
  const many = !heard.every && lines().length === 1 ? /^(?:long|short|buy) exactly (\d+) (\S+)/.exec(lines()[0]!) : null,
    mark = many ? look.mark(all.find((m) => m.id.toLowerCase() === many[2]!.toLowerCase())?.id ?? '') : null;
  if (
    many &&
    mark !== null &&
    Number(many[1]) >= 20 &&
    Number(many[1]) % 5 === 0 &&
    s.money?.cash != null &&
    mul(parse(many[1]!), mark) > s.money.cash
  )
    return ask(`${many[1]!} ${baseOf(many[2]!)}, or $${many[1]!} of it?`);
  return changed ? { ...heard, wants } : heard;
}
