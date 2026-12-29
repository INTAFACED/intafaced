/**
 * What the learned reader is as good as sure of, held against the few words that decide an order. It has learned how people talk and is seldom wrong about
 * what they want; where it goes wrong is almost always the same: the coins or the trade, half or all of it, one market for another, up or down. Those are
 * plain words, so they are looked up here, word by word. Whatever doesn't fit is no order.
 */
import { patterned } from './patterns';
import type { Market, Said } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import { covered } from './cover';
import { NAMES } from './cover-lists';
import { unplaced } from './cover-proof';
import { take } from './talk-words';
import type { Look, Mine } from './seen';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  whole = (body: string): RegExp => patterned(`^(?:${body})$`, 'iu');
const baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, '');
export type Kind = 'coin' | 'trade';
const COIN = whole(
    'coins?|conis?|cions?|coin[sz]|\\p{L}*m(?:ü|ue)nz\\p{L}*|spot|sopt|real|echte?[nrsm]?|physical|actual|tokens?|stash|bags?|wallet|holdings?|bestand\\p{L}*|owned?|outright',
  ),
  TRADE = whole(
    '\\p{L}*trades?|longs?|shorts?|posi|positions?|\\p{L}*position(?:en)?|bets?|betting|wetten?|wette|leveraged?|gehebelte?[nrsm]?|hebel\\p{L}*|perps?|futures?|contracts?|kontrakte?|\\p{L}*wett\\p{L}*',
  ),
  KEEP = whole(
    'keep|keeping|spare|save|leave|leaving|lass|lasse|lassen|let|behalte?|behalten|hold|holding|without|ohne|not|nicht|dont|never|except|außer|ausser|nich|net|ned|while|während',
  ),
  STAYS = whole(
    'bleib\\p{L}*|blebit|belibt|bliebt|stays?|staying|alone|läuft|laufen|weiterlaufen|weiterläuft|untouched|unangetastet|running|liegen|ruhe|behalten|behalte|aufheben|aufbewahren|sparen|keep|ride',
  ),
  /** "Let the long go", "lass den Trade los" lets nothing stay. */
  GOES = whole('go|los|raus|sausen|gehen|weg|zu|closed|sold'),
  DEED = whole(
    'sell|close|dump|cash|exit|buy|kauf\\p{L}*|verkauf\\p{L}*|schlie(?:ß|ss)\\p{L}*|mach|zu|raus|weg|out|off|gone|dicht|put|set|add|take|nimm|setz\\p{L}*|just|only|nur|bloß',
  ),
  A_NAME = patterned(`^${NAMES}$`, 'iu');

