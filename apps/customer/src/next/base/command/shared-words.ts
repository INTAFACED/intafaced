/**
 * What the whole app takes from the answers to questions: whether a line sounds like one, and the words on two buttons. It comes with every first visit,
 * so what only answers questions (`questions.ts`, `question-words.ts`) stays out of here and comes with the search.
 */
import type { Dec } from '../../plug.ts';
import { abs, cmp, mul, round } from '../dec.ts';

export const START =
  /^(?:what(?:s| is)?|when|why|where|who|which|how|can i|could i|should i|may i|am i|are|is|do i|did i|have i|will|would|has|does|was|wie\w*|wo\w*|wer|wann|warum|welch\w*|kann|kannst|konnte|soll|darf|bin|ist|sind|habe?|geht|gibt|muss|reicht|droht)\b/;

/** A question whose subject isn't in this vocabulary must never become an instruction to trade. */
export function soundsLikeQuestion(text: string): boolean {
  if (/^wie gestern\b/i.test(text.trim()) && !text.includes('?')) return false;
  return (
    text.includes('?') ||
    START.test(
      text
        .toLowerCase()
        .trim()
        .replace(/^(?:(?:hey|um+|uh+|also|ähm?|okay|ok|sorry|well)[, ]+)+/, ''),
    )
  );
}

/** Whole dollars from $100 up, rounded up so a loss never sounds smaller than it is. */
function lossLabel(x: Dec, de: boolean): string {
  const magnitude = abs(x);
  const places = cmp(magnitude, '100') >= 0 ? 0 : 2;
  const rounded = round(magnitude, places, 'ceil');
  const [full = '0', cents = ''] = rounded.split('.');
  const groupedNum = full.replace(/\B(?=(\d{3})+(?!\d))/g, de ? '.' : ',');
  const formatted = places === 0 ? groupedNum : `${groupedNum}${de ? ',' : '.'}${cents.padEnd(2, '0')}`;
  return de ? `${formatted} USD` : `$${formatted}`;
}

export function tightenButton(name: string, loss: Dec, covered: number, steps = 1, de = false): string {
  const shown = lossLabel(loss, de);
  if (steps > 1) {
    if (de) return `${name}-Stopp näher setzen (1 von ${steps}; ${shown} gesamt nach allen ${steps})`;
    return `Move ${name} stop (1 of ${steps}; ${shown} total after ${steps === 2 ? 'both' : `all ${steps}`})`;
  }
  if (de) return `${name}-Stopp näher setzen (neuer Verlust ${shown}${covered > 1 ? ' gesamt' : ''})`;
  return `Move ${name} stop (new loss ${shown}${covered > 1 ? ' total' : ''})`;
}

export function shrinkButton(name: string, share: Dec, de = false): string {
  if (cmp(share, '1') >= 0) return de ? `${name} schließen` : `Close ${name}`;
  const pct = round(mul(share, '100', 'ceil'), 0, 'ceil');
  return de ? `${name} um ${pct} % kürzen` : `Cut ${name} by ${pct}%`;
}

const word = (body: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, 'u');
/** What a plain look at the account can't answer: a reason, a plan, what might come, what something costs in fees, or a time that isn't one of the last days. */
const NOT_PLAIN = word(
    'if|falls|wenn|bescheid|let me know|notify|tell me (?:when|once|as soon)|should|shall|soll(?:te)?|why|how come|warum|wieso|weshalb|how (?:do|can|to|would|should) i?|wie (?:kann|mache?|geht das|funktioniert)|fees?|gebühr(?:en)?|commissions?|funding|tax(?:es)?|steuern?|withdraw\\w*|auszahl\\w*|abheben|liquidat\\w*|liquidier\\w*|liq|month|monat\\w*|years?|jahr\\w*|all[- ]time|ever|jemals|alerts?|alarme?|volume|volumen|charts?|candles?|kerzen?|24 ?h|tomorrow|morgen|will|would|wird|werden|würden?|safe|sicher(?:heit)?|risk\\w*|risik\\w*|sleep|schlaf\\w*|overnight|average|avg|durchschnitt\\w*|win ?rate|except|außer|ausser|bis auf|besides|apart from|news|nachrichten|mean|bedeutet|heißt|difference between|vs|versus|percent of|prozent (?:von|vom)|moved?|bewegt|changed?|verändert|bank|wallet|card|karte|spending|bills?|rechnung(?:en)?|sent|gesendet|deposits?|einzahlung\\w*|transfers?|überweis\\w*|bought|sold|gekauft|verkauft',
  ),
  /** What a stop did, and whether every trade has one: the app answers those itself, in the words of Home and trade by trade. */
  ABOUT_STOPS =
    /(?=.* (?:stops?|stopp\p{L}*|stop[- ]loss|auto-\p{L}+) )(?:.* (?:saved?|gespart|sparen|help(?:ed|s)?|geholfen|hilft) | (?:do|is|are|have|has|was|were|did|sind|ist|hat|haben|war) (?:all |alle )?(?:my|mein\p{L}*) (?:open |offene[nr]? )?(?:trades?|positions?|positionen|stops?|stopps?) )/u,
  /** An order by its name, not one that is given. */
  NAMES_ORDER =
    /(?<![\p{L}])(?:in place|(?:did i|habe? ich) (?:\S+ ){0,6}(?:set|gesetzt)|(?:did i|i) set|stop (?:loss )?set|have set|(?:has|have) (?:\S+ ){0,3}set|(?:my |the |mein(?:e[mnrs]?)? |waiting |pending |open )*(?:buy|sell|limit)[- ]?(?:orders?|limits?)|zum (?:ver)?kauf(?: drin)?|(?:kauf|verkaufs?)[- ]?(?:orders?|auftr[aä]ge?|aufträge)|(?:could|can) i (?:buy|get|afford)|(?:kann|könnte) ich (?:mir )?|closed|geschlossene?n?r?)(?![\p{L}])/gu,
  GIVEN = word(
    "buy|sell|close|cancel|exit|dump|trim|reduce|cut|take|set|put|move|add|place|flip|reverse|get me|give me \\d+|double|halve|stick|throw|chuck|grab|kauf(?:e|en|t)?|verkauf(?:e|en|t)?|schlie(?:ß|ss)\\w*|mach\\w* (?:\\S+ ){0,5}(?:zu|dicht|weg)|zumachen|storn\\w*|lösch\\w*|setze?n?|stell\\w*|leg(?:e|en)?|nimm|nehm\\w*|schieb\\w*|zieh\\w*|verdoppel\\w*|halbier\\w*|dreh\\w*|einsteigen|aussteigen|raus aus|rein in|steck\\w* (?!in )|please open|bitte öffne\\w*|i want|i(?:'d| would) like (?!to (?:know|see|hear))|ich (?:will|möchte|würde) (?!(?:gern\\w* )?(?:wissen|sehen))",
  ),
  /** All they have, with what lies elsewhere: that has an answer of its own, which counts more than the trading account. */
  ALL_OF_IT =
    /(?:how much|what|wie ?viel|wie hoch)(?=.* (?:do i (?:even )?have|have i got|am i worth|balance|in trading|trading account|account|habe? ich|konto|guthaben|besitze ich) )/u,
  OF_ONE =
    /(?<!\p{L})(?:free|frei\p{L}*|spare|available|verfügbar\p{L}*|spend|ausgeben|left|übrig|afford|leisten|stops?|stopp\p{L}*|targets?|ziele?|orders?|auftr\p{L}*|trades?|positions?|position\p{L}*|coins?|münzen?|tokens?|profit|pnl|gewinn\p{L}*|verlust\p{L}*|lost|lose|made|make|gemacht|verloren|leverage|hebel|closed|geschlossen\p{L}*|shares|aktien?|plus|minus|yesterday|gestern|worth it|unrealis\p{L}*|unrealiz\p{L}*)(?!\p{L})/u;
