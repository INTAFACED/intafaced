/**
 * More of what an order may never do against its own words: the trade closed where the coins were said, more bought where one was to be changed, turned
 * round where nothing turns, a percent of their own money taken for one of the price. Each finds one contradiction, and then it is asked.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import type { Against } from './cover-against';
import { doubt } from './cover-doubt';
import { NAMES } from './cover-lists';
import { said as basesIn } from './cover-pick';
import { kindSaid } from './cover-sure';
import { div, parse, text, ZERO, type Amount, type Look, type Mine } from './seen';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  plain = (x: string): string => x.replace(/,(?=\d{3})/g, '').replace(',', '.'),
  FIG = '\\d[\\d.,]*\\d|\\d',
  abs = (a: Amount): Amount => (a < ZERO ? -a : a);
const TURNS = w('gegenrichtung|flip\\p{L}*|revers\\p{L}*|turn\\p{L}*|\\p{L}*dreh\\p{L}*|\\p{L}*kehr\\p{L}*|richtung|switch\\p{L}*|around|round|opposite|invert\\p{L}*|other (?:way|side|direction)|ander(?:e|en|s) (?:seite|richtung|herum|rum)|andersr?um|gegenteil|gegenseite|instead|stattdessen|statt|wend\\p{L}*|wechs\\p{L}*|chang\\p{L}*|swap\\p{L}*|one[- ]?eighty|180|long|short'), // prettier-ignore
  INTO = w(
    '(?:turn|swap|convert|change|mach|tausch|wechsel|wandel)\\p{L}*[^.,;!?]{0,40} (?:into|in|gegen|for) [^.,;!?]{0,24}(?:coins?|cash|dollars?|money|geld|bargeld|münzen|spot)',
  ),
  EITHER_OF = patterned(
    `(?<![\\p{L}\\d])(?<a>${NAMES}) (?:or|oder|or maybe|oder vielleicht|oder doch) (?<b>${NAMES})(?![\\p{L}\\d])`,
    'iu',
  ),
  EITHER_WAY = w(
    '(?:up|long|rauf|hoch|higher|steigend) (?:or|oder) (?:down|short|runter|lower|fallend)|(?:down|short|runter) (?:or|oder) (?:up|long|rauf|hoch)|(?:direction|richtung|way) (?:is )?(?:egal|(?:doesn[’\x27]?t|does not) matter|whatever)|either way|(?:egal|whichever|no matter) (?:which|welche) (?:way|direction|richtung)|short\\p{L}*[^.;!?]{0,20} (?:or|oder) (?:buy|kauf)\\p{L}*',
  ),
  AFTER_ALL = w('no|nee|nein|actually|doch|wait|warte|i mean|ich meine|make it|lieber|rather|yes|ja'),
  THE_ONE = w(
    '(?:highest|biggest|largest|steepest|oldest|newest|smallest|lowest|worst|best|höchste[nrms]?|größte[nrms]?|älteste[nrms]?|neueste[nrms]?|kleinste[nrms]?|niedrigste[nrms]?|schlechteste[nrms]?|beste[nrms]?)(?! \\p{L}+s(?!\\p{L}))|whichever|whatever one',
  ),
  ON_THE_STOP = w('(?:on|to|onto|auf|an|zum|beim) (?:the|my|den|meinen|dem|meinem)? ?(?:\\p{L}+[- ]){0,2}stopp?(?:[- ]?loss)?'),
  SOME = w('some|a few|a couple|a bit|ein paar|einige|ein bisschen|etwas|ein wenig|ein teil|part of'),
  TO_CASH = w('(?:back )?(?:to|into|in|zu) (?:cash|money|dollars|geld|bargeld)|coins back|münzen zurück'),
  COINS = w('coins?|münzen?|tokens?|spot|stash|real|actual|echte[nrsm]?'),
  /** "By three coins", "6 coins of it": how many, and not whose. */
  SO_MANY = /(?<![\p{L}\d.,])\d[\d.,]* (?:coins?|münzen|tokens?)(?!\p{L})/giu,
  A_TRADE = w('\\p{L}*trades?|positions?|\\p{L}*position(?:en)?|longs?|shorts?|bets?|\\p{L}*wetten?|leveraged?|\\p{L}*hebel\\p{L}*'),
  PART_OF_MINE = /(?<![\d.,])\d[\d.,]* (?:\p{L}+ )?(?:of|von|aus) (?:my|mein\p{L}*)(?!\p{L})/iu,
  BUYS = w(
    'buy\\p{L}*|add|more|another|kauf\\p{L}*|nachkauf\\p{L}*|get|grab|hol\\p{L}*|top up|put|with|mit|proceeds|erlös\\p{L}*|long|short',
  ),
  OTHER_SIDE = w('gegenseite|(?:the )?other side|(?:the )?opposite (?:side|way|direction)|andere (?:seite|richtung)|gegenrichtung'),
  CANCELS = w('cancel\\p{L}*|storn\\p{L}*|scrap'),
  CLOSES = w('clos(?:e|ing)|sell|exit|schlie(?:ß|ss)\\p{L}*|verkauf\\p{L}*'),
  AN_ORDER = w('orders?|\\p{L}*auftr\\p{L}*|waiting|pending|resting|wartende\\p{L}*'),
  WAITS = w('waiting|pending|resting|wartende\\p{L}*'),
  MARGIN = '(?:margin|marge|collateral|sicherheit|einsatz)',
  OF_MARGIN = patterned(`(?<n>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent)[^.,;!?\\d]{0,24}(?<!\\p{L})${MARGIN}(?!\\p{L})`, 'giu'),
  MARGIN_MORE = patterned(
    `(?<!\\p{L})${MARGIN} ?(?:[-–−+]|plus|minus|up|down|by|um|to|auf) ?\\$?(?<n>${FIG})|[-–−+] ?\\$?(?<m>${FIG}) (?:of )?${MARGIN}`,
    'iu',
  ),
  /** "Once it has made 80 dollars", "80 Dollar verdient", "36 up": money made or lost, and no price. */
  MADE = patterned(
    `(?<!\\p{L})(?:made|makes?|earned|earns?|won|gained|lost|loses?|up|down|plus|minus|gewinn|verlust|profit|loss)(?: (?:of|by|von|um|over|at least|über))? \\$?(?<a>${FIG})(?! ?(?:%|percent|prozent))|(?<![\\d.,])\\$?(?<b>${FIG})(?: ?(?:\\$|dollars?|bucks|usdc?))?(?: (?:im|in|of|an))? (?:up|down|plus|minus|verdient|gewonnen|gemacht|verloren|gewinn|verlust|profit|loss|to the good|in the green|in the red)(?!\\p{L})`,
    'giu',
  ),
  BARE =
    /(?<!\p{L})(?:buy|take|get|grab|kauf(?:e|en)?|hol(?:e|en)?|nimm|nehme?)(?: me| mir)? (?<n>\d[\d.,]*\d|\d)(?=(?: to keep| to hold| zum behalten| please| bitte| more| mehr)?[\s.!,]*$)/iu,
  DOLLARS = /\$|(?<!\p{L})(?:dollars?|bucks|worth|usdc?|für|for)(?!\p{L})/iu,
  A_SORT = w(
    '(?:all|every|each|alle|jede[nrs]?)(?: (?:of )?(?:my|the|meine[nr]?|die|den))? (?:positive|negative|profitable|unprofitable|losing|winning|red|green|bad|good|small|big|large|tiny|risky|old|new|recent|open-ended|positive[nr]?|negative[nr]?|kleine[nr]?|große[nr]?|alte[nr]?|neue[nr]?|schlechte[nr]?|gute[nr]?|riskante[nr]?|rote[nr]?|grüne[nr]?)(?: \\p{L}+)? (?:trades?|positions?|positionen|bets?|wetten|ones|longs?|shorts?)',
  ),
  DAY_OVER = w(
    '(?:schluss|feierabend|fertig|genug|done|finished|over|end|ende|reichts?|enough|call it)(?: (?:für|for|mit|of|a))? ?(?:the )?(?:heute|today|tonight|day|night)',
  ),
  ALL_OF_IT = w(
    'all|alles?|allen|everything|every|flat|flatten|trades?|positions?|positionen|bets?|wetten|clos\\p{L}*|shut|sell|out|raus|zu|dicht|schließ\\p{L}*|liquidat\\p{L}*|exit',
  ),
  MANY_OF_THEM = w(
    '(?:all|alle|every|whatever|everything|alles)(?:,? (?:my|the|of|is|was|that|which|meine|die|im|in|trades?|ist|currently|gerade))* (?:winning|winners?|gewinner|profitable|profit|plus|green|grüne?n?|losing|losers?|verlierer|loss|red|rote?n?|minus|verlust)',
  ),
  NAMED = patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'iu'),
  BACK =
    /(?<!\p{L})(?:wiederhaben|wieder haben|zurückhaben|zurück haben|(?:want|get|have|take|give me|hol|gib)(?!\p{L})[^.,;!?]{3,40} (?:back|zurück)(?=[\s.!]*$))/iu,
  MARGIN_OUT = /(?<!\p{L})(?:margin|marge|collateral|sicherheit) (?:back )?(?:out of|from|off|aus|vom|raus aus|raus|out|zurück)(?!\p{L})/iu,
  SHOWS = w('list|show|see|display|auflist\\p{L}*|zeig\\p{L}*|anzeig\\p{L}*|aufzähl\\p{L}*|nenn\\p{L}*|which|what|welche\\p{L}*|was'),
  TAKES_AWAY = w(
    'withdraw\\p{L}*|end|stop|cancel\\p{L}*|storn\\p{L}*|lösch\\p{L}*|gelöscht|streich\\p{L}*|remove|delete|kill|scrap|bin|pull|drop|clear|weg|raus|off|away|out|void|axe|wipe|lose|no longer|nicht mehr|zurück\\p{L}*|nimm|take|gone|ditch|dump|scratch|zap|nuke|entfern\\p{L}*|kipp\\p{L}*|schmeiß\\p{L}*',
  ),
  BOTH_ENDS = w('(?:both|beiden?) (?:of (?:their|the) |their |the )?(?:stopp?s|stop losses)'),
  GOES =
    /^\s*(?:(?:first|then|dann|and|und|erst|please|bitte|now|just|so|ok|hey|also) )*(?:exit|close|shut|flatten|schließ|schliess|beende)(?:e|en)? /iu,
  EVERYTHING = w('everything|alle[ms]|it all|the lot'),
  A_KIND = w('\\p{L}*trades?|positions?|\\p{L}*position(?:en)?|coins?|münzen|spot|longs?|shorts?|bets?|\\p{L}*wetten?');

