/**
 * Plain questions that the wide answers would take for something else, so they are looked at first: which trade that ended went best, their coins without
 * the trade beside them, both together, how long a trade has been open, what an order costs when it fills. Null: it is none of these.
 */
import type { Market } from '../../plug';
import { asPlain } from '../../base/command/shared-words';
import {
  baseOf,
  cash,
  count,
  ENGLISH,
  GERMAN,
  marketFor,
  owned,
  past,
  price,
  statusOf,
  trade,
  w,
  waiting,
  type Fact,
  type Seen,
  RUNNING_COST,
} from './facts';
import { mul, parse, ZERO, type Look, type Mine } from './seen';
import { take } from './talk-words';

const DAY = 86_400_000,
  /** Somebody is told to do something, or asks what they should do. */
  DEED = w(
    'should|soll(?:te|en)?|please (?:close|sell|buy)|schließ|schliess|verkauf|verkaufe|kauf|kaufe|close (?:my|the|it|them|all)|sell (?:my|the|it|them|all)|buy|cancel|storn\\w*|tell me when|bescheid|reopen|again|nochmal|same as|wie gestern|repeat|wiederhol\\w*|fees?|gebühr\\w*|tax\\w*|steuer\\w*|why|warum|wieso|euros?|percent|prozent|%',
  ),
  ENDED = w(
    '(?:did|have|had|has) (?:i|my|the|any)(?: \\S+){0,4} (?:close|closed|end|ended|finish|finished)|closed|ended|finished|beendet\\w*|geschlossen\\w*|abgeschlossen\\w*|zugemacht\\w*|(?:last|past|this) week|(?:letzte|diese|vergangene)[nr]? woche',
  ),
  BEST = w('best|biggest (?:win|winner|gain|profit)|most profitable|beste\\w*|größte\\w* gewinn\\w*'),
  WORST = w('worst|biggest (?:loss|loser)|schlechteste\\w*|schlimmste\\w*|größte\\w* verlust\\w*'),
  NOT_THE_TRADE = w(
    '(?:ohne|abgesehen von|neben|not counting|without|apart from|besides|excluding|leaving out|not including|other than) (?:de[nmr]|the|my|mein\\w*) (?:\\S+ )?(?:trade|position|long|short|bet|wette)',
  ),
  BOTH = w(
    '(?:coins?|münzen|spot|bestand) (?:und|and|plus|with|mit|\\+) (?:de[nmr] |the |my |mein\\w* )?(?:trade|position|long|short|leverage)|(?:trade|position|long|short) (?:und|and|plus) (?:die |the |my |meine )?(?:coins?|münzen|spot)',
  ),
  HOW_LONG = w(
    'seit wann|wie lange?|how long|since when|how many days|wie viele tage|when did i (?:open|get into|enter|start)|wann hab\\w* ich (?:\\S+ ){0,6}(?:eröffnet|aufgemacht|geöffnet|gestartet|begonnen)',
  ),
  IF_FILLED = w(
    '(?:order|auftrag|bid|limit) (?:gets? |is |)?(?:fills?|filled|goes through|executes?|triggers|ausgeführt\\w*|durchgeht|greift)',
  ),
  LIQUIDATED = w('liquidation\\w*|liquidiert|liquidated|liq(?: price)?|margin call'),
  ASKED = w(
    'wann|when|where|wo|what|was|welche\\w*|which|how|wie|will i|am i|werde ich|bin ich|is my|liquidationspreis\\w*|liq(?:uidation)? price\\w*',
  ),
  RESULT = w(
    '(?:how much|what|wie ?viel|was) (?:\\S+ ){0,4}?(?:lose|loose|loss|make|earn|gain|win|profit|verlier\\w*|verlust\\w*|verdien\\w*|gewinn\\w*)',
  ),
  HAPPENS = w(
    'what happens|what would happen|was passiert|was wäre|where (?:am|would) i|how (?:am i|would i be) doing|wo stehe? ich|wie stehe? ich',
  ),
  /** A price in the question, where the market gets to. */
  GETS_TO =
    /(?<!\p{L})(?:if|when|wenn|falls|at|bei|sobald) (?:\S+ ){0,6}?(?:\$ ?)?(?<n>\d[\d.,]*\d|\d)(?: ?(?:\$|dollars?|usd))?(?! ?(?:x|%|percent|prozent|fach)(?!\p{L}))(?:(?: \S+){0,3})?[\s.?!]*$/iu,
  AT_STOP = w('(?:if|when|wenn|falls|at|beim|bei) (?:\\S+ ){0,5}?stopp?(?:s|loss)?'),
  AT_TARGET = w('(?:if|when|wenn|falls|at|beim|bei) (?:\\S+ ){0,5}?(?:target|ziel|take profit)s?'),
  HOW_MUCH = w('how much|what|wie ?viel|was');

