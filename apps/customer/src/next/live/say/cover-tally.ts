/**
 * Counts and shares in the words, held against the order: "two thousand of the little guys" are coins and no dollars, "three equal bids" share what is said
 * once, "my winner" is one of them. Where the order says otherwise it is asked, and never done.
 */
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { saysBeside } from './cover-sized';
import { compileSpokenNumbers } from './numbers-spoken';
import { patterned } from './patterns';
import { ONE, parse, text, ZERO, type Mine } from './seen';

export interface Tally {
  readonly words: string;
  readonly next?: readonly string[];
}
const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  /** "30 dollars out of my Bitcoin coins". */
  FROM_OWN = w(`(?:aus|von|vom|from|out of) (?:mein(?:e[nmrs]?)?|my) (?:\\p{L}+ )?${NAMES}`),
  SOME = w('(?:some|a bit of|a little|bit of|etwas|bisschen|ein paar|a few|n paar) (?:cash|money|geld|kohle|dollars?|bucks|change|asche)'),
  ONE_OF = w(
    '(?:the|my) other (?:long|short|trade|position|one)|den anderen (?:long|short|trade)|die andere position|(?:my|the|that) (?:\\p{L}+ )?(?:winner|loser)(?:[- ](?:trade|long|short|position))?|(?:mein|meinen|den|der) (?:\\p{L}+ )?(?:gewinner|verlierer)(?:[- ](?:trade|long|short|position))?',
  ),
  /** "One of the shorts", "einen von den Longs": nobody said which. */
  ANY_ONE = w(
    '(?:(?:just |only |nur )?(?:any )?one|eine[nrsm]?|eins) (?:of|von|aus) (?:the|my|those|these|den|meinen|diesen|allen) (?:\\p{L}+ ){0,2}?(?:longs?|shorts?|trades?|positions?|positionen|coins?|münzen|bets|wetten|ones|winners?|losers?|gewinnern?|verlierern?|aktien|stocks?)|eine[nrsm]? (?:der|meiner|dieser) (?:\\p{L}+ ){0,2}?(?:longs|shorts|trades|positionen|coins|münzen|wetten|gewinner|verlierer|aktien)',
  ),
  COUNT_OF = w(
    '([2-5]) (?:out )?(?:of|von|aus) (?:the |my |those |these |den |meinen |diesen |all )?(?:[2-9] )?(?:\\p{L}+ ){0,2}?(?:longs|shorts|trades|positions|positionen|coins|münzen|bets|wetten|orders|aufträgen?|winners|losers|gewinnern?|verlierern?|aktien|stocks)',
  ),
  /** "The two index and Tesla positions". */
  THE_COUNT = w(
    '(?:the|my|those|these|die|meine|diese|alle|all) ([2-5]) (?:\\p{L}[\\p{L}&-]* (?:and|und) )?(?:\\p{L}+ ){0,2}?(?:longs|shorts|trades|positions|positionen|wetten)',
  ),
  OFF_COINS = w(
    '(?<!(?:not|nicht|and not|but not) )(?:off|from|out of|von|aus) (?:my|the|meinen|den) (?:(?!trade|long|short)\\p{L}+ )?(?:coins?|münzen|tokens?)(?! (?:into|in|to|on|for|bleib|stay))',
  ),
  FROM_COINS = w('(?:from|out of|von|aus) (?:my|the|meinen|den) (?:\\p{L}+ )?(?:coins?|münzen|tokens?)'),
  OPENS = w(
    '(?:re)?buy(?:ing)?|bought|long|short|kauf\\p{L}*|hol\\p{L}*|get|grab|nimm|take|put|add|open|enter|go|geh\\p{L}*|gimme|give|gib|pack|steck\\p{L}*|leg\\p{L}*|nach\\p{L}*|want|will|möchte|bid|ape|throw|stick|setz\\p{L}*|bet|wett\\p{L}*|invest\\p{L}*|spend|worth|dollars?|bucks|of|von|into|in|rein',
  ),
  NOT_WAIT = w(
    '(?:instead of|rather than|no more|stop|without|don[’\\x27]?t|not) wait(?:ing)?|(?:an)?statt (?:zu )?warten|nicht (?:mehr )?(?:länger )?warten|at market|zum markt\\p{L}*',
  ),
  BOTH_WAYS = w('(?:both|each|all|beide[sn]?|alle|jeweils) (?:(?:go|as|als|auf|of them) )*(longs?|shorts?)'),
  A_PART = w(
    '(?:leave|keep|only|just|lass\\p{L}*|behalt\\p{L}*|nur) (?:\\p{L}+ ){0,2}?(?:quarter|viertel|third|drittel|half|hälfte|fifth|fünftel|tenth|zehntel)(?!-)|(?:quarter|viertel|third|drittel|half|hälfte|fifth|fünftel) (?:stays?|bleibt|lassen|behalten)',
  ),
  SHOULD_IT = w(
    `(?:if|when|once|in case|should|wenn|falls|sobald|sollte) (?:(?:it|he|she|they|er|sie|es|the price|der (?:kurs|preis)|the market|der markt|(?:the |der |die |das )?${NAMES}) )(?:(?:goes?|geht|does|should|ever|really|then|doch|noch|nochmal|again|wieder|ein|bisschen|etwas|a|bit|little) ){0,4}(?:falls?|drops?|dips?|fallen|fällt|sinkt|up|down|rises?|climbs?|recovers?|bounces?|jumps?|pumps?|dumps?|crash(?:es)?|tanks?|steigt|steigen|hoch|runter|erholt|breaks? (?:out|down)|turns?|dreht)(?![^,;]{0,14}\\d)`,
  ),
  IN_ORDER = w(
    '(?:the )?(?:ones?|rest|others?|coins) (?:that (?:are|is) )?(?:(?:waiting )?in|from) (?:the|an|my) order|(?:in|aus) der order|im auftrag',
  ),
  DOING = w(
    'buy|bid|kauf\\p{L}*|long|short|at|bei|zu|um|auf|for|für|with|mit|get|grab|hol\\p{L}*|put|add|dollars?|bucks|usd|\\d+ ?x|if|when|wenn|falls|limit',
  ),
  AS_OTHERS = w(
    '(?:the same|them|those|dieselben|die gleichen|das gleiche|sie) (?:(?:again|wieder|all|alle) )?(?:as|als) (?:an? )?(?:longs?|shorts?)',
  ),
  STAKE = '(?:einsatz|stake|margin|marge|collateral|sicherheit|eigenes geld|(?:of )?my own (?:money|cash)|own money)',
  OF_IT = w(
    '(?:down|lose|lost|verlier\\p{L}*|verlor\\p{L}*|gone|weg|loss of|minus|verlust von) (?:an? |ein(?:em)? )?(?:quarter|third|half|fifth|tenth|viertel|drittel|hälfte|fünftel|zehntel|\\d+ ?(?:%|percent|prozent)) (?:of (?:it|that|them)|davon)|(?:quarter|third|half|viertel|drittel|hälfte|fünftel) (?:of (?:it|that|them)|davon) (?:is |ist |has |have |are |sind )?(?:gone|lost|weg|verloren|futsch)',
  ),
  INTO = patterned(
    `(?<!\\p{L})(?:put|stick|throw|pack|steck|park|invest|pour|chuck|roll|whack|bung|goes|geht|gehst|proceeds|money|geld|cash|lot|comes? (?:out|back)|rauskommt|zurückkommt)(?!\\p{L})[^,.;!?]{0,40}(?<!\\p{L})(?:into|in|onto|auf) (?:an? |the |my |einen? |nen? |den |das |new |neuen )*(?<x>${NAMES})(?!\\p{L})`,
    'giu',
  ),
  PARTED = w(
    'split|spread|scale|verteil\\p{L}*|aufgeteilt|aufteilen|equal(?:ly)?|(?:gleiche|gleich große)n? (?:teile|orders?|aufträge)|in (?:zwei|drei|vier) teilen?|(?:into|in|over|across) (?:two|three|four|2|3|4) (?:\\p{L}+ )?(?:orders?|bids|buys|parts|steps|lots|tranches|entries)',
  ),
  EACH = w('each|apiece|je|jeweils|every|jede[rsnm]?|pro'),
  NOT_WAITING = w(
    '(?:aren[’\\x27]?t|not|nicht) (?:\\p{L}+ ){0,3}(?:for sale|waiting|in (?:the|an|my) order|on (?:the )?(?:offer|market)|verkauf|angeboten|order|auftrag)',
  ),
  OTHERS = patterned(
    `(?<!\\p{L})(?<!(?:keep|leave|lass|lasse|behalt|behalte|hold|not|nicht) )(?:the|die|my|meine|den|all|alle) (?:others|rest|(?:other|anderen|übrigen|restlichen) (?:longs|shorts|trades|positions|positionen|ones|two|three|four|five|zwei|drei|vier|fünf)|(?:anderen|übrigen|restlichen)(?! (?:long|short|trade|position)(?!\\p{L})))(?! (?:one|can|could|may|stays?|bleib\\p{L}*|lauf\\p{L}*|läuft|alone|open|offen|running|behalten|stehen|untouched|in ruhe|darf|dürfen|sollen? (?:bleiben|laufen)))(?!\\p{L})`,
    'iu',
  ),
  TWICE = w('double|twice|doppelt\\p{L}*|verdoppel\\p{L}*|two times|zweifach\\p{L}*');

