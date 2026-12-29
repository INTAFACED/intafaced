/**
 * An order held against the words that make it another one, whoever read it: "the sells can stay" beside orders that all go, "coins" where trades would close,
 * "twice the leverage" of a trade that has five, thirty changed to twenty where a second order would stand beside the first. Where the account says which is
 * meant, the order is put right. Where only they can say, they are asked.
 */
import { patterned } from './patterns';
import type { Market, Said } from '../../plug';
import type { Heard, Want } from '../../plug/heard';
import { against, lastOnly } from './cover-against';
import { counter } from './cover-counter';
import { NAMES } from './cover-lists';
import { said as basesIn } from './cover-pick';
import { compileSpokenNumbers } from './numbers-spoken';
import { abs, mul, parse, text, ZERO, type Look, type Mine } from './seen';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  plain = (figure: string): string => figure.replace(/,(?=\d{3})/g, '').replace(',', '.');
const STAYING = w(
    'keep\\p{L}*|leave|leaving|except|besides|apart from|other than|but not|retain\\p{L}*|stays?|remain\\p{L}*|außer|ausser|bis auf|bleib\\p{L}*|lass\\p{L}*|behalt\\p{L}*|nicht',
  ),
  A_SIDE = w(
    'buy|buys|buying|bids?|sell|sells|selling|sell-side|buy-side|asks?|kauf|käufe|verkauf|verkäufe|kauf(?:order|auftr|limit)\\p{L}*|verkaufs?(?:order|auftr|limit)\\p{L}*',
  ),
  COINS = w('coins?|münzen?|tokens?'),
  A_TRADE = w(
    '\\p{L}*trades?|positions?|\\p{L}*position(?:en)?|posis?|longs?|shorts?|bets?|wetten?|leveraged?|gehebelt\\p{L}*|\\p{L}*hebel\\p{L}*|perps?|futures?|everything|alles',
  ),
  DOUBLE =
    /(?<!\p{L})(?:(?:twice|double) (?:the|my|its|that|den|the current) (?:leverage|lev|hebel)|(?:double|verdopp\p{L}*) (?:[\p{L}&]+[- ]){0,4}?(?:leverage|lev|hebel)|(?:den |mein\p{L}* )?(?:hebel|leverage)(?: [\p{L}&]+){0,5} (?:verdoppel\p{L}*|double[ds]?)|(?:den |the )doppelten hebel)(?!\p{L})/iu,
  AT_DOUBLE = w('double(?:d)?(?: leverage)?|twice|twofold|doppelt\\p{L}*|zweifach\\p{L}*'),
  HAS_ONE = w(
    'existing|current|bestehend\\p{L}*|vorhanden\\p{L}*|(?:that|which|who|die) (?:already |schon |bereits )?(?:have|has|got|haben)(?: (?:already|schon|bereits))?(?: (?:one|a stop|einen))?(?: haben)?|(?:schon|already|bereits) (?:one|einen|eine[nrs]?|a stop|stehen|da sind|set|gesetzt)[^.,;!?]{0,20}',
  ),
  /** Which one is meant by it, their account doesn't say. */
  NOT_SAID = w('second|third|zweite[nrms]?|dritte[nrms]?|safe|safer|safest|risky|riskiest|sichere[nrms]?|sicherste[nrms]?|riskante\\p{L}*'),
  A_KIND = w(
    'profit\\p{L}*|gewinn\\p{L}*|verlust\\p{L}*|losing|loser|winning|winner|red|green|plus|minus|biggest|smallest|größt\\p{L}*|kleinst\\p{L}*',
  ),
  LET_BE = w(
    '(?:closing|close|schließ\\p{L}*|mach\\p{L}*|shutting) (?:the |my |die |diese |das )?(?:app|laptop|phone|handy|rechner|computer)(?: (?:now|jetzt|mal|für heute|heute|gleich|for today|for the day|for now|erst ?mal))*(?: (?:zu|down|weg|aus|off))?|lass\\p{L}* [^.;!?]{0,40}(?:einfach |weiter ?)(?:laufen|stehen|offen)|(?:nichts|nix) (?:überstürzen|machen|tun|ändern)|no rush|(?:nothing|not) to rush|let (?:it|them|everything|my \\p{L}+) (?:just )?(?:run|ride|be)|leave (?:it|them|everything) (?:be|alone|as)',
  ),
  SHUTS = w(
    'close[sd]?|closing|exit|sell|dump|kill|schließ\\p{L}*|schliess\\p{L}*|verkauf\\p{L}*|beend\\p{L}*|raus|weg|zu|dicht|out|shut|cash|glattstell\\p{L}*|cut|half|hälfte|halb\\p{L}*',
  ),
  ORDER = w(
    '\\p{L}*orders?|\\p{L}*auftr(?:ag|äge)\\p{L}*|\\p{L}*limits?|bids?|gebot\\p{L}*|waiting|wartend\\p{L}*|pending|resting|offers?',
  ),
  /** "The Bitcoin buy", "beim Solana-Verkauf": an order that is there. */
  THE_BUY = patterned(
    `(?<!\\p{L})(?:the|my|mein\\p{L}*|de[nmr]|beim|die) (?:\\p{L}+ )?${NAMES}[- ](?:buy|sell|sale|kauf|verkauf)(?!\\p{L})`,
    'iu',
  ),
  MOVES = w(
    'move|shift|change|adjust|amend|update|edit|resize|bump|push|lift|drop|lower|raise|bring|pull|put|make|cut|reduce|increase|trim|grow|verschieb\\p{L}*|versetz\\p{L}*|änder\\p{L}*|anpass\\p{L}*|passe?|schieb\\p{L}*|setz\\p{L}*|zieh\\p{L}*|heb\\p{L}*|senk\\p{L}*|mach\\p{L}*|instead|statt|lieber|rather|only|nur|just|reicht|reichen|enough|down|up|runter|hoch|rauf|to|auf',
  ),
  DOLLARS = /\$|(?<!\p{L})(?:dollars?|bucks|usdc?|worth|für|for|wert)(?!\p{L})/iu,
  INSTEAD = w('instead|statt|anstatt|rather|not|nicht'),
  TOP_LEVERAGE =
    /(?<!\p{L})(?:stärkst|höchst|größt|dickst|fettest|krassest|heftigst|verrücktest|fattest|wildest|heaviest|most|highest|biggest|craziest|largest)\p{L}* (?:hebel|leverage|leveraged)|am (?:stärksten|höchsten) gehebelt/iu,
  /** All of them, but only the ones that are so. */
  THAT_ARE =
    /(?<!\p{L})(?:all|everything|anything|alles|alle|every(?: trade| position)?)(?: (?:trades|positions|positionen))?,? (?:that(?:[’']?s)?|which|was|die|thats) (?:is |are |ist |sind |gerade |currently )*(?<k>[\p{L}]+)/iu,
  /** How much of the margin: a figure that is no share of the price. */
  OF_MARGIN = /(?<n>\d+(?:[.,]\d+)?) ?(?:%|percent|prozent)[^.,;!?\d]{0,24}(?:margin|marge|sicherheit|collateral|einsatz|stake)(?!\p{L})/iu,
  DOLLARS_SAID = /\$ ?(?<a>\d[\d.,]*\d|\d)|(?<b>\d[\d.,]*\d|\d) ?(?:\$|dollars?|bucks)(?!\p{L})/iu,
  MADE_OR_LOST =
    /(?:\$ ?(?<a>\d[\d.,]*\d|\d)|(?<b>\d[\d.,]*\d|\d) ?(?:\$|dollars?|bucks)) (?:im |in |of )?(?:plus|minus|gewinn|profit|gains?|loss|verlust|up|down)(?!\p{L})/giu,
  TURNED = w(
    '(?:kehr|dreh|wend)\\p{L}* [^.,;]{0,40} um|(?:auf|to|into|zu) (?:a |an |einem? )?(?:long|short) (?:um|round|around)|(?:flip|reverse|umdreh|umkehr)\\p{L}*|turn [^.,;]{0,30}(?:around|round|(?:in)?to (?:a )?(?:long|short))',
  ),
  AWAY = w(
    'remove|cancel|delete|drop|kill|scrap|scratch|lose|no|without|off|clear|ohne|weg|raus|streich\\p{L}*|lösch\\p{L}*|entfern\\p{L}*|kein\\p{L}*|nimm|take|instead|statt',
  ),
  OF_THE_TRADE = patterned(
    `\\d (?:coins? |units? |münzen |stück )?(?:of|from|off|von|aus|vom) (?:my |the |meine[mnr] |dem )?${NAMES}[- ](?:long|short|trade|position)(?!\\p{L})`,
    'iu',
  ),
  NEW_ONE = w(
    '(?:an?|einen?|ne|nen|another|new|neue[nrs]?|eine neue) (?:\\p{L}+ )?(?:(?:buy|sell|limit)[- ]?(?:limit|order|buy|sell)?(?: order)?|kauflimit|verkaufslimit|kauf(?:order|auftrag)|verkaufs?(?:order|auftrag)|order|auftrag)',
  ),
  BUYS = w('kauflimit|kauforder|kaufauftrag|buy limit|limit buy|buy order'),
  SELLS = w('verkaufslimit|verkaufs?order|verkaufs?auftrag|sell limit|limit sell|sell order'),
  NEVER_SAID = /^(?:buy|long|short) (?:exactly [\d.]+ )?(\S+)|^(\S+) [\d.]+x$/;

export function held(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  wants: readonly Want[],
  strict: (line: string) => Said,
): Heard | null {
  const ask = (words: string, next: readonly string[] = []): Heard => ({ wants: [{ is: 'ask', words, next }], sure: 2 }),
    order = (line: string): Want => ({ is: 'order', line, said: strict(line) }),
    lines = wants.flatMap((k) => (k.is === 'ask' ? [] : [k.line]));
  // "Move my waiting order up", and none is.
  if (
    !s.orders.length &&
    !s.ordersUnread &&
    wants.length === 1 &&
    wants[0]!.is === 'ask' &&
    /^Which (?:market|one)\?$/.test(wants[0]!.words) &&
    w(
      '(?:my|the|mein\\p{L}*|die|den|der) (?:waiting|open|pending|resting|wartende[nrs]?|offene[nrs]?) (?:\\p{L}+ )?(?:orders?|auftrag|aufträge)',
    ).test(sentence)
  )
    return ask('No order is waiting.');
  // "Both buys off, the sell may stay": beside a question too, not all of them go.
  if (lines.includes('cancel all') && lines.length < wants.length && s.orders.length > 1 && STAYING.test(sentence))
    return ask(
      'Which order?',
      s.orders.slice(0, 4).map((o) => `cancel ${o.market}`),
    );
  if (!lines.length || lines.length !== wants.length) return null;
  const one = lines.length === 1 ? lines[0]! : null,
    named = patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'iu').test(sentence),
    spoken = basesIn(sentence, all),
    which = (): Heard =>
      ask(
        'Which order?',
        s.orders.slice(0, 4).map((o) => `cancel ${o.market}`),
      );
  // "The sells can stay", "all but the Bitcoin one": then not all of them go.
  if (one === 'cancel all' && spoken.size) {
    const bases = s.orders.map((o) => all.find((m) => m.id === o.market)?.base ?? '');
    // "Cancel all orders on Solana": those, and no others.
    if (!bases.some((b) => spoken.has(b))) return ask(`No order is waiting in ${[...spoken].join(' or ')}.`);
    if (!bases.every((b) => spoken.has(b))) return which();
  }
  if (lines.includes('cancel all') && s.orders.length > 1) {
    const sides = new Set(s.orders.map((o) => o.side)),
      buys = /(?<!\p{L})(?:buy|bid|kauf|käuf)/iu.test(sentence),
      sells = /(?<!\p{L})(?:sell|ask|verkauf|verkäuf)/iu.test(sentence),
      every =
        /(?<!\p{L})(?:all|alle)(?: (?:my|meine|the|of (?:my|the)))? (?:two|three|four|zwei|drei|vier|wartenden|waiting|orders)(?!\p{L})/iu.test(
          sentence,
        ),
      // All of them are on the side that was said: then all of them it is.
      said = sides.size === 1 && !sides.has(undefined) && buys !== sells && sides.has(buys ? 'buy' : 'sell');
    if (
      lines.some((l) => l !== 'cancel all' && l.startsWith('cancel ')) ||
      (STAYING.test(sentence) && !/^\W*(?:please )?(?:lass|leave no)/iu.test(sentence)) ||
      (lines.length === 1 && A_SIDE.test(sentence) && !said && !every)
    )
      return which();
  }
  // "Turn it round and take the leverage down": the first half of it isn't lost.
  if (TURNED.test(sentence) && !lines.some((l) => /^(?:flip|long|short|close|buy) /.test(l)))
    return ask('Turn it round? Say that one alone first.');
  // "Trade and order, both gone", and only one of them would go.
  if (
    one &&
    spoken.size === 1 &&
    w('both|beides|beide[nr]?').test(sentence) &&
    !w('only|nur|just').test(sentence) &&
    /^(?:close (?:[\d.]+% )?\S+|cancel \S+)$/.test(one)
  ) {
    const [b] = [...spoken],
      there = [
        ...s.pos.filter((p) => baseOf(p.market) === b).map((p) => `close ${p.market}`),
        ...s.coins.filter((c) => baseOf(c.market) === b).map((c) => `close ${c.market}`),
        ...s.orders.filter((o) => baseOf(o.market) === b).map((o) => `cancel ${o.market}`),
      ];
    if (there.length > 1) return ask('Which two?', there.slice(0, 4));
  }
  // "The one with the most leverage" is worked out, and never guessed.
  if (one && !named && TOP_LEVERAGE.test(sentence) && /^close (?:[\d.]+% )?\S+-PERP$/.test(one)) {
    const by = [...s.pos].sort((a, b) => (a.lev > b.lev ? -1 : a.lev < b.lev ? 1 : 0)),
      top = by[0];
    if (!top || by[1]?.lev === top.lev) return ask('Which one?');
    if (!one.endsWith(` ${top.market}`)) return ask('Which one?', [one.replace(/\S+$/, top.market)]);
  }
  // "All that is earning" are not all of them.
  const are = lines.includes('close everything') && THAT_ARE.exec(sentence)?.groups!['k'];
  if (are && !/^(?:open|offen|left|there|da|mine|running|run|läuft|i|ich)$/iu.test(are))
    return ask(
      'Which ones?',
      s.pos.slice(0, 4).map((p) => `close ${p.market}`),
    );
  // "Against my better judgement" says nothing of up or down.
  if (
    one &&
    one.startsWith('short ') &&
    /against (?:my|all|the) (?:better|odds|advice)/iu.test(sentence) &&
    !w('short\\p{L}*|falls?|drops?|down|sinks?|lower').test(sentence)
  )
    return ask('Up or down?', [one.replace(/^short/, 'long'), one]);
  // "All my coins", and trades would close.
  if (
    COINS.test(sentence) &&
    !A_TRADE.test(sentence) &&
    s.coins.length > 0 &&
    lines.some((l) => /^close (?:[\d.]+% (?:of )?)?(?:everything|all longs|all shorts)/.test(l))
  )
    return ask('Your coins, or your trades?');
  // "I'm just letting them run": nothing closes by that.
  if (lines.every((l) => l.startsWith('close ')) && LET_BE.test(sentence) && !SHUTS.test(sentence.replace(LET_BE, ' ')))
    return { wants: [], sure: 0 };
  // "The second trade", "the safe one": which one that is, only they know.
  if (one && !named && s.pos.length > 0 && /^close \S+-PERP$/.test(one) && NOT_SAID.test(sentence) && !A_KIND.test(sentence))
    return ask(
      'Which one?',
      s.pos.slice(0, 4).map((p) => `close ${p.market}`),
    );
  // "Sell LINK, treinta Stück": a number it can't read is not all of them.
  if (
    one &&
    /^close \S+$/.test(one) &&
    w('stück|units?|pieces?').test(sentence) &&
    !w('all|alle|alles|every|each|jede\\p{L}*|komplett\\p{L}*').test(sentence)
  )
    return ask('How many?');
  // "0.003 out", by somebody with just as many coins, and more than that in the trade.
  const part = one && /^close exactly ([\d.]+) (\S+)-PERP$/.exec(one);
  if (part && !A_TRADE.test(sentence)) {
    const size = s.pos.find((p) => p.market === `${part[2]!}-PERP`)?.size;
    if (s.coins.some((c) => c.market === `${part[2]!}-USDC` && c.amount === parse(part[1]!)) && size !== parse(part[1]!))
      return ask(
        `Your ${part[2]!} coins or the ${part[2]!} trade?`,
        ['USDC', 'PERP'].map((q) => `close exactly ${part[1]!} ${part[2]!}-${q}`),
      );
  }
  // "Two sells, six at 70 and six at 80", and a third part that goes at once.
  for (const l of lines) {
    const now = /^close (?:exactly |\$)?(?:[\d.]+%? )?(\S+)$/.exec(l)?.[1];
    if (now && lines.filter((x) => x.startsWith('close ') && x.includes(`${now} at `)).length > 1) {
      const steps = lines.filter((x) => x !== l);
      if (w('now|jetzt|sofort|right away|immediately|market|rest|gleich').test(sentence)) break;
      return steps.length === lines.length - 1 && steps.every((x) => /^close exactly [\d.]+ \S+ at [\d.]+$/.test(x))
        ? { wants: steps.map(order), sure: 2 }
        : ask('How much of it at which price?');
    }
  }
  // A market nobody spoke of beside one that was: "at double leverage, buy one barrel" sets nothing on Bitcoin.
  if (spoken.size && lines.length > 1) {
    const rest = lines.filter((l) => {
      const m = NEVER_SAID.exec(l),
        b = m && baseOf(m[1] ?? m[2]!);
      return !b || spoken.has(b);
    });
    if (rest.length < lines.length) return ask('Which market?');
  }
  const lev = lines.map((l) => /^(\S+) 2x$/.exec(l)).find(Boolean),
    pos = lev && s.pos.find((p) => p.market === lev[1]);
  if (pos && !/(?<![\d.,])2 ?(?:x|times|mal|[- ]?fach)|two times|zwei ?mal/iu.test(sentence) && AT_DOUBLE.test(sentence)) {
    const twice = `${pos.market} ${text(2n * pos.lev)}x`;
    // "Twice the leverage" of a trade is twice what it has.
    if (DOUBLE.test(sentence)) return { wants: wants.map((k) => (k.is !== 'ask' && k.line === lev[0] ? order(twice) : k)), sure: 2 };
    if (pos.lev !== parse('1')) return ask(`2×, or twice the ${text(pos.lev)}× it has?`, [lev[0], twice]);
  }
  // "Existing stops to entry": only on those that have one.
  if (lines.length > 1 && HAS_ONE.test(sentence)) {
    const kinds = ['stop', 'target'] as const;
    for (const is of kinds)
      if (lines.every((l) => l.includes(` ${is} `))) {
        const has = wants.filter((k) => k.is !== 'ask' && s.pos.some((p) => k.line.startsWith(`${p.market} `) && p[is] !== null));
        if (has.length && has.length < wants.length) return { wants: has, sure: 2 };
      }
  }
  const figured = compileSpokenNumbers(sentence),
    speaks = against(s, look, all, sentence, figured, lines) ?? counter(s, look, all, sentence, figured, lines);
  if (speaks) return ask(speaks.words, speaks.next);
  const last = lastOnly(lines, sentence);
  if (last.length < lines.length) return { wants: wants.filter((k) => k.is === 'ask' || last.includes(k.line)), sure: 2 };
  // "Out of the stake in my Ether trade I want 100 dollars back": margin, and no part of the trade.
  const cut = one && /^close (?:exactly |\$)?[\d.]+%? (\S+-PERP)$/.exec(one),
    back = cut && DOLLARS_SAID.exec(figured)?.groups;
  if (back && w('margin|marge|einsatz(?:es)?|sicherheit|collateral|stake').test(sentence) && w('back|zurück|out|raus|frei').test(sentence))
    return { wants: [order(`remove $${plain((back['a'] ?? back['b'])!)} margin from ${cut[1]!}`)], sure: 2 };
  // "Take it at 60 dollars plus": what it makes, and no price.
  for (const m of figured.matchAll(MADE_OR_LOST)) {
    const n = plain((m.groups!['a'] ?? m.groups!['b'])!);
    if (lines.some((l) => patterned(`(?: stop| target| at) ${n.replace('.', '\\.')}(?: |$)`).test(l)))
      return ask(`${n}: is that the price, or what it makes or loses?`);
  }
  // "Thirty percent on my margin" is not thirty percent of the price.
  const much = OF_MARGIN.exec(figured)?.groups!['n'];
  if (much)
    for (const l of lines) {
      const m = /^(\S+-PERP) (?:stop|target) ([\d.]+)$/.exec(l),
        p = m && s.pos.find((x) => x.market === m[1]),
        now = m ? look.mark(m[1]!) : null;
      if (!m || !p || now === null || p.lev <= parse('1')) continue;
      const n = parse(much.replace(',', '.')),
        far = (from: bigint): boolean => abs(abs(parse(m[2]!) - from) * 100n - mul(from, n)) * 10n < from * 3n;
      if (far(now) || far(p.cost)) return ask(`${text(n)}% of the price, or of your margin?`);
    }
  // "Ziel bei plus 70": a stop or a target that was named with its figure isn't taken away.
  for (const l of lines) {
    const off = /(?<!\S)no (stop|target)(?!\S)/.exec(l)?.[1];
    if (
      off &&
      patterned(
        `(?<!\\p{L})${off === 'stop' ? 'stopp?' : '(?:target|ziel|take profit)'}[^.,;!?\\d]{0,20} (?:at|to|bei|auf|of) (?:\\p{L}+ )?[$+-]?\\d`,
        'iu',
      ).test(figured) &&
      !AWAY.test(sentence)
    )
      return ask(`Where should the ${off} go?`);
  }
  // "0.002 of my Bitcoin long" are no coins.
  const coinGone = lines.map((l) => /^close (?:exactly |\$)?(?:[\d.]+%? )?(\S+)-USDC(?= |$)/.exec(l)?.[1]).find(Boolean);
  if (
    coinGone &&
    s.pos.some((p) => baseOf(p.market) === coinGone) &&
    OF_THE_TRADE.test(sentence) &&
    spoken.size === 1 &&
    !w('spot|real|actual|physical|echte\\p{L}*').test(sentence) &&
    !lines.some((l) => patterned(`^(?:close|flip) (?:.* )?(?:\\S+:)?${coinGone}-PERP`).test(l))
  )
    return ask(`Your ${coinGone} coins or the ${coinGone} trade?`);
  // An order that waits is changed only where one is spoken of. "Sell SOL at 66" is a new one.
  const waits = lines.map((l) => /^(?:move|size) (\S+) order to ([\d.]+)(?: for \$([\d.]+))?$/.exec(l)).find(Boolean);
  // "Mach mir ein Kauflimit …" is a new one, and one that sells is no purchase.
  const theirs = waits && s.orders.find((x) => baseOf(x.market).toLowerCase() === baseOf(waits[1]!).toLowerCase());
  if (
    waits &&
    (NEW_ONE.test(sentence) ||
      (lines.length === 1 && theirs?.side === 'sell' && BUYS.test(sentence) && !SELLS.test(sentence)) ||
      (lines.length === 1 && theirs?.side === 'buy' && SELLS.test(sentence) && !BUYS.test(sentence)))
  )
    return ask('Change the order that waits, or place a new one?');
  if (
    waits &&
    !ORDER.test(sentence) &&
    !THE_BUY.test(sentence) &&
    (!MOVES.test(sentence) || w('buy|sell|kauf\\p{L}*|verkauf\\p{L}*').test(sentence))
  )
    return ask('Change the order that waits, or place a new one?');
  if (waits?.[3] && !DOLLARS.test(sentence)) {
    const said = parse(waits[3]),
      o = s.orders.find((x) => baseOf(x.market).toLowerCase() === waits[1]!.toLowerCase());
    if (o?.size) {
      const size = parse(o.size),
        near = (a: bigint, b: bigint): boolean => a > ZERO && b > ZERO && a * 5n >= b && b * 5n >= a,
        worth = o.price ? mul(size, parse(o.price)) : ZERO,
        units = `size ${waits[1]!} order to ${text(said)}`;
      if (near(said, size) && !near(said, worth))
        return { wants: wants.map((k) => (k.is !== 'ask' && k.line === waits[0] ? order(units) : k)), sure: 2 };
      return ask(`${text(said)} ${waits[1]!.toUpperCase()}, or $${text(said)} of it?`, [units, waits[0]]);
    }
  }
  // "Only twenty now, not thirty", where an order for thirty waits.
  const opened = lines.map((l) => /^(?:buy|long|short) (?:exactly [\d.]+ )?(\S+)/.exec(l)?.[1]).find(Boolean);
  if (opened && INSTEAD.test(sentence)) {
    const figs = [...sentence.matchAll(/(?<![\d.,$])\d[\d.,]*\d|(?<![\d.,$])\d/g)].map((m) =>
        m[0].replace(/,(?=\d{3})/g, '').replace(',', '.'),
      ),
      o = s.orders.find(
        (x) => baseOf(x.market) === baseOf(opened) && x.size && figs.some((f) => /^\d+(?:\.\d+)?$/.test(f) && parse(f) === parse(x.size!)),
      );
    if (o) {
      const other = figs.filter((f) => /^\d+(?:\.\d+)?$/.test(f) && parse(f) !== parse(o.size!));
      return ask(
        'Change the order that waits, or place a new one?',
        other.length === 1 ? [`size ${baseOf(o.market).toLowerCase()} order to ${other[0]!}`] : [],
      );
    }
  }
  return null;
}