export function theirFact(s: Mine, look: Look, all: readonly Market[], sentence: string): Fact | null {
  if (RUNNING_COST.test(sentence)) return null;
  const t = asPlain(sentence);
  if (sentence.length > 160 || s.unread) return null;
  const x: Seen = { s, look, all, de: count(GERMAN, t) > count(ENGLISH, t), now: s.now ?? Date.now() },
    { coins, unlisted } = take(sentence.replace(/(?<![\p{L}])(?:coins?|münzen)(?= (?:and|und|plus|with|mit|\+) )/giu, 'them'), all);
  if (unlisted.length || DEED.test(t)) return null;
  const of = coins.map((c) => marketFor(x, c)),
    named = [...new Map(of.flatMap((m) => (m ? [[m.base, m] as const] : []))).values()];
  if (of.some((m) => !m) || named.length > 1) return null;
  const { de } = x,
    one = named[0] ?? null,
    held = one ? s.pos.find((p) => baseOf(p.market) === one.base) : s.pos.length === 1 ? s.pos[0] : undefined,
    own = (...words: (string | null | undefined)[]): Fact | null => {
      const said = words.filter((y): y is string => !!y);
      return said.length ? { words: said.join(' '), own: true } : null;
    };
  // "Wann werde ich bei Tesla liquidiert?"
  if (LIQUIDATED.test(t) && ASKED.test(t) && !/\d/.test(t) && (held || !one)) {
    const list = held ? [held] : s.pos;
    if (list.length > 1 && list.every((p) => p.liquidation === undefined))
      return own(
        de ? 'Wo deine Trades liquidiert werden, ist gerade nicht bekannt.' : 'Where your trades are liquidated isn’t known right now.',
      );
    return own(
      ...list.map((p) => {
        const mark = look.mark(p.market),
          mine = trade(x, p),
          at = p.liquidation;
        if (at === undefined)
          return de
            ? `Wo dein ${mine} liquidiert wird, ist gerade nicht bekannt.`
            : `Where your ${mine} is liquidated isn’t known right now.`;
        if (at === null)
          return de
            ? `Deinen ${mine} liquidiert kein Preis, solange sonst alles so bleibt.`
            : `No price liquidates your ${mine}, as long as nothing else changes.`;
        const far = mark && (at > mark ? at - mark : mark - at);
        return de
          ? `Dein ${mine} wird bei rund ${price(x, at)} liquidiert.${mark && far ? ` ${baseOf(p.market)} steht bei ${price(x, mark)}: ${price(x, far)} entfernt.` : ''}`
          : `Your ${mine} is liquidated at about ${price(x, at)}.${mark && far ? ` ${baseOf(p.market)} is at ${price(x, mark)}: ${price(x, far)} away.` : ''}`;
      }),
    );
  }
  // "What do I pay if my Bitcoin order fills?"
  if (IF_FILLED.test(t) && HOW_MUCH.test(t) && !s.ordersUnread) {
    const mine = s.orders.filter((o) => o.price && o.size && (!one || baseOf(o.market) === one.base));
    if (mine.length === 1) {
      const worth = mul(parse(mine[0]!.size!), parse(mine[0]!.price!));
      return own(
        waiting(x, named, false),
        de
          ? `Das sind ${cash(x, worth)}, vor Gebühren und ohne Hebel gerechnet.`
          : `That comes to ${cash(x, worth)}, before fees and without leverage.`,
      );
    }
  }
  // "How much do I lose if my Bitcoin stop gets hit?"
  const goal = held && RESULT.test(t) ? (AT_STOP.test(t) ? held.stop : AT_TARGET.test(t) ? held.target : undefined) : undefined;
  if (held && goal !== undefined && !/\d/.test(t)) {
    if (!goal) return own(statusOf(x, held));
    const reached = mul(held.size, goal.price),
      made = held.dir === 1 ? reached - held.cost : held.cost - reached,
      sum = cash(x, made < ZERO ? -made : made);
    return own(
      de
        ? `${AT_STOP.test(t) ? 'Beim Stopp' : 'Beim Ziel'} von ${price(x, goal.price)} endet dein ${trade(x, held)} mit rund ${sum} ${made < ZERO ? 'Verlust' : 'Gewinn'}, vom Einstieg gerechnet und vor Gebühren.`
        : `At the ${AT_STOP.test(t) ? 'stop' : 'target'} of ${price(x, goal.price)} your ${trade(x, held)} ends about ${sum} ${made < ZERO ? 'down' : 'up'}, counted from where you got in and before fees.`,
      statusOf(x, held),
    );
  }
  // "What do I make if Gold hits 3,900?"
  const said = held && one && (RESULT.test(t) || HAPPENS.test(t)) ? GETS_TO.exec(sentence)?.groups?.['n'] : undefined;
  if (held && said && (sentence.match(/\d[\d.,]*/g) ?? []).length === 1) {
    const mark = look.mark(held.market),
      at = parse(
        /^\d{1,3}(?:[.,]\d{3})+$/.test(said) && !(mark && mark < parse('100')) ? said.replace(/[.,]/g, '') : said.replace(',', '.'),
      );
    if (mark && at > ZERO) {
      const reached = mul(held.size, at),
        made = held.dir === 1 ? reached - held.cost : held.cost - reached,
        sum = cash(x, made < ZERO ? -made : made),
        comes = (one: bigint | null | undefined): boolean => !!one && (at > mark ? one > mark && one < at : one < mark && one > at),
        first = [
          comes(held.stop?.price) ? { at: held.stop!.price, de: 'der Stopp', en: 'the stop' } : null,
          comes(held.target?.price) ? { at: held.target!.price, de: 'das Ziel', en: 'the target' } : null,
          comes(held.liquidation) ? { at: held.liquidation!, de: 'die Liquidation', en: 'liquidation' } : null,
        ]
          .filter((y) => y !== null)
          .sort((a, b) => ((at > mark ? a.at < b.at : a.at > b.at) ? -1 : 1))[0];
      return own(
        de
          ? `Bei ${price(x, at)} stünde dein ${trade(x, held)} rund ${sum} im ${made < ZERO ? 'Minus' : 'Plus'}, vom Einstieg gerechnet und vor Gebühren.`
          : `At ${price(x, at)} your ${trade(x, held)} would be about ${sum} ${made < ZERO ? 'down' : 'up'}, counted from where you got in and before fees.`,
        first &&
          (de ? `Vorher kommt aber ${first.de} bei ${price(x, first.at)}.` : `But ${first.en} at ${price(x, first.at)} comes before that.`),
        statusOf(x, held),
      );
    }
  }
  if (one && NOT_THE_TRADE.test(t) && !s.coinsUnread) return own(owned(x, named));
  if (one && BOTH.test(t) && !s.coinsUnread && (held || s.coins.some((c) => baseOf(c.market) === one.base)))
    return own(held ? statusOf(x, held) : null, owned(x, named));
  if (
    HOW_LONG.test(t) &&
    held?.since !== undefined &&
    !ENDED.test(t) &&
    w('trade|position|long|short|open|offen|auf|hab|habe|opened|eröffnet|in').test(t)
  ) {
    const offset = (s.dayOffsetMin ?? -new Date(x.now).getTimezoneOffset()) * 60_000,
      dayOf = (at: number): number => Math.floor((at + offset) / DAY),
      n = dayOf(x.now) - dayOf(held.since);
    return own(
      de
        ? `Dein ${trade(x, held)} ist seit ${n < 1 ? 'heute' : n === 1 ? 'gestern' : `${n} Tagen`} offen.`
        : `Your ${trade(x, held)} has been open ${n < 1 ? 'since today' : n === 1 ? 'since yesterday' : `for ${n} days`}.`,
      statusOf(x, held),
    );
  }
  const most = BEST.test(t),
    least = WORST.test(t);
  if (!ENDED.test(t)) return null;
  // "What was my best trade last week": of those that ended.
  if (!one && most !== least) {
    const span = past(x, [], t);
    if (!s.trades) return own(span);
    const since = w('yesterday|gestern|today|heute').test(t) ? null : 7,
      list = since === null ? [] : s.trades.filter((p) => x.now - p.closedAt < since * DAY);
    if (!list.length || list.some((p) => p.result === undefined)) return own(span);
    const top = [...list].sort((a, b) => (a.result! === b.result! ? 0 : a.result! > b.result! === most ? -1 : 1))[0]!,
      sign = top.result! > ZERO ? '+' : top.result! < ZERO ? '−' : '';
    return own(
      de
        ? `Der ${most ? 'beste' : 'schlechteste'} von ${list.length} Trades, die in den letzten 7 Tagen zu Ende gingen: ${trade(x, top)}, ${sign}${cash(x, top.result!)}.`
        : `The ${most ? 'best' : 'worst'} of the ${list.length} trades that ended in the last 7 days: ${trade(x, top)}, ${sign}${cash(x, top.result!)}.`,
      span,
    );
  }
  if (!one && w('which|what|how many|any|list|show|welche\\w*|was|wie viele|zeig\\w*|did i|hab\\w* ich').test(t) && !w('open|offen\\w*|running|laufend\\w*').test(t) && w('trades?|positions?|positionen|anything|was').test(t)) return own(past(x, [], t)); // prettier-ignore
  // "When did my Avalanche trade end", with none known.
  if (one && !held && w('when|wann|how|wie').test(t) && w('end|ended|close[d]?|beendet|zu ende|geschlossen').test(t))
    return own(past(x, named, t));
  return null;
}