/** How many a list of closings comes to, "everything except" worked out; all of them can be one too many or few where coins are among them. */
const endsFor = (s: Mine, ends: readonly string[]): readonly number[] => {
  const except = ends.length === 1 ? /^close (?:[\d.]+% of )?everything(?: except (.+))?$/.exec(ends[0]!) : null;
  if (ends.length === 1 && ends[0] === 'cancel all') return [s.orders.length];
  return [except ? s.pos.length - (except[1]?.split(' ').length ?? 0) : ends.length];
};

export function tallied(s: Mine, all: readonly Market[], sentence: string, lines: readonly string[]): Tally | null {
  const figures = compileSpokenNumbers(sentence).replace(/,(?=\d{3})/g, ''),
    one = lines.length === 1 ? lines[0]! : '',
    buys = /^buy (\S+) \$([\d.]+)/.exec(one),
    opened = /^(?:buy|long|short) (\S+) \$([\d.]+)/.exec(one);
  if (buys && FROM_OWN.test(sentence) && s.coins.some((c) => c.market === buys[1] && c.amount > ZERO))
    return {
      words: `Sell $${buys[2]!} of your ${baseOf(buys[1]!)}, or buy more?`,
      next: [`close $${buys[2]!} ${buys[1]!}`, one],
    };
  if (
    opened &&
    patterned(
      `(?<![\\d.$])${opened[2]!.replace('.', '[.,]')} (?:of (?:the|them|those|these)|davon|stück|pieces|coins|units)(?!\\p{L})`,
      'iu',
    ).test(figures) &&
    !patterned(`\\$ ?${opened[2]!.replace('.', '\\.')}`).test(figures)
  )
    return {
      words: `${opened[2]!} ${baseOf(opened[1]!)}, or $${opened[2]!} of it?`,
      next: [
        one
          .replace(`$${opened[2]!}`, '')
          .replace(/^(\w+) /, `$1 exactly ${opened[2]!} `)
          .replace(/ {2,}/g, ' ')
          .trim(),
        one,
      ],
    };
  if (SOME.test(sentence) && !/\d/.test(figures) && lines.some((l) => /^(?:buy|long|short) \S+ (?:\$|\d)/.test(l)))
    return { words: 'How much exactly?' };
  const gone = lines.flatMap((l) => /^close (?:[\d.]+% )?(\S+-PERP)$/.exec(l)?.[1] ?? []);
  if (gone.length > 1 && gone.length === lines.length && ONE_OF.test(sentence) && !w('and|und|both|beide\\p{L}*|all|alle').test(sentence))
    return { words: 'Which one?', next: [...lines] };
  const ends = lines.filter((l) => /^(?:close|cancel) /.test(l));
  if (ends.length > 1 && ANY_ONE.test(sentence)) return { words: 'Which one?', next: ends.slice(0, 4) };
  // "Take 3 Sol off my coins": where they have none, nothing of the trade goes for it, and none is bought.
  const other = OFF_COINS.test(sentence) && !lines.some((l) => /^(?:close|cancel) .*-USDC/.test(l)) ? lines.find((l) => /^(?:close|flatten|buy|long) /.test(l)) : undefined; // prettier-ignore
  if (other) {
    const id = other.split(' ').find((x) => /-(?:PERP|USDC)$/.test(x));
    return { words: id ? `You own no ${baseOf(id)} coins. What should happen?` : 'Which coins?' };
  }
  // "Kill two of my three shorts": two, and nobody said which.
  const some = (COUNT_OF.exec(figures) ?? THE_COUNT.exec(figures))?.[1];
  if (ends.length && some && !endsFor(s, ends).includes(Number(some))) return { words: `Which ${some}?`, next: ends.slice(0, 4) };
  // "All the Solana, also the ones in the order": what waits in an order are coins, and the trade is another thing.
  const shut = ends.length === lines.length && ends.map((l) => /^close (?:[\d.]+% )?(\S+)-PERP$/.exec(l)?.[1]).find((x) => x),
    waits = shut && s.orders.find((o) => o.side === 'sell' && o.market === `${shut}-USDC`);
  if (waits && IN_ORDER.test(sentence))
    return { words: `Your ${shut} coins or the ${shut} trade?`, next: [`close ${shut}-USDC`, `close ${shut}-PERP`] };
  // "Limit buy Ripple 500 at 0.75": five hundred of them, or for 500 dollars? Either could be paid.
  const limit = /^(buy|long|short) (\S+) \$([\d.]+)(.*) at ([\d.]+)(?= |$)/.exec(one);
  if (
    limit &&
    parse(limit[3]!)! >= 5n * ONE &&
    (parse(limit[3]!)! * parse(limit[5]!)!) / ONE <= 2n * (s.money?.cash ?? s.money?.equity ?? ZERO) &&
    patterned(
      `(?<!(?:\\$|for|für|with|mit|put|risk|risiko|margin|einsatz|add|worth) ?)(?<![\\d.,])${limit[3]!.replace('.', '[.,]')}(?: (?:at|bei|zu|um|@|if|when|wenn|falls)(?!\\p{L})| ?@)`,
      'iu',
    ).test(figures)
  )
    return {
      words: `${limit[3]!} ${baseOf(limit[2]!)}, or $${limit[3]!} of it?`,
      next: [one.replace(` ${limit[2]!} $${limit[3]!}`, ` exactly ${limit[3]!} ${limit[2]!}`), one],
    };
  // "Hype 65 80": two bare figures and a name say nothing of what to do.
  if (/^(?:buy|long|short) \S+ \S+ at [\d.]+$/.test(one) && !DOING.test(figures) && !figures.includes('$'))
    return { words: `What should happen with ${baseOf(one.split(' ')[1]!)}?` };
  // "Close all shorts and open the same as longs", and only the closing is there.
  if (ends.length > 0 && ends.length === lines.length && AS_OTHERS.test(sentence))
    return {
      words: 'Turn them round? Say it for one trade after the other.',
      next: ends.flatMap((l) => (/^close \S+-PERP$/.test(l) ? [l.replace('close', 'flip')] : [])).slice(0, 4),
    };
  // "Flip the short and double it": twice as big on the other side, and no more of the old one.
  const turned = lines.length > 1 ? lines.flatMap((l) => /^flip (\S+)$/.exec(l)?.[1] ?? [])[0] : undefined,
    old = turned && s.pos.find((p) => p.market === turned);
  if (old && lines.some((l) => l.startsWith(old.dir > 0 ? 'long ' : 'short ') && l.includes(old.market)))
    return { words: 'Turn it round first, then say how much more of it.', next: [`flip ${old.market}`] };
  // "Close the short and put what comes out into a Hype long": what the money goes into is never closed.
  if (lines.length > 1)
    for (const l of lines) {
      const id = /^close (?:[\d.]+% |exactly [\d.]+ |\$[\d.]+ )?(\S+)$/.exec(l)?.[1];
      if (!id || lines.some((o) => o !== l && o.includes(id))) continue;
      const goal = [...sentence.matchAll(INTO)].map((m) => m.groups!['x']!.toLowerCase());
      if (all.some((m) => m.id === id && goal.some((g) => g === baseOf(id).toLowerCase() || g === m.name?.toLowerCase())))
        return { words: `Close ${baseOf(id)}, or put money into it?` };
    }
  // "Leverage four, stake 400": the 400 are their own money, and the trade is four times that.
  const levered = /^(long|short) (\S+) \$([\d.]+) ([\d.]+)x(.*)$/.exec(one),
    whole = levered && parse(levered[3]!) && parse(levered[4]!) ? (parse(levered[3]!)! * parse(levered[4]!)!) / ONE : null;
  if (levered && whole && parse(levered[4]!)! > ONE) {
    const n = levered[3]!.replace('.', '[.,]');
    if (
      patterned(
        `(?<!\\p{L})${STAKE}(?: (?:von|of|is|ist|mit))?:? ?\\$? ?${n}(?![\\d%]|[.,]\\d| ?(?:%|percent|prozent))|(?<![\\d.,])${n} ?(?:\\$|dollars?|bucks)? ?${STAKE}(?!\\p{L})`,
        'iu',
      ).test(figures)
    )
      return {
        words: `$${levered[3]!} of your own money, so a trade of $${text(whole)}?`,
        // A stop that was worked out for the smaller trade isn't carried over.
        ...(levered[5] ? {} : { next: [`${levered[1]!} ${levered[2]!} $${text(whole)} ${levered[4]!}x`] }),
      };
  }
  // "40 of mine at five times", "I put in 40 myself": the same, said with whose it is.
  if (levered && whole && parse(levered[4]!)! > ONE) {
    const n = levered[3]!.replace('.', '[.,]');
    if (
      patterned(
        `(?<![\\d.,])${n} ?(?:\\$|dollars?|bucks|usd)? ?(?:(?:of|from|out of) )?(?:mine|my own|myself|von mir|eigene[ns]?|selbst|my (?:own )?pocket)(?!\\p{L})|(?<!\\p{L})(?:my own|eigene) \\$?${n}(?![\\d.,]*\\d)`,
        'iu',
      ).test(figures)
    )
      return {
        words: `$${levered[3]!} of your own money, so a trade of $${text(whole)}?`,
        ...(levered[5] ? {} : { next: [`${levered[1]!} ${levered[2]!} $${text(whole)} ${levered[4]!}x`] }),
      };
  }
  // "Stop if I'm down a quarter of it": of the money in it, where the order has it of the price.
  const share = /^(?:long|short|buy) \S+ .*stop ([\d.]+)%/.exec(one);
  if (share && OF_IT.test(sentence)) return { words: `${share[1]!}% of the price, or of your own money in it?` };
  const sums = lines.map((l) => /^(?:long|short|buy) (\S+) \$([\d.]+)(?: |$)/.exec(l));
  if (sums.length > 1 && sums[0] && PARTED.test(sentence) && !EACH.test(sentence)) {
    const [, , n] = sums[0];
    if (
      sums.every((m) => m?.[2] === n) &&
      figures.split(/[^\d.]+/).filter((x) => x === n).length === 1 &&
      !patterned(`(?:of|zu|à|über|mit) \\$?${n!.replace('.', '\\.')}`).test(figures)
    )
      return { words: `$${n!} each, or $${n!} for all of them together?` };
  }
  const coins = /^close (\S+-USDC)(?: at [\d.]+)?$/.exec(one)?.[1];
  if (coins && NOT_WAITING.test(sentence) && s.orders.some((o) => o.market === coins && o.side === 'sell'))
    return { words: `How many ${baseOf(coins)}? Some of them wait in an order.` };
  // "Nvidia is my core, but the other longs, kill them".
  if (
    gone.length === 1 &&
    lines.length === 1 &&
    s.pos.length > 1 &&
    OTHERS.test(sentence) &&
    !A_PART.test(sentence) &&
    !/^close [\d.]+%/.test(one)
  )
    return {
      words: 'Which ones should close?',
      next: s.pos
        .filter((p) => p.market !== gone[0])
        .slice(0, 4)
        .map((p) => `close ${p.market}`),
    };
  // "All stops to breakeven except gold": the stops there are, or one on every trade?
  const stopped = lines.flatMap((l) => /^(\S+-PERP) stop /.exec(l)?.[1] ?? []);
  if (
    stopped.length > 1 &&
    w('(?:all|alle)(?: of)?(?: the| my| meine| die)? (?:stops|stopps)').test(sentence) &&
    !w('trades?|positions?|positionen|longs|shorts').test(sentence) &&
    s.pos.some((p) => p.stop) &&
    s.pos.some((p) => stopped.includes(p.market) && !p.stop && !p.stopUnread)
  )
    return { words: 'Only where a stop stands already, or on every trade?' };
  // "Buy Link in case it dips, 100", "if silver drops, short it with 50": it waits for something, and nobody said for which price.
  const starts = lines.filter((l) => /^(?:buy|long|short) /.test(l));
  if (
    starts.length &&
    SHOULD_IT.test(sentence) &&
    !lines.some((l) => /when \S+ (?:rises|falls) to|^if | (?:stop|target) \$?\d/.test(l)) &&
    !starts.some((l) => / at [\d.]+/.test(l) && / (?:\$[\d.]+|[\d.]+%|exactly [\d.]+)/.test(l))
  )
    return { words: 'At which price, and how much?' };
  // "Leave a quarter, close the rest": a part was said, and all of it would go.
  const entire = /^close (\S+)$/.exec(one)?.[1];
  if (entire && entire !== 'everything' && A_PART.test(sentence)) return { words: `How much of ${baseOf(entire)}?` };
  // "Take 20 profit on Solana": 20 dollars, and no 20 coins of it.
  const banked = /^close (?:exactly |\$)([\d.]+) (\S+)$/.exec(one);
  if (
    banked &&
    patterned(
      `(?<![\\d.,])${banked[1]!.replace('.', '[.,]')} ?(?:\\$|dollars?|bucks|usd)? ?(?:(?:of|in|an|von|the|my) )*(?:profits?|gewinne?|gains?|plus)(?!\\p{L})`,
      'iu',
    ).test(figures)
  )
    return {
      words: `Sell $${banked[1]!} of it now, or close it once it has made $${banked[1]!}?`,
      next: [`close $${banked[1]!} ${banked[2]!}`],
    };
  // "20 on Doge, 30 on Shiba, both long": both of them, and one stands there as a coin.
  const both = lines.length > 1 && BOTH_WAYS.exec(sentence);
  if (both && lines.some((l) => /^buy \S+-USDC /.test(l)))
    return { words: `Say it once for each of them, with “${/^sho/i.test(both[1]!) ? 'short' : 'long'}” beside each name.` };
  // "Buy another 0.01 at 47,000", with the coins and the trade: more of which?
  const again = /^buy (?:exactly ([\d.]+) )?(\S+)-USDC(?: \$([\d.]+))?(.*)$/.exec(one);
  if (
    again &&
    w('another|more|mehr|noch|nochmal|weitere').test(sentence) &&
    !w('coins?|spot|münzen?|tokens?|real|actual|echte\\p{L}*|richtige\\p{L}*').test(sentence) &&
    s.coins.some((c) => c.market === `${again[2]!}-USDC` && c.amount > ZERO) &&
    s.pos.some((p) => p.market === `${again[2]!}-PERP`)
  )
    return {
      words: `More ${again[2]!} coins, or more of the trade?`,
      next: [
        one,
        one.replace(/^buy /, s.pos.find((p) => p.market === `${again[2]!}-PERP`)!.dir === 1 ? 'long ' : 'short ').replace('-USDC', '-PERP'),
      ],
    };
  // "Stop Ether at 1640, 1700 for Sol": nothing here says buy, so the second figure is a stop too.
  if (lines.some((l) => /^\S+ (?:stop|target) [\d.]+$/.test(l)) && lines.some((l) => /^(?:buy|long|short) /.test(l)) && !OPENS.test(sentence))
    return { words: 'Is every figure a price for the stop or the target? Say them one after the other.', next: lines.filter((l) => /^\S+ (?:stop|target) [\d.]+$/.test(l)).slice(0, 4) }; // prettier-ignore
  // "Just buy the Tesla now instead of waiting": the order goes, and the purchase has to come.
  const called = one ? /^cancel (\S+)$/.exec(one)?.[1] : undefined,
    waited = called && s.orders.find((o) => o.market === called);
  if (waited && NOT_WAIT.test(sentence))
    return { words: `Cancel the order for ${baseOf(waited.market)} first, then say how much you want at the price now.`, next: [one] };
  // "Add 100 to Hype with a stop 3 percent below entry": from the price now, or from where the trade that is there got in?
  const more = /^(long|short) (\S+-PERP) .*stop [\d.]+%/.exec(one),
    held0 = more && s.pos.find((p) => p.market === more[2] && p.dir === (more[1] === 'long' ? 1 : -1));
  if (held0 && saysBeside(sentence) && w('entry|entry price|einstieg\\p{L}*|einstand\\p{L}*').test(sentence))
    return { words: `Your ${baseOf(held0.market)} trade got in at another price than this. At which price should the stop be?` };
  // "Half out 5 dollars above the price": that price has to stand in the order.
  if (
    lines.length &&
    saysBeside(sentence) &&
    !lines.some((l) => /(?: (?:at|stop|target|to|by)|when \S+ (?:rises|falls) to) \$?\d|stop \d/.test(l))
  )
    return { words: 'At which price?' };
  // "Move 100 from my Solana coins to Ripple": money that goes over, and no price of an order.
  if (lines.some((l) => /^move \S+ order to /.test(l)) && FROM_COINS.test(sentence))
    return { words: 'Sell some of those coins for the others? Say how many dollars, and of which.' };
  // An order moved to where it stands already: something else was meant.
  for (const l of lines) {
    const m = /^move (\S+) order to ([\d.]+)$/.exec(l);
    if (!m) continue;
    const there = s.orders.filter((o) => baseOf(o.market).toLowerCase() === baseOf(m[1]!).toLowerCase() && o.price);
    if (there.length && there.every((o) => parse(o.price!) === parse(m[2]!)))
      return {
        words: `The order for ${baseOf(there[0]!.market)} waits at ${m[2]!} already. Cancel it?`,
        next: [`cancel ${there[0]!.market}`],
      };
  }
  // "Double leverage" on a trade that has more than two times already.
  const lever = /^(\S+-PERP) 2x$/.exec(one)?.[1],
    held = lever && s.pos.find((p) => p.market === lever);
  if (held && held.lev && held.lev >= 2n * ONE && TWICE.test(sentence))
    return {
      words: `2×, or twice the ${text(held.lev)}× it has now?`,
      next: [one, `${held.market} ${text(held.lev * 2n)}x`],
    };
  return null;
}
