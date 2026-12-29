/**
 * What isn't read yet, or can't be, is never taken for "there is none": a trade older than the list of fills has no day it was opened, a stop that isn't read
 * is no missing stop, and an order nobody has read can't be the only one. Where a sentence leans on one of these, it is asked and never done.
 */
import type { Draft, Market } from '../../plug';
import { said as basesIn } from './cover-pick';
import { patterned } from './patterns';
import type { Mine } from './seen';

export interface Unread {
  readonly words: string;
  readonly next?: readonly string[];
}
const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  BY_AGE = w(
    '(?:new|old|young|lat|fresh)est|most recent\\p{L}*|(?:open(?:ed)? |held |running )?(?:the )?longest|(?:ä|ae)lteste[nrms]?|neu(?:e)?ste[nrms]?|j(?:ü|ue)ngste[nrms]?|frischeste[nrms]?|am l(?:ä|ae)ngsten|längste[nrms]?|(?:opened|entered|bought|started|er(?:ö|oe)ffnet|aufgemacht) (?:\\p{L}+ )?(?:first|last|zuerst|zuletzt)|(?:the |my )?(?:first|last) (?:one|trade|position) (?:i |that )?(?:opened|entered|made)|(?:zuerst|zuletzt) (?:er(?:ö|oe)ffnet\\p{L}*|aufgemacht\\p{L}*)|(?:today|yesterday)[’\\x27]?s? (?:trade|long|short|position)s?|(?:trade|long|short|position)s? (?:from|of|von) (?:today|yesterday|heute|gestern|last week|letzter woche)|\\d+ (?:days?|tagen?|weeks?|wochen?) (?:ago|old|alt\\p{L}*)|vor (?:\\p{L}+|\\d+) tagen',
  ),
  BY_STOP = w(
    '(?:without|no|not|ohne|keinen?|kein|nicht|with|mit|has|have|hat|haben|lack\\p{L}*|missing|doesn[’\\x27]?t have|don[’\\x27]?t have|haven[’\\x27]?t) (?:\\p{L}+ ){0,2}?(?:stopp?s?|stop[- ]?loss(?:es)?|sl|targets?|ziele?|take[- ]profits?|protection|schutz|absicherung|gesichert|protected)|unprotected|naked|unsecured|ungesch(?:ü|ue)tzt\\p{L}*|ungesichert\\p{L}*|nackt\\p{L}*',
  ),
  BY_RESULT = w(
    '\\p{L}*(?:winn(?:ers?|ing)|gewinner\\p{L}*|los(?:ers?|ing)|verlierer\\p{L}*)|(?:in|im|ins) (?:the )?(?:green|red|gr(?:ü|ue)nen?|roten?|profit|loss|plus|minus|gewinn|verlust|money)|profitable|green|red|gr(?:ü|ue)nen?|roten?|(?:up|down|best|worst|beste[nrms]?|schlechteste[nrms]?|schlimmste[nrms]?)(?: (?:one|ones|trades?|longs?|shorts?|positions?|positionen))?|underwater|bleeding|hurting',
  ),
  COINS = w('coins?|münzen?|muenzen?|tokens?|spot|bag|wallet'),
  KEPT = w(
    '(?:keep|leave|hold|behalt\\p{L}*|lass\\p{L}*|not|nicht|without|ohne|but|aber) (?:\\p{L}+ ){0,4}(?:coins?|münzen?|tokens?|spot)|(?:coins?|münzen?|tokens?|spot) (?:\\p{L}+ ){0,2}(?:stays?|bleib\\p{L}*|behalten|alone|lassen|untouched)',
  ),
  A_TRADE = w(
    'trades?|positions?|position(?:en)?|longs?|shorts?|perps?|futures?|hebel\\p{L}*|leverage\\p{L}*|gehebelt\\p{L}*|margin|wetten?|bets?|cover',
  ),
  SELLS = w('sell|dump|unload|verkauf\\p{L}*|abstoß\\p{L}*|versilber\\p{L}*');