export function counter(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  figured: string,
  lines: readonly string[],
): Against | null {
  for (const l of lines) {
    // "Let go of the doge coins", by somebody who has none and is short of it.
    const shut = /^close (?:\S+ )*?(\S+)-PERP(?: |,|$)/.exec(l)?.[1],
      base = shut && baseOf(`${shut}-X`);
    if (
      base &&
      !s.coinsUnread &&
      !s.coins.some((c) => baseOf(c.market) === base) &&
      COINS.test(figured.replace(SO_MANY, ' ')) &&
      kindSaid(all, sentence, base) === 'coin' &&
      // "Half of Nvidia and all of my Link coins": the coins are the other one's, and are sold beside it.
      !(shut!.includes(':') && lines.some((o) => o !== l && /^close (?:\S+ )*?\S+-USDC(?: |$)/.test(o)))
    )
      return { words: `You have no ${base} coins. Close the ${base} trade instead?`, next: [l] };
    // "A bit more of the ether trade, 80 dollars": of the trade, and no coins.
    const coin = /^buy (?:\S+ )*?([A-Z0-9]+)-USDC(?: |$)/.exec(l)?.[1],
      p = coin ? s.pos.find((x) => baseOf(x.market) === coin) : undefined;
    if (p && lines.length === 1 && A_TRADE.test(sentence) && kindSaid(all, sentence, coin!) === 'trade')
      return {
        words: `More of your ${coin!} trade, or ${coin!} coins?`,
        next: [l.replace(/^buy /, p.dir === 1 ? 'long ' : 'short ').replace('-USDC', '-PERP'), l],
      };
    // "Turn every bit of it into Solana coins": swapped, and nothing goes the other way.
    if (l.startsWith('flip ') && (!TURNS.test(sentence) || INTO.test(sentence)))
      return { words: 'Close it, or turn it round?', next: [l.replace(/^flip /, 'close ')] };
    // "Waiting Tesla long to 342": the one that waits, and no new one.
    const open = /^(?:buy|long|short) (?:exactly [\d.]+ )?(\S+)/.exec(l)?.[1];
    if (
      open &&
      WAITS.test(sentence) &&
      !lines.some((k) => k.startsWith('cancel ') && k.includes(baseOf(open))) &&
      s.orders.some((o) => baseOf(o.market) === baseOf(open)) &&
      !w('new|another|neue[nrs]?|noch ein\\p{L}*').test(sentence)
    )
      return { words: `Change the ${baseOf(open)} order that waits, or place a new one?` };
    // "A gentle 35 of Cardano coins": so many, or dollars.
    const loose = /^(?:buy|long|short) exactly ([\d.]+) (\S+)/.exec(l);
    if (
      loose &&
      // Nobody orders for less than that: "0.2 of S&P" is a count.
      parse(loose[1]!) >= parse('5') &&
      !/(?<!\S)(?:shares?|aktien?|units?|stück|pieces?|barrels?|ounces?|unzen?)(?!\S)/iu.test(sentence) &&
      patterned(`(?<![\\d.,$])${loose[1]!.replace('.', '[.,]')} (?:of|von) (?!the|my|those|them|these|it|mein|den)\\p{L}`, 'iu').test(
        figured,
      )
    )
      return { words: `${loose[1]!} ${baseOf(loose[2]!)}, or $${loose[1]!} of it?` };
    // "0.1 of my ether", and no word of buying: a part of what they have is never bought.
    if (/^(?:buy|long|short) exactly /.test(l) && PART_OF_MINE.test(figured) && !BUYS.test(sentence))
      return { words: 'What should happen with that part of it?' };
    // "Of doge, buy 3,000": so many, or dollars.
    const much = /^(?:buy|long|short) (?:exactly ([\d.]+) )?(\S+?)(?: \$([\d.]+))?(?= |$)/.exec(l),
      n = much && (much[1] ?? much[3]),
      bare = BARE.exec(figured)?.groups!['n'];
    if (n && bare && parse(plain(bare)) === parse(n) && !DOLLARS.test(sentence))
      return { words: `${n} ${baseOf(much[2]!)}, or $${n} of it?` };
    const guard = /^(\S+-PERP) (?=.*(?:stop|target) )/.exec(l)?.[1] ?? open,
      ends = [...l.matchAll(/ (stop|target) ([\d.]+)(?= |$)/g)].map((m) => ({ is: m[1]!, at: parse(m[2]!) }));
    if (guard && ends.length) {
      const pos = s.pos.find((x) => x.market === guard),
        from = [pos ? div(pos.cost, pos.size) : null, look.mark(guard)].filter((x): x is Amount => !!x && x > ZERO);
      // Half of what they put in, taken for half of the price.
      const shares = [...figured.matchAll(OF_MARGIN)].map((m) => parse(m.groups!['n']!.replace(',', '.')));
      for (const share of shares) {
        for (const e of ends)
          for (const f of from)
            if (
              share > ZERO &&
              // The other of the two shares, with the leverage worked in, comes to the same.
              !(pos && shares.some((o) => o !== share && abs(div(abs(e.at - f), f) * 100n - div(o, pos.lev)) * 100n < share)) &&
              abs(div(abs(e.at - f), f) * 100n - share) * 100n < share
            )
              return { words: `${text(share)}% of the price, or of your margin?` };
      }
      for (const m of figured.matchAll(MADE)) {
        const x = parse(plain((m.groups!['a'] ?? m.groups!['b'])!)),
          e = ends.find((k) => k.at === x || k.at === x * 1000n);
        // "Bitcoin is up to 54,000": there it is a price.
        if (e && (!from.some((f) => abs(e.at - f) * 5n < f) || /\$|dollar|bucks|verdient|earned|made/iu.test(m[0])))
          return { words: `${text(x)}: is that the price, or what it should make or lose?` };
      }
    }
  }
  // "Close all positive PnL trades": some of them, and never all.
  if (
    lines.length > 0 &&
    (lines.includes('close everything') || (s.pos.length > 1 && s.pos.every((p) => lines.includes(`close ${p.market}`)))) &&
    A_SORT.test(sentence)
  )
    return { words: 'Which ones?', next: s.pos.slice(0, 4).map((p) => `close ${p.market}`) };
  const doubted = doubt(s, look, all, sentence, figured, lines);
  if (doubted) return doubted;
  // "That's it, Schluss für heute": the day is over, and nobody said the trades are.
  if (lines.includes('close everything') && DAY_OVER.test(sentence) && !ALL_OF_IT.test(sentence))
    return { words: 'Close all of your trades, or only done for today?', next: ['close everything'] };
  // "Close whatever is profitable" is every one of those, however many words stand around it.
  if (lines.length === 1 && /^close \S+$/.test(lines[0]!) && MANY_OF_THEM.test(sentence)) {
    const won = /winn|gewinn|profit|plus|green|grün/iu.test(MANY_OF_THEM.exec(sentence)![0]),
      those = s.pos.filter((p) => (p.profit ?? ZERO) !== ZERO && (p.profit ?? ZERO) > ZERO === won);
    if (!s.unread && those.length > 1 && !NAMED.test(sentence)) return { words: 'All of them, or that one only?', next: those.slice(0, 3).map((p) => `close ${p.market}`) }; // prettier-ignore
  }
  // "Of what is in the Solana trade I want a hundred dollars back": it comes out, and none goes in.
  if (
    lines.some((l) => /^(?:if [^,]*, )?(?:buy|long|short) /.test(l)) &&
    !lines.some((l) => /^(?:close|remove) /.test(l)) &&
    BACK.test(sentence) &&
    !w('buy\\p{L}*|(?:nach|zurück)?kauf\\p{L}*|long|short\\p{L}*').test(sentence)
  )
    return { words: 'Take money out, or put more in?' };
  // "Pull 75 dollars of margin from the Solana short": it comes out, and nothing new is opened with it.
  if (lines.some((l) => /^(?:long|short|buy) /.test(l)) && MARGIN_OUT.test(sentence) && !lines.some((l) => l.startsWith('remove ')))
    return { words: 'Take margin out, or open something new?' };
  // "List my waiting orders": to be seen, and not to be cancelled.
  if (lines.some((l) => l.startsWith('cancel ')) && SHOWS.test(sentence) && !TAKES_AWAY.test(sentence))
    return { words: 'Show the orders that wait, or cancel them?' };
  // "Three each, both stops to entry", and only one of the stops would move.
  if (lines.length > 1 && BOTH_ENDS.test(sentence) && lines.filter((l) => / stop /.test(l)).length === 1 && !/ stop /.test(lines[0]!))
    return { words: 'Which stops should move?' };
  // "Exit my Ether short, flip Tesla, tell me when …": one that was told to go and stands nowhere.
  if (
    (lines.length > 1 || sentence.length > 40) &&
    !w('wait|warte|sorry|(?:i |ich )?mean(?:t|te)?|meine|nee|nein|nope|no|nah|actually|doch|halt|oops|ups|rather|besser').test(sentence)
  ) {
    const there = new Set(
      lines.flatMap((l) =>
        [...l.matchAll(/(\S+?)-(?:PERP|USDC)|(?:tell me when|cancel|move|size) (\S+)/g)].map((m) =>
          baseOf(`${m[1] ?? m[2]!}-X`).toUpperCase(),
        ),
      ),
    );
    for (const part of sentence
      .replace(/,? (?:except|but not|apart from|außer|ausser|bis auf) .*$/iu, '')
      .split(/[,;.!](?=\s)| and (?:then )?| und (?:dann )?| then | dann /iu)) {
      if (!GOES.test(part) || lines.includes('close everything') || lines.some((l) => /^(?:close|cancel) all/.test(l))) continue;
      const named = basesIn(part, all);
      if (named.size === 1 && ![...named].some((b) => there.has(b.toUpperCase())) && s.pos.some((p) => named.has(baseOf(p.market))) && !w('not|nicht|instead of|statt|forget|vergiss|skip|keep\\p{L}*|says?|said|sagt|sagte').test(part)) return { words: `And what about ${[...named][0]!}? Say that one alone.` }; // prettier-ignore
    }
  }
  // "End the short and take the other side": closed is only half of it.
  if (lines.length === 1 && lines[0]!.startsWith('close ') && OTHER_SIDE.test(sentence))
    return { words: 'Close it, or turn it round?', next: [lines[0]!, lines[0]!.replace(/^close (?:\S+ )*?(?=\S+$)/, 'flip ')] };
  // "Long on Apple or Google, 40": one of the two, and only they know which.
  const either = EITHER_OF.exec(sentence)?.groups;
  if (either && lines.length === 1 && /^(?:if [^,]*, )?(?:buy|long|short) /.test(lines[0]!) && !AFTER_ALL.test(sentence)) {
    const [a, b] = [basesIn(either['a']!, all), basesIn(either['b']!, all)];
    if (a.size && b.size && ![...a].some((x) => b.has(x))) return { words: `${either['a']!} or ${either['b']!}?` };
  }
  if (lines.length === 1 && /^(?:if [^,]*, )?(?:buy|long|short) /.test(lines[0]!) && EITHER_WAY.test(sentence) && !AFTER_ALL.test(sentence))
    return { words: 'Up or down?', next: ['long', 'short'].map((x) => lines[0]!.replace(/(?<=^|, )(?:buy|long|short) /, `${x} `)) };
  // "The one with the highest leverage of my six": one of them, and never all.
  if (
    lines.length > 0 &&
    (lines[0] === 'close everything' || (s.pos.length > 1 && s.pos.every((p) => lines.includes(`close ${p.market}`)))) &&
    THE_ONE.test(sentence)
  )
    return { words: 'Which one?', next: s.pos.slice(0, 4).map((p) => `close ${p.market}`) };
  // "Put another $10 on the Tesla stop": the stop moves, and nothing is added to the trade.
  if (lines.some((l) => /^(?:long|short|buy) /.test(l) && !/ stop /.test(l)) && ON_THE_STOP.test(sentence))
    return { words: 'At which price should the stop be?' };
  // "Sell just some coins": how many of them isn't said.
  if (lines.some((l) => /^close \S+$/.test(l)) && SOME.test(sentence) && !/\d|%/.test(figured))
    return { words: 'How much of it should go?' };
  // "Give me the coins back to cash if Solana drops to 50": what they have goes, and no more of it comes.
  if (
    lines.some((l) => /^(?:if [^,]*, )?buy /.test(l)) &&
    TO_CASH.test(sentence) &&
    !lines.some((l) => l.startsWith('close ')) &&
    !w('buy\\p{L}*|kauf\\p{L}*|nachkauf\\p{L}*').test(sentence)
  )
    return { words: 'Sell what you have, or buy more?' };
  // "Margin +180": put in, and nothing else is done with it.
  const more = MARGIN_MORE.exec(figured)?.groups,
    sum = more && (more['n'] ?? more['m']);
  if (
    sum &&
    lines.length > 0 &&
    !lines.some((l) => / margin (?:to|from) /.test(l)) &&
    !lines.some((l) => /^(?:buy|long|short) /.test(l) || /^\S+ [\d.]+x$/.test(l))
  )
    return { words: `Put $${plain(sum)} of margin in, or take it out?` };
  // "Close my oldest trade and cancel that order": both of them.
  if (
    lines.length === 1 &&
    CANCELS.test(sentence) &&
    CLOSES.test(sentence) &&
    AN_ORDER.test(sentence) &&
    /(?<!\p{L})(?:and|und|then|dann)(?!\p{L})/iu.test(sentence) &&
    !(lines[0]!.startsWith('cancel ') && !w('close|closing|schließ\\p{L}*').test(sentence))
  )
    return { words: 'That is one part of it. Say the two one after the other?', next: [...lines] };
  // "Halve everything", by somebody with coins and a trade.
  if (
    lines.length === 1 &&
    s.coins.some((c) => c.amount > ZERO) &&
    s.pos.length === 1 &&
    /^close [\d.]+% \S+-PERP$/.test(lines[0]!) &&
    EVERYTHING.test(sentence) &&
    !A_KIND.test(sentence)
  )
    return { words: 'Only what is open as a trade, or your coins too?', next: [lines[0]!] };
  return null;
}