/** "How many Solana do I have in all": of one market, and not all they have. */
const OF_A_COIN =
  /(?<!\p{L})(?:btc|bitcoins?|eth|ether|ethereum|sol|solana|hype|hyperliquid|xrp|ripple|doge|dogecoins?|link|chainlink|avax|avalanche|ada|cardano|ltc|litecoins?|bnb|zec|zcash|sui|near)(?!\p{L})/u;
/** The words as the plain answers read them: small, without the marks at their ends, a space at each end. */
export const asPlain = (text: string): string =>
  ` ${text
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[!?.,;:()"„“—–]+(?=\s|$)/g, ' ')
    .replace(/[—–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
/** Whether a plain look at the account or at a price could answer it. Words that ask for an order, a plan or a reason are for somebody else. */
export function mayBePlain(text: string): boolean {
  // "What do I get for my coins if I sell them now": what they are worth now.
  const t = asPlain(text).replace(
    / (?:wenn ich (?:die|sie|das|es|alles)? ?(?:jetzt |heute? |gleich )*(?:hergeb\w*|verkauf\w*|abgeb\w*|loswerde)|if i (?:sold|sell) (?:them|it|those|that|all of it)?(?: now| today| right now)*) /u,
    ' ',
  );
  if (t.length > 170 || t.length < 8 || NOT_PLAIN.test(t.replace('würde interessieren', ' ')) || ABOUT_STOPS.test(t)) return false;
  // Twice, because one name can stand right behind another.
  if (GIVEN.test(t.replace(NAMES_ORDER, ' ').replace(NAMES_ORDER, ' '))) return false;
  return !ALL_OF_IT.test(t) || OF_ONE.test(t) || OF_A_COIN.test(t);
}
const TO_DO = word(
    'should|shall|soll(?:te|en)?|why|how come|warum|wieso|weshalb|how (?:do|can|to|would|should)|wie (?:kann|mache?|geht das|funktioniert)|what if|was wenn|tell me (?:when|once)|let me know|bescheid|buy|sell|bought|sold|gekauft|verkauft|kaufen|verkaufen',
  ),
  /** Trades, orders, stops and money of their own, by any of their names. */
  THEIRS = new RegExp(
    `${OF_ONE.source}|(?<!\\p{L})(?:open|offen\\p{L}*|running|läuft|laufen|closest|nearest|am nächsten|biggest|größte\\p{L}*|smallest|kleinste\\p{L}*|oldest|newest|älteste\\p{L}*|neueste\\p{L}*|protected|abgesichert|margin|cash|entry|einstieg\\p{L}*|red|green|rot|grün|winning|losing|up|down|im (?:plus|minus)|liq\\p{L}*)(?!\\p{L})`,
    'u',
  );
/** Whether a question could be about what they have open, told in words of their own. Never one about what to do. */
export function mayBeTheirs(text: string): boolean {
  const t = asPlain(text);
  return t.length < 170 && soundsLikeQuestion(text) && THEIRS.test(t) && !TO_DO.test(t) && !ABOUT_STOPS.test(t);
}