interface Mention {
  readonly kind: Kind;
  readonly stays: boolean;
}
/** Each word that says "coins" or "trade" of this market, and whether that one is to be left as it is. */
function mentions(sentence: string, called: (word: string) => string | null, base: string): Mention[] {
  const said = [
      ...sentence
        .toLowerCase()
        .replace(/['’]/g, '')
        .matchAll(/[\p{L}&]+|[.,;:!?—–](?!\d)/gu),
    ].map((m) => m[0]),
    stop = (x: string): boolean => /^[.,;:!?—–]$/.test(x);
  return said.flatMap((word, i): Mention[] => {
    const kind = COIN.test(word) ? 'coin' : TRADE.test(word) ? 'trade' : null;
    if (!kind) return [];
    // "Real avax coins": whose they are is said right beside it.
    const near = [i - 1, i + 1, i - 2, i + 2].flatMap((at) => {
      const lo = Math.min(at, i),
        x = said[at];
      return x && !said.slice(lo, Math.max(at, i)).some(stop) ? (called(x) ?? []) : [];
    });
    // "My two losing trades Tesla and Sol": every one of the names that follow.
    if (near.length && /s$|en$|münzen/.test(word))
      for (let k = i + 1; k < said.length; k++) {
        const x = said[k]!;
        if (/^(?:and|und|,|:|my|the)$/.test(x)) continue;
        const of = called(x);
        if (!of) break;
        near.push(of);
      }
    if (near.length && !near.includes(base) && near[0] !== base) return [];
    let stays = false,
      by = '';
    for (let k = i - 1; k >= 0 && k >= i - 6 && !stop(said[k]!); k--) {
      // "The twelve I hold outright" are theirs, and nothing is asked to stay.
      if (
        KEEP.test(said[k]!) &&
        !(said[k] === 'hold' && /^(?:i|we)$/.test(said[k - 1] ?? '')) &&
        !(said[k] === 'let' && said[k + 1] === 'go')
      ) {
        stays = true;
        by = said[k]!;
        break;
      }
      if (DEED.test(said[k]!)) break;
    }
    const end = said.findIndex((x, k) => k > i && stop(x)),
      after = said.slice(i + 1, end < 0 ? undefined : end);
    if (
      stays &&
      /^(?:let|lass|lasse|lassen)$/.test(by) &&
      after.slice(0, 2).some((x) => GOES.test(x)) &&
      !after.slice(0, 4).some((x) => STAYS.test(x))
    )
      stays = false;
    for (const [k, x] of after.slice(0, 4).entries()) {
      // "Sell five of my coins, keep the rest": what is kept comes after.
      if (stays || /^(?:and|und|aber|but|then|dann)$/.test(x) || (/^(?:keep|behalte)$/.test(x) && !/^(?:i|ich)$/.test(after[k + 1] ?? '')))
        break;
      if (STAYS.test(x) || (k === 0 && /^(?:open|offen)$/.test(x)) || (/^(?:open|offen|an)$/.test(x) && KEEP.test(after[k - 1] ?? '')))
        stays = true;
      if (DEED.test(x) || COIN.test(x) || TRADE.test(x)) break;
    }
    return [{ kind, stays }];
  });
}
const PIECE =
  /(?<!\p{L})(?:stück(?:chen)?|teil|rest|bisschen|hälfte|piece|part|bit|some|half|slice|portion)(?: (?:von|vom|of|meines|des|my|the))+(?!\p{L})/iu;
/**
 * The coins or the trade: what is to go, by the words beside it. Null: both, or nothing says it. "Four of my twelve spot coins out, the trade stays" are
 * the coins, and so is "sell it, but leave the trade alone".
 */
export function kindSaid(all: readonly Market[], sentence: string, base: string): Kind | null {
  const called = (word: string): string | null => {
      if (!A_NAME.test(word)) return null;
      const m = take(word, all).coins[0]?.ms[0];
      return m ? baseOf(m.id) : null;
    },
    found = mentions(sentence, called, base),
    go = new Set(found.filter((m) => !m.stays).map((m) => m.kind)),
    stay = new Set(found.filter((m) => m.stays).map((m) => m.kind));
  if (go.size === 1) return [...go][0]!;
  if (go.size > 1 || stay.size !== 1) return null;
  // "Keep a small piece of my Bitcoin long, so shut only half": it is that one all the same.
  if (PIECE.test(sentence)) return [...stay][0]!;
  return stay.has('coin') ? 'trade' : 'coin';
}

/** An order that stands, whoever read it: the coins or the trade as the words beside them say, and never all of it where half was said. */
export function asSaid(s: Mine, all: readonly Market[], sentence: string, heard: Heard, strict: (line: string) => Said): Heard {
  if (!heard.wants.length || heard.wants.some((k) => k.is === 'ask')) return heard;
  let changed = false;
  const lines = heard.wants.flatMap((k) => (k.is === 'ask' ? [] : [k.line])),
    wants = heard.wants.map((k): Want => {
      const m = k.is === 'order' ? CLOSES.exec(k.line) : null;
      if (!m) return k;
      const [, head, base, quote, at] = [...m],
        other = quote === 'USDC' ? 'PERP' : 'USDC',
        both = s.coins.some((c) => c.market === `${base!}-USDC`) && s.pos.some((p) => p.market === `${base!}-PERP`);
      if (!both || lines.some((l) => l.startsWith('close ') && l.includes(`${base!}-${other}`))) return k;
      const kind = kindSaid(all, sentence, base!);
      if (!kind || (kind === 'coin') === (quote === 'USDC')) return k;
      const line = `${head!}${base!}-${other}${at!}`,
        said = strict(line);
      if (!said.draft) return k;
      changed = true;
      return { is: 'order', line, said };
    });
  // "Close my five open trades, the coins stay": coins with no trade beside them are not what was meant.
  if (
    lines.length > 1 &&
    lines.some((l) => {
      const m = CLOSES.exec(l);
      return m?.[3] === 'USDC' && !s.pos.some((p) => p.market === `${m[2]!}-PERP`) && kindSaid(all, sentence, m[2]!) === 'trade';
    })
  )
    return { wants: [{ is: 'ask', words: 'Close all of your trades, and keep the coins?', next: ['close everything'] }], sure: 2 };
  if (HALF.test(sentence) && lines.every((l) => /^close \S+$/.test(l)))
    return {
      wants: [{ is: 'ask', words: 'How much of it should go?', next: lines.map((l) => l.replace('close ', 'close 50% ')).slice(0, 1) }],
      sure: 2,
    };
  return changed ? { ...heard, wants } : heard;
}
const CLOSES = /^(close (?:(?:exactly )?[\d.]+%? |\$[\d.]+ )?)([A-Z0-9]+)-(PERP|USDC)((?: at [\d.]+)?)$/;
const HALF = /h(?:ä|ae)lft|halb|(?<!\p{L})(?:half|halve[ds]?|halving)(?!\p{L})/iu,
  PART = w('viertel|quarter|drittel|third|fünftel|fifth|teil|part of|some|etwas|bisschen|bit|portion|chunk'),
  IF = w('if|wenn|falls(?! vorhanden)|when|(?<!at |all at )once(?! and for all)|sobald|until|bis(?! auf)|unless|whenever'),
  LATER = w(
    'tomorrow|morgen(?! früh)|later|später|yesterday|gestern|vorgestern|soon|bald|next week|nächste woche|monday|tuesday|wednesday|thursday|friday|montag|dienstag|mittwoch|donnerstag|freitag|joking|kidding|joke|spaß|scherz|witz|maybe|vielleicht|perhaps|might|says|say(?!,? \\$?\\d)|said|sagt|sagte|told|he|she|wish|would have|hätte|had i|almost|beinahe|trail\\p{L}*|daily|täglich|every (?:day|week|month)|jede[nr]? (?:tag|woche|monat)|should|sollte?|or|oder|thinking about|überlege',
  ),
  NOT = w(
    "not|nicht|nich|net|ned|don[’']?t|doesn[’']?t|isn[’']?t|won[’']?t|can[’']?t|kein\\p{L}*|never|nie|niemals|nix|nothing|neither|weder",
  ),
  /** What is said with a "not" and changes nothing of the order: what somebody thinks, remembers or feels, a price before which nothing is wanted. */
  NOT_MEANT =
    /(?<!\p{L})(?:warum nicht|why not|if you don[’']?t mind|nicht wahr|not before|(?:vorher|früher|eher) nicht|nicht (?:vorher|früher|eher)|not (?:the|my|den|die|das|der|mein\p{L}*) [^.,;!?]{3,30}|nicht (?:the|my|den|die|das|der|mein\p{L}*) [^.,;!?]{3,30}|(?:not|nicht) [\d.,]*\d,? (?:sondern|but)|kein(?:en)? bock mehr|(?:(?:i|you|we|ich|du|wir|he|she|it|es|that|das) )?(?:honestly |really |just |ehrlich gesagt )?(?:don[’']?t|do not|can[’']?t|cannot|never|didn[’']?t) (?:even |really |quite |ever )*(?:remember|know|trust|like|love|care|believe|sleep|understand|see|feel|heard?|tell|stand|watch|take)(?!\p{L})[^.,;!?]{0,25}|(?:trau\p{L}*|vertrau\p{L}*|glaub\p{L}*|gefällt|mag|weiß|versteh\p{L}*) [^.,;!?]{0,20}(?:nicht|nie)(?: mehr)?|(?:nix|nichts) riskieren|nicht (?:riskieren|ungeschützt|ungesichert)(?: lassen)?|(?:wahrscheinlich |wohl |probably |eh |sowieso )?(?:nie|never|nicht) (?:mehr )?(?:geholt|gefüllt|filled|hit|fill|kommen|happen))(?!\p{L})/giu,
  /** Why it is wanted: there is none yet. */
  NONE_YET =
    /(?<!\p{L})(?:(?:immer |still )?(?:noch )?(?:kein\p{L}*|no|without an?y?|ohne(?: einen)?) (?:\p{L}+ )?(?:stopp?|target|ziel)|neither (?:\p{L}+ )?(?:has|have|hat)[^.,;!?]{0,20}|(?:hasn[’']?t|doesn[’']?t have|has no|hat kein\p{L}*)[^.,;!?]{0,20}(?:stopp?|target|ziel|one|einen))(?!\p{L})/giu,
  /** "I don't want to hold it any more", beside the word that sells it. */
  NO_MORE =
    /(?<!\p{L})(?:(?:don[’']?t|do not|no longer) (?:really )?(?:want|need|fancy)[^.,;!?]{0,30}|(?:will|möchte|brauch\p{L}*|mag)[^.,;!?]{0,40}(?:nicht|kein\p{L}*|nimmer) ?(?:mehr|länger)?(?: (?:halten|haben|behalten|besitzen))?)(?!\p{L})/giu,
  UP = w(
    'long|longs|up|rise|rises|rising|higher|hoch|rauf|steigt|steigen|climb\\p{L}*|bull\\p{L}*|buy|kauf\\p{L}*|teurer|pump\\p{L}*|moon\\p{L}*',
  ),
  DOWN = w(
    'short|shorts|shorting|shorte|down|fall|falls|falling|drop|drops|dropping|lower|runter|fällt|fallen|sinkt|sinken|billiger|cheaper|crash\\p{L}*|abschmier\\p{L}*|abstürz\\p{L}*|sink|sinks|dump\\p{L}*|bear\\p{L}*|against|dagegen|gegen|tank\\p{L}*|tiefer|south|bergab|abwärts|abkack\\p{L}*',
  ),
  HAS: readonly (readonly [said: RegExp, line: RegExp])[] = [
    [/(?<!\p{L})(?:stopp?s?|sl|stop[- ]?loss|absicher\p{L}*)(?!\p{L})/iu, / stop /],
    [/(?<!\p{L})(?:targets?|ziel\p{L}*|kursziel|tp|take[- ]?profit|gewinnziel)(?!\p{L})/iu, / target /],
    [/(?<!\p{L})(?:margin|marge|sicherheit|collateral)(?!\p{L})/iu, / margin /],
    [/(?<!\p{L})(?:leverage|lev|\p{L}*hebel\p{L}*|\d+(?:[.,]\d+)?x)(?!\p{L})/iu, / [\d.]+x(?: |$)/],
    [/(?<!\p{L})(?:\p{L}*orders?|auftr(?:ag|ä)\p{L}*|bids?)(?!\p{L})/iu, /(?:^cancel | order to | at [\d.]+)/],
    [/(?<!\p{L})(?:limit)(?!\p{L})/iu, /(?:^cancel | order to | at [\d.]+)/],
    [/(?<!\p{L})(?:cancel\p{L}*|storn\p{L}*)(?!\p{L})/iu, /^cancel /],
    [/(?<!\p{L})(?:flip|umdreh\p{L}*|reverse|turn (?:it|the|my) [^.,;]{0,20}around)(?!\p{L})/iu, /^flip /],
  ];
/** A word that ends something, sells it, or makes less of it. */
const SHUTS = w(
    'clos\\p{L}*|shut\\p{L}*|sell\\p{L}*|sold|exit\\p{L}*|out|off|gone|away|end|ends|ending|over|done|finish(?!ed (?:\\p{L}+ing|my|the))\\p{L}*|dump\\p{L}*|cash\\p{L}*|kill\\p{L}*|cut\\p{L}*|trim\\p{L}*|bin|ditch|drop\\p{L}*|flat\\p{L}*|liquidat\\p{L}*|unwind\\p{L}*|bail\\p{L}*|quit|scrap|lose|rid|take|bank|book|reduc\\p{L}*|lighten\\p{L}*|less|cover|offload\\p{L}*|unload\\p{L}*|let|go|goes|geht|gehen|fliegt|leave|wrap\\p{L}*|pull|axe|zap|stop\\p{L}*|shave|slice|chop|settle|cancel\\p{L}*|nuke|ab|aus|raus\\p{L}*|weg\\p{L}*|zu|zumachen|dicht\\p{L}*|fertig|los\\p{L}*|schlie(?:ß|ss)\\p{L}*|schluss|schluß|verkauf\\p{L}*|beend\\p{L}*|ende|glatt\\p{L}*|platt\\p{L}*|mitnehmen|mitgenommen|reduzier\\p{L}*|verkleiner\\p{L}*|kleiner|weniger|auflös\\p{L}*|abstoßen|stoß\\p{L}*|kill\\p{L}*|kipp\\p{L}*|hau\\p{L}*|schmei(?:ß|ss)\\p{L}*|versilber\\p{L}*|verklopp\\p{L}*|versenk\\p{L}*|abgeben|gib|trenn\\p{L}*|abräumen|räum\\p{L}*|eindecken|deck\\p{L}*|kürz\\p{L}*|runter|sichern|kassier\\p{L}*|nimm|vorbei|genug|enough|loswerden|keep only|only keep|(?:behalte?|halt) nur|swap\\p{L}*|\\p{L}*tausch\\p{L}*|become|turn\\p{L}*|convert\\p{L}*|\\p{L}*wechsel\\p{L}*|\\p{L}*wandel\\p{L}*|switch|\\p{L}*schöpfen|auszahl\\p{L}*|kapp\\p{L}*|umschicht\\p{L}*|realisier\\p{L}*|geld|exitten|closen|gelöst|einstampfen',
  ),
  OF_IT = /(?<![\p{L}\d$.,])\d[\d.,]* of (?!the|my|those|them|these|it)\p{L}/iu;
/** Words that make a "buy" a trade and no coin. */
const LEVERED = w(
  'long|longs|up|rise[sn]?|rising|higher|hoch|steig\\p{L}*|climb\\p{L}*|\\p{L}*hebel\\p{L}*|leverage\\p{L}*|lev|\\d+(?:[.,]\\d+)?x|add|more|another|onto|top up|nachleg\\p{L}*|aufstock\\p{L}*|dazu|drauf',
);
const GIVES = w(
    'sell|close|dump|cancel|exit|scrap|kill|brauch\\p{L}*|verkauf\\p{L}*|schlie(?:ß|ss)\\p{L}*|stornier\\p{L}*|streich\\p{L}*|lösch\\p{L}*|mach|raus|weg|zu|out',
  ),
  /** "The bigger loser of the two": one of them, and which one is worked out elsewhere. */
  ONE_OF = w(
    'bigger|larger|smaller|better|worse|größeren?|kleineren?|besseren?|schlechteren?|either|which(?:ever)?|welche\\p{L}*|between|zwischen',
  );
/** What a sale brings in is what the next one is paid with: said in so many words, or as a swap of one for the other. */
const PAID_WITH = w(
    'proc\\p{L}{3,6}|erl(?:ö|oe)s\\p{L}*|elrös\\p{L}*|verkaufserlös\\p{L}*|money|geld|kohle|cash|gegenwert|what(?:ever)? (?:that |it |this )?(?:comes|came|returns|brings|i get|gets|is left)[^.,;]{0,20}|dafür|davon|damit|daraus|with (?:it|that|them|those)|swap\\p{L}*|switch\\p{L}*|umschicht\\p{L}*|tausch\\p{L}*|umtausch\\p{L}*|become|roll (?:it |them |that )?into|rotate|instead|stattdessen|exchange|convert|trade (?:it|them) for',
  ),
  HALF_OF_IT =
    /(?<!\p{L})(?:half|hälfte|halben?)(?!\p{L})(?:[^.,;!?]{0,12})(?<!\p{L})(?:proc\p{L}{3,6}|erl(?:ö|oe)s\p{L}*|money|geld|cash|it|davon)(?!\p{L})/iu;
/** One is sold and another bought with what it brings: the reader that goes word by word works out how much that is, from the plain words for it. */
function paid(wants: readonly Want[], sentence: string, read: (line: string) => Heard | null): readonly Want[] | null {
  if (wants.length !== 2 || wants.some((k) => k.is !== 'order')) return null;
  const [a, b] = wants.map((k) => (k.is === 'ask' ? '' : k.line)),
    sold = /^close ((?:exactly )?[\d.]+%? )?([A-Z0-9:a-z]+)-(PERP|USDC)$/.exec(a!),
    into = /^(buy|long|short) (\S+)-(PERP|USDC)$/.exec(b!);
  if (!sold || !into || !PAID_WITH.test(sentence)) return null;
  const part = sold[1]?.trim().replace('exactly ', '') ?? 'all',
    from = baseOf(`${sold[2]!}-X`),
    to = baseOf(`${into[2]!}-X`),
    first =
      sold[3] === 'USDC'
        ? `sell ${part.endsWith('%') ? `${part} of` : part} my ${from} coins`
        : part === 'all'
          ? `close my ${from} trade`
          : null;
  if (!first || (HALF_OF_IT.test(sentence) && part !== 'all')) return null;
  const line = `${first} and put ${HALF_OF_IT.test(sentence) ? 'half of ' : ''}the proceeds into ${into[3] === 'USDC' ? `${to} coins` : `a new ${to} ${into[1] === 'short' ? 'short' : 'long'}`}`,
    heard = read(line);
  return heard?.every && heard.wants.length === 2 && heard.wants.every((k) => k.is !== 'ask') ? heard.wants : null;
}
/** "A performance review of eth please": something is closed, and no word of the sentence ends, sells or lessens anything. */
const LISTED = /(?<!\p{L})(?:gib|geb|druck|spuck|liste?|zähl)(?:e|en)? .* (?:aus|auf)(?!\p{L})/iu;
/** "That's it, Schluss für heute": the day is over, and no trade is. */
const DAY_OVER =
  /(?<!\p{L})(?:schluss|feierabend|fertig|genug|done|finished|over|out|off|end|ende)(?: (?:für|for|mit)?)? ?(?:heute|today|tonight|the day|the night|now)(?!\p{L})/giu;
export const deedless = (sentence: string, heard: Heard): boolean =>
  heard.wants.some((k) => k.is !== 'ask' && k.line.startsWith('close ')) &&
  // "Gib mir meine Trades aus": listed, and none of them is closed.
  !SHUTS.test(sentence.replace(LISTED, ' ').replace(DAY_OVER, ' ')) &&
  !/\d|%|prozent|percent/iu.test(sentence) &&
  !HALF.test(sentence) &&
  !PART.test(sentence);
/** The order as it may stand, with the coins or the trade as they were said, or null. */
export function sure(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  heard: Heard,
  strict: (line: string) => Said,
  owns: boolean,
): Heard | null {
  if (!heard.wants.length || heard.wants.some((k) => k.is === 'ask' || (k.is === 'order' && !k.said.draft && !k.open))) return null;
  // The coins or the trade, by the words and by nothing else.
  let wants: Want[] = [];
  for (const k of heard.wants) {
    const m = k.is === 'order' ? CLOSES.exec(k.line) : null;
    if (k.is !== 'order' || !m) {
      wants.push(k);
      continue;
    }
    const base = m[2]!,
      both = s.coins.some((c) => c.market === `${base}-USDC`) && s.pos.some((p) => p.market === `${base}-PERP`),
      kind = kindSaid(all, sentence, base),
      is: Kind = m[3] === 'USDC' ? 'coin' : 'trade',
      twin = heard.wants.some(
        (x) => x !== k && x.is === 'order' && x.line.startsWith('close ') && x.line.includes(`${base}-${is === 'coin' ? 'PERP' : 'USDC'}`),
      );
    if (twin) wants.push(k);
    else if (kind === is || (!both && kind === null)) wants.push(k);
    else if (!both || kind === null) return null;
    else {
      const line = `${m[1]!}${base}-${kind === 'coin' ? 'USDC' : 'PERP'}${m[4]!}`,
        said = strict(line);
      if (!said.draft) return null;
      wants.push({ is: 'order', line, said });
    }
  }
  // "Roll it into real SOL" on the desk is the coin too, and a bare "buy" there is asked about.
  const coins: Want[] = [];
  for (const k of wants) {
    const m = k.is === 'order' ? /^long ((?:exactly )?[\d.$]+ )?([A-Z0-9]+)-PERP(.*)$/.exec(k.line) : null;
    if (k.is !== 'order' || !m || !all.some((x) => x.id === `${m[2]!}-USDC`)) {
      coins.push(k);
      continue;
    }
    const kind = kindSaid(all, sentence, m[2]!);
    if (kind === 'trade' || (kind === null && (owns || LEVERED.test(sentence)))) {
      coins.push(k);
      continue;
    }
    if (kind === null || / (?:stop|target) | [\d.]+x(?: |$)/.test(m[3]!)) return null;
    const line = `buy ${m[1] ?? ''}${m[2]!}-USDC${m[3]!}`,
      said = strict(line);
    if (!said.draft) return null;
    coins.push({ is: 'order', line, said });
  }
  wants = coins;
  const bare = wants.some((k) => k.is === 'order' && /^(?:buy|long|short) \S+(?: [\d.]+x)?(?: stop \S+)?(?: target \S+)?$/.test(k.line));
  // How much of it is for the reader that asks.
  if (bare && wants.length < 2) return null;
  if (bare) {
    const both = paid(wants, sentence, (line) => covered(s, look, all, line, { owns, here: null, strict }));
    if (!both) return null;
    wants = [...both];
  }
  const lines = wants.flatMap((k) => (k.is === 'ask' ? [] : [k.line])),
    some = (x: RegExp): boolean => lines.some((l) => x.test(l)),
    shuts = lines.length > 0 && lines.every((l) => /^(?:close|cancel) /.test(l)) && GIVES.test(sentence),
    plain = sentence.replace(NOT_MEANT, ' ').replace(NONE_YET, some(/ (?:stop|target) [\d.e]/) ? ' ' : '$&'),
    text = shuts ? plain.replace(NO_MORE, ' ') : plain;
  if (LATER.test(text) || NOT.test(text)) return null;
  if (IF.test(sentence) && !some(/ at [\d.]+|^if |^tell me | stop | target /)) return null;
  if (HAS.some(([said, line]) => said.test(sentence) && !some(line))) return null;
  if ((HALF.test(sentence) || PART.test(sentence)) && !some(/\d%|exactly 0\.5|\$/)) return null;
  if (lines.length > 1 && lines.every((l) => l.startsWith('close ')) && ONE_OF.test(sentence)) return null;
  // Every market that was said is in the order. "Everything except" and "all shorts" are the ones they stand for, and then all of them were said.
  const spoken = take(sentence, all),
    names = spoken.coins.map((c) => new Set(c.ms.map((m) => baseOf(m.id)))),
    inLine = (l: string): string[] =>
      l
        .split(/[ ,]+/)
        .filter((x) => /-(?:PERP|USDC)$/.test(x))
        .map(baseOf),
    group = lines.flatMap((l) => {
      const m = /^close (?:[\d.]+% (?:of )?)?(everything|all longs|all shorts)(?: except (.*))?$/.exec(l);
      if (!m) return [];
      const out = inLine(m[2] ?? '');
      return s.pos
        .filter((p) => (m[1] === 'everything' || (p.dir === 1) === (m[1] === 'all longs')) && !out.includes(baseOf(p.market)))
        .map((p) => baseOf(p.market));
    }),
    there = new Set([
      ...lines.flatMap(inLine),
      ...group,
      ...lines.flatMap(
        (l) => /^(?:move|size) (\S+) order/.exec(l)?.[1]?.toUpperCase() ?? /^tell me when (\S+)/.exec(l)?.[1]?.toUpperCase() ?? [],
      ),
    ]);
  if (spoken.unlisted.length) return null;
  if (!lines.includes('cancel all') && names.some((n) => ![...n].some((b) => there.has(b)))) return null;
  const called = group.filter((b) => names.some((n) => n.has(b)));
  if (called.length && called.length !== group.length) return null;
  // Up or down, by a word for it.
  for (const l of lines) {
    if (l.startsWith('long ') && DOWN.test(text) && !UP.test(text)) return null;
    if (l.startsWith('short ') && (!DOWN.test(text) || /against my/i.test(text))) return null;
    if (/^close all (?:longs|shorts)/.test(l) && /longs/i.test(text) && /shorts/i.test(text)) return null;
  }
  // "Just finished mopping up the café": nothing in it closes anything.
  if (deedless(sentence, heard)) return null;
  // "Pocket money for him, 5 of doge": five of them, or five dollars.
  if (some(/^(?:buy|long|short) exactly /) && OF_IT.test(sentence)) return null;
  // "Dogecoin for 9": nine dollars, or nine of them? "A target at plus 80 dollars" is what it makes, and no price.
  if (some(/^(?:buy|long|short) exactly /) && /(?<!\p{L})(?:für|for|um) \d[\d.,]*(?=[\s,.!]*(?:$|[,.!]))/iu.test(sentence)) return null;
  if (
    some(/ target [\d.]+$/) &&
    /(?<!\p{L})(?:plus|gewinn von|profit of|up)(?: (?:von|of|bei))? \$?\d[\d.,]* ?(?:\$|dollars?|bucks|usd)?/iu.test(sentence) &&
    !/%|percent|prozent/i.test(sentence)
  )
    return null;
  const last: Heard = { ...heard, wants };
  return unplaced(s, look, all, sentence, last, strict) ? null : last;
}
