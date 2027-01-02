/**
 * "Did you mean …": the two or three lines that stand nearest to words nobody understood, for the person to pick from. It is a question and never an answer:
 * nothing of it is chosen until they choose, a pick only writes that line into the field, and the line is then read and reviewed like one they typed. An
 * amount stands in it only where it was typed, and only one: of two numbers nobody can say which is the size. A "not" or a story about somebody else gets
 * none, and words that end a trade never bring one that opens it.
 */
import type { Market } from '../../plug.ts';
import { notesBills } from '../bill-asked.ts';
import { everyday } from './everyday.ts';
import { heard } from './heard.ts';
import { plain } from './plain.ts';
import { list, type Seen } from './rows.ts';
import type { Shelf } from './markets.ts';
import { soundsLikeQuestion } from './shared-words.ts';

export interface Meant {
  readonly ask: string;
  readonly lines: readonly (readonly [line: string, note: string])[];
}
const MOST = 3,
  words = (all: string): ReadonlySet<string> => new Set(all.split(' '));

// ---------------------------------------------------------------- a slip of the finger

/** What a line is made of. A word that is one slip away from one of these, and that nobody knows as it stands, was meant to be it. */
const MADE_OF = words(
  'buy sell long short close cancel flip reverse stop loss target profit take limit market order orders position trade trades leverage margin price alert withdraw deposit send pay money dollars half everything ' +
    'funding balance account history settings password support liquidation breakeven entry when above below falls drops',
);
/** The same in German and Spanish, whose verbs end in many ways: "kaufe" is no slip of "kaufen". */
const ELSEWHERE = words(
  'kaufen verkaufen schliessen stornieren hebel auszahlen einzahlen comprar vender cerrar cancelar retirar depositar apalancamiento',
);
/** Shorter than this a slip makes another word as easily: "sel", "by", "fi". */
const SHORT: Readonly<Record<string, string>> = {
  byu: 'buy',
  uby: 'buy',
  bui: 'buy',
  buyy: 'buy',
  lng: 'long',
  lon: 'long',
  olng: 'long',
  sel: 'sell',
  shrt: 'short',
  shor: 'short',
  clse: 'close',
  clos: 'close',
};
/** One letter wrong, missing, too many, or two of them swapped. */
function slip(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
/** The line with its slips put right. Null: it has none, or one that can be two things. */
function righted(typed: string, names: Shelf): string | null {
  let changed = false,
    unsure = false;
  const line = typed.replace(/(?<![\p{L}\d@$#])\p{L}{3,}(?![\p{L}\d])/gu, (word) => {
    const w = plain(word).replaceAll(' ', '');
    if (MADE_OF.has(w) || ELSEWHERE.has(w) || names.calls.has(w) || names.said.has(w) || everyday(w) || unsure) return word;
    const short = SHORT[w];
    if (short) return ((changed = true), short);
    if (w.length < 5) return word;
    const near = new Set([
      ...[...MADE_OF].filter((x) => x.length > 3 && slip(w, x)),
      ...[...ELSEWHERE].filter((x) => slip(w, x) && x.slice(0, -2) !== w.slice(0, x.length - 2)),
      // Two markets of the same name are one name.
      ...[...names.calls, ...names.said].filter(([x]) => x.length > 4 && /^\p{L}+$/u.test(x) && slip(w, x)).map(([x]) => x),
    ]);
    if (near.size > 1) unsure = true;
    if (near.size !== 1) return word;
    changed = true;
    return [...near][0]!;
  });
  return changed && !unsure ? line : null;
}

// ---------------------------------------------------------------- what it is about

const NOT =
    /(?<!\p{L})(?:not|never|don['’]?t|do not|won['’]?t|nicht|nie|niemals|kein\p{L}*|nunca|jam[aá]s|no (?:quiero|cierres|compres|vendas|canceles))(?!\p{L})/iu,
  /** Somebody else, and what they did: a story, and no wish. */ STORY =
    /(?<!\p{L})(?:he|she|they|brother|sister|friend|buddy|fella|guy|uncle|cousin|boss|colleague|husband|wife|bruder|schwester|schwager|kumpel|nachbar\p{L}*|onkel|chef|kollege\p{L}*|hermano|hermana|amigo|amiga|vecino|jefe)(?!\p{L}).*(?<!\p{L})(?:made|swore|said|told|lost|bought|went|says|was|is|had|meinte|sagt\p{L}*|erz(?:ä|ae)hl\p{L}*|hat|ist|war|dijo|dice|gan[oó]|perdi[oó]|compr[oó])(?!\p{L})/iu,
  OTHER_MONEY = /(?<!\p{L})(?:euros?|eur|pounds?|gbp|pfund|francs?|franken|chf|libras?)(?!\p{L})|[€£]/iu;
/** A chart or its candles: the screens say themselves where those are. */
const CHART =
  /(?<!\p{L})(?:charts?|candles?|kerzen|velas|indicators?|rsi|macd)(?!\p{L})|(?<![\p{L}\d])\d{1,2} ?(?:m|h|min|hour|d|w)(?![\p{L}\d])/iu;
const about = (stems: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${stems})(?!\p{L})`, 'iu');
const CANCEL = about(
    String.raw`cancel\p{L}*|delete|remove|storn\p{L}*|l(?:ö|oe|o)sch\p{L}*|streich\p{L}*|anula\p{L}*|elimina\p{L}*|quita\p{L}*`,
  ),
  ORDER = about(String.raw`orders?|auftrag|auftr(?:ä|ae|a)ge|[oó]rden(?:es)?|limits?`),
  FLIP = about(String.raw`flip|reverse|turn(?: it)? around|switch|dreh\p{L}*|umdrehen|invierte\p{L}*|invertir|vuelta`),
  TARGET = about(String.raw`target|take profit|tp|ziel|gewinnmitnahme|objetivo`),
  STOP = about(String.raw`stops?|stopp|sl|stop ?loss|protect|absicher\p{L}*|proteg\p{L}*`),
  LEVERAGE = about(String.raw`leverage|lev|hebel\p{L}*|apalancamiento`),
  HALF = about(String.raw`half|h(?:ä|ae|a)lfte|mitad|some|part|teil|parte`),
  END = about(
    String.raw`clos(?:e|ing)|exit|get (?:me )?out|sell|sold|dump|cut|trim|reduce|done with|rid of|schlie(?:ß|ss)\p{L}*|zu(?:machen)?|raus|weg|verkauf\p{L}*|cerrar|cierra\p{L}*|vend\p{L}*|salir|sal`,
  ),
  TELL = about(String.raw`alert|alarm|notify|ping|tell me|let me know|remind|warn|bescheid|benachrichtig\p{L}*|av[ií]sa\p{L}*|alerta`),
  MORE = about(String.raw`add|more|top up|nachleg\p{L}*|nachkauf\p{L}*|aufstock\p{L}*|dazu|drauf|a(?:ñ|n)ad\p{L}*|m[aá]s`),
  DOWN = about(
    String.raw`short\p{L}*|down|drop\p{L}*|fall\p{L}*|dump\p{L}*|crash\p{L}*|runter|f(?:ä|ae|a)llt|sink\p{L}*|corto|baja\p{L}*|cae\p{L}*`,
  ),
  UP = about(
    String.raw`buy|bought|long|up|invest\p{L}*|put|get|go|kauf\p{L}*|steck\p{L}*|hol\p{L}*|steig\p{L}*|hoch|compr\p{L}*|largo|invertir|sube\p{L}*|meter|mete`,
  ),
  PAY = about(
    String.raw`send|pay|transfer|owe|schick\p{L}*|(?:ü|ue)berweis\p{L}*|bezahl\p{L}*|zahl\p{L}*|manda\p{L}*|env[ií]a\p{L}*|paga\p{L}*`,
  ),
  BILL = about(String.raw`rent|bills?|invoice|miete|rechnung\p{L}*|alquiler|renta|facturas?`),
  OUT = about(String.raw`withdraw\p{L}*|cash ?out|bank|iban|payout|auszahl\p{L}*|abheb\p{L}*|konto|retira\p{L}*|sacar?|banco`),
  IN = about(String.raw`deposit|top ?up|add money|fund|einzahl\p{L}*|aufladen|deposita\p{L}*|ingresa\p{L}*`),
  CARD = about(String.raw`card|karte|tarjeta`),
  RESULT = about(
    String.raw`pnl|profit|loss|lost|made|earn\p{L}*|winning|gewinn\p{L}*|verlust\p{L}*|verdien\p{L}*|ganancias?|p[eé]rdidas?|gan[eé]|perd[ií]`,
  ),
  PRICE = about(String.raw`price|cost|worth|kurs|preis|kostet|precio|cuesta|vale`);

/** One number that was typed as an amount of dollars, as it was typed. Null: there is none, or there is another number beside it. */
function amountIn(typed: string): string | null {
  const all = [
    ...typed.matchAll(/(\$ ?)?(?<![\p{L}\d.,])(\d[\d.,]*k?)(?![\d\p{L}%])( ?(?:\$|dollars?|d[oó]lares|bucks|usd[ct]?)(?!\p{L}))?/giu),
  ];
  if (all.length !== 1 || /\d ?(?:%|x\b|percent|prozent|por ciento)/i.test(typed)) return null;
  const [, sign, n, word] = all[0]!;
  return sign || word ? `$${n!.replace(/[.,]$/, '')}` : null;
}
/** The one market that is named. Of two nobody can say which one is meant. */
function coinIn(typed: string, names: Shelf): Market | null {
  const found = new Map<string, Market>();
  for (const w of plain(typed.replace(/(\p{L})['’]\p{L}{1,3}(?!\p{L})/gu, '$1')).split(' ')) {
    if (w.length < 2 || everyday(w) || MADE_OF.has(w)) continue;
    const m = (names.calls.get(w) ?? names.said.get(w))?.find((x) => x.kind === 'perp');
    if (m) found.set(m.base, m);
  }
  return found.size === 1 ? [...found.values()][0]! : null;
}

/** Null: nothing near it is known, and then no guess stands there. */
export function didYouMean(s: Seen, names: Shelf, typed: string): Meant | null {
  const text = typed.trim();
  if (text.length < 3 || text.length > 300 || NOT.test(text) || STORY.test(text) || CHART.test(text)) return null;
  const ask = 'Did you mean',
    out = new Map<string, string>(),
    add = (line: string, note: string): void =>
      void (line.trim().toLowerCase() !== text.toLowerCase() && !out.has(line) && out.set(line, note)),
    given = (): Meant | null => (out.size ? { ask, lines: [...out].slice(0, MOST) } : null);
  // Every amount here counts in dollars. What somebody has in mind in euros is theirs to say again, and never turned into as many dollars for them.
  if (OTHER_MONEY.test(text)) {
    const line = heard(
      text.replace(
        /(\d[\d.,]*) ?(?:euros?|eur|€|pounds?|gbp|£|pfund|francs?|franken|chf|libras?)(?!\p{L})|[€£] ?(\d[\d.,]*)/giu,
        (_, a: string, b: string) => `${a ?? b} dollars`,
      ),
    );
    if (line.toLowerCase() !== text.toLowerCase() && !OTHER_MONEY.test(line))
      return { ask: 'Amounts here are in dollars. Did you mean', lines: [[line, '']] };
    return null;
  }
  const right = righted(text, names);
  if (right) return { ask, lines: [[heard(right), '']] };
  const trades = s.plug.mode !== 'watching',
    m = coinIn(text, names),
    coin = m?.base.toLowerCase() ?? '',
    held = list(s.plug.positions),
    mine = held.flatMap((p) => names.by.get(p.market)?.base.toLowerCase() ?? []),
    has = m !== null && held.some((p) => names.by.get(p.market)?.base === m.base),
    waiting = [
      ...new Set(list(s.plug.orders).flatMap((o) => (o.role === 'entry' ? (names.by.get(o.market)?.base.toLowerCase() ?? []) : []))),
    ],
    much = amountIn(text),
    asks = soundsLikeQuestion(text);
  if (trades && !asks) {
    if (TELL.test(text)) {
      if (m) add(`alert ${coin} `, 'Say the price');
      return given();
    }
    if (CANCEL.test(text) && (ORDER.test(text) || (m && waiting.includes(coin)))) {
      for (const one of m ? [coin] : waiting.slice(0, MOST)) add(`cancel ${one} orders`, 'A review first');
      return given();
    }
    if (FLIP.test(text)) {
      for (const one of m ? [coin] : mine.slice(0, MOST)) add(`flip ${one}`, 'Closes it and opens the other side');
      return given();
    }
    if (TARGET.test(text) && (has || !m)) {
      for (const one of m ? [coin] : mine.slice(0, MOST)) add(`target ${one} `, 'Say the price');
      return given();
    }
    if (LEVERAGE.test(text) && m && !UP.test(text) && !DOWN.test(text.replace(LEVERAGE, ''))) {
      add(`leverage ${coin} `, 'Say how many times, such as 3x');
      return given();
    }
    if (MORE.test(text) && has) {
      add(`add ${much ? `${much} ` : ''}to ${coin}`, much ? '' : 'Say how much');
      return given();
    }
    if (END.test(text) && !DOWN.test(text) && (has || !m)) {
      const half = HALF.test(text);
      for (const one of m ? [coin] : mine.slice(0, MOST)) {
        if (half) add(`close half of ${one}`, 'A review first');
        else add(`close ${one}`, 'A review first');
        if (m) add(half ? `close ${one}` : `close half of ${one}`, 'A review first');
      }
      return given();
    }
    if (STOP.test(text) && has && !UP.test(text) && !DOWN.test(text)) {
      add(`stop ${coin} `, 'Say the price');
      return given();
    }
    // Whoever ends or changes something is never offered a trade that opens one.
    if (END.test(text) || CANCEL.test(text)) return given();
    if (m && (UP.test(text) || DOWN.test(text))) {
      const size = much ? `${much} ` : '';
      if (DOWN.test(text)) add(`short ${coin} ${size}`, much ? '' : 'Say how much');
      if (UP.test(text) || !DOWN.test(text)) add(`long ${coin} ${size}`, much ? '' : 'Say how much');
      add(`alert ${coin} `, 'Say the price');
      return given();
    }
  }
  if (PAY.test(text) && !BILL.test(text) && !asks)
    add(much ? `send ${much} to ` : 'send ', much ? 'Say who gets it' : 'Say how much, and to whom');
  if (BILL.test(text)) {
    add('can i pay my rent', 'With your bills and what you have');
    if (notesBills(s.plug)) add('add a bill', 'Money keeps it for you');
    add('send ', 'To a person or an address');
  }
  if (CARD.test(text)) add('my card', '');
  if (OUT.test(text)) add('take money out', 'To your wallet');
  if (IN.test(text)) add('deposit', '');
  if (RESULT.test(text)) {
    add('how did i do this week', '');
    add('best trade', '');
  }
  if (m) {
    if (has && !PRICE.test(text)) add(`how is my ${coin} trade doing`, '');
    add(`${coin} price`, '');
    if (trades && !asks) add(`long ${coin} ${much ?? ''}`.trimEnd() + ' ', much ? '' : 'Say how much');
  }
  return given();
}