/** `drafts`: the orders that would stand ready, `lines` the same in words. */
export function unread(
  s: Mine,
  all: readonly Market[],
  sentence: string,
  lines: readonly string[],
  drafts: readonly Draft[],
): Unread | null {
  if (s.ordersUnread && (drafts.some((d) => d.do === 'cancel') || lines.some((l) => /^(?:cancel|move|size|change) /.test(l))))
    return { words: 'Your waiting orders can’t be read right now. Try again in a moment.' };
  const held = lines.filter((l) => /^(?:close|flatten|flip|add|remove|take|reduce) /.test(l) || /^\S+-PERP /.test(l));
  if (s.coinsUnread) {
    if (COINS.test(sentence) && !KEPT.test(sentence) && lines.length && !lines.some((l) => /-USDC/.test(l)) && held.length)
      return { words: 'Your coins can’t be read right now. Try again in a moment.' };
    // "Sell my Solana", with a trade in it: whether there are coins too isn't known.
    const sold = lines.length === 1 ? /^close (?:\S+ )*?(\S+)-PERP$/.exec(lines[0]!) : null;
    if (sold && SELLS.test(sentence) && !A_TRADE.test(sentence))
      return { words: 'Your coins can’t be read right now. Close the trade?', next: [lines[0]!] };
  }
  if (!held.length || s.pos.length < 2) return null;
  // Called by its name: then nothing hangs on which one is the oldest.
  const names = basesIn(sentence, all),
    meant = held.flatMap((l) => l.match(/\S+-PERP/g) ?? []);
  if (names.size && meant.length && meant.every((id) => names.has(id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '')))) return null;
  const which = held.length === 1 && /^close \S+-PERP$/.test(held[0]!) ? s.pos.slice(0, 4).map((p) => `close ${p.market}`) : [];
  if (s.pos.some((p) => p.since === undefined) && BY_AGE.test(sentence))
    return { words: 'When each trade was opened isn’t known here. Which one, by its name?', next: which };
  if (s.pos.some((p) => p.stopUnread) && held.some((l) => /^(?:close|flatten|flip|reduce) /.test(l)) && BY_STOP.test(sentence))
    return { words: 'Your stops can’t be read right now. Which trade, by its name?', next: which };
  if (s.pos.some((p) => p.profit === undefined) && BY_RESULT.test(sentence))
    return { words: 'What each trade has made can’t be read right now. Which one, by its name?', next: which };
  return null;
}

const NONE =
  /(?<!\p{L})(?:no (?:stops?|targets?)|without a stop|have no stops?|keinen? (?:stopp?|ziel)|kein (?:stopp?|ziel)|ohne(?: stopp?)?)(?!\p{L})/iu;
/** An answer about their account that says "none" where nobody has read it says that instead. */
export function toldUnread(s: Mine, asked: string, words: string, german: boolean): string {
  if (
    s.ordersUnread &&
    /(?<!\p{L})(?:orders?|auftr(?:ä|ae)ge?|auftrag|\p{L}*order|pending|waiting|wartet|warten)(?!\p{L})/iu.test(asked) &&
    !/(?<!\p{L})(?:wait(?:s|ing)|wartet|warten)(?!\p{L})/iu.test(words)
  )
    return german ? 'Deine wartenden Aufträge lassen sich gerade nicht lesen.' : 'Your waiting orders can’t be read right now.';
  if (
    s.coinsUnread &&
    /(?<!\p{L})(?:keine (?:\p{L}+ ){0,4}coins|no (?:\p{L}+ ){0,4}coins|weder|neither|own no|keinen offenen trade|no open trade)(?!\p{L})/iu.test(
      words,
    ) &&
    !/(?<!\p{L})(?:trade|long|short|position)(?!\p{L})/iu.test(asked)
  )
    return german ? 'Deine Coins lassen sich gerade nicht lesen.' : 'Your coins can’t be read right now.';
  if (!s.pos.some((p) => p.stopUnread) || !NONE.test(words)) return words;
  // "…, price now $400, no stop.": all but the last part is known.
  const known = words.replace(/, (?:no stop|kein Stopp)(?=\.)/gu, german ? ', Stopp gerade nicht lesbar' : ', stop not readable right now');
  if (!NONE.test(known)) return known;
  return german ? 'Deine Stopps und Ziele lassen sich gerade nicht lesen.' : 'Your stops and targets can’t be read right now.';
}
