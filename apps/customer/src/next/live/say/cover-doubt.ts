/**
 * An order that stands and goes against one word of its sentence: the margin taken for the whole size, a profit that became a stop, a quarter of nobody
 * knows what, coins that were not to be touched. Nothing here makes an order; it only asks.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import type { Against } from './cover-against';
import { NAMES } from './cover-lists';
import { said as basesIn } from './cover-pick';
import { mul, parse, text, ZERO, type Look, type Mine } from './seen';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  FIG = '\\d[\\d.,]*\\d|\\d',
  MARGIN = '(?:margin|marge|sicherheit|collateral)',
  COIN = '(?:coins?|münzen|spot|bestand)',
  TRADE = '(?:trade|position|long|short|bet|wette)',
  MY = '(?:the |my |any |den |die |das |meine[nr]? )?';
const AS_MARGIN = patterned(
    `(?<!\\p{L})${MARGIN}(?: (?:of|von|at|is|:))? ?\\$? ?(?<a>${FIG})(?!\\d|x|%)|\\$? ?(?<b>${FIG}) ?(?:\\$|dollars?|bucks)? (?:of |in |as |als )?${MARGIN}(?!\\p{L})`,
    'iu',
  ),
  AT_PROFIT = w(
    'take profits?|(?:take|bank|book|pocket) (?:the |my )?(?:profits?|gains?|win)|gewinne? (?:mit\\p{L}*|sichern|nehmen|einstreichen)|target|\\p{L}*ziel|tp|cash in',
  ),
  AT_LOSS = w(
    'stopp?\\p{L}*|sl|loss\\p{L}*|lose|\\p{L}*verlust\\p{L}*|verlier\\p{L}*|protect\\p{L}*|absicher\\p{L}*|schutz|notbremse|out|raus|bail',
  ),
  PART_FOR = w(
    `(?:a |ein(?:e|en)? |the |die )?(?:quarter|half|third|fifth|tenth|viertel|hälfte|drittel) (?:for|into|in|on|auf|für) (?:some |a bit of |etwas )?${NAMES}`,
  ),
  LEVERED =
    /(?<!\p{L})(?:leverage|lev|hebel)(?: (?:of|at|on|to|is|bei|auf|von|mit|:))? (?!1(?!\d))\d+(?!\d|[.,]\d|%| ?(?:\$|dollars?|bucks|percent|prozent))|(?<![\d.,$])(?!1 ?(?:x|times|fach))\d+(?: ?x(?!\p{L})| times leverage|[- ]?fach(?:e[nmrs]?)?(?: hebel)?(?!\p{L}))/iu,
  A_PART = /^\S+ exactly 0\.(?:25|5|75|3{3,}\d*|6{3,}\d*|2|1) /,
  COINS_STAY = w(
    `${COIN}(?: \\p{L}+)? (?:nicht (?:anfassen|anrühren|verkaufen)|untouched|unberührt|stays?(?: put)?|(?:can|may|should) stay|bleib(?:t|en)|sollen bleiben|alone)|(?:don[’']?t|do not|not|never) (?:touch|sell) ${MY}(?:\\p{L}+ )?${COIN}|(?:keep|leave|behalte?) ${MY}(?:\\p{L}+ )?${COIN}`,
  ),
  TRADE_STAYS = w(
    `(?:not|nicht) ${MY}(?:\\p{L}+[- ])?${TRADE}|${TRADE} (?:nicht (?:anfassen|anrühren|schließen)|untouched|unberührt|stays?(?: open)?|(?:can|may|should) stay|bleibt|soll bleiben|alone|carries on|can carry on|läuft weiter)|(?:don[’']?t|do not|never) (?:touch|close) ${MY}(?:\\p{L}+ )?${TRADE}`,
  ),
  plain = (x: string): string => x.replace(/,(?=\d{3})/g, '').replace(',', '.');

/** "Leave just Tesla and Gold open", "bis auf Tesla und Gold": those stay. */
const ONE_OF_THEM = `${NAMES}(?:[- ](?:trades?|positions?|longs?|shorts?))?`,
  THEIRS = '(?:(?:my|the|mein(?:e[nmrs]?)?|die|den|das|dem|der) )?',
  STAYS = patterned(
    `(?<!\\p{L})(?<!(?:not|nicht|don[’\\x27]?t) )(?:lass(?:e|en|t)?|behalte?n?|leave|keep|except(?: for)?|apart from|besides|außer|ausser|bis auf) (?:(?:just|only|nur|bloß|both|beide[n]?|bitte|please|mir) )*${THEIRS}(?<x>${ONE_OF_THEM}(?:(?:, and |, | and | und | & )${THEIRS}${ONE_OF_THEM})*)(?! (?:raus|zu|gehen|go|weg|los|fallen|verkaufen|schließen|schliessen|close|coins?|münzen|spot|trade|long|short))(?!\\p{L})`,
    'giu',
  ),
  AS_TARGET = patterned(
    `(?<!\\p{L})(?:target|(?:kurs)?ziel|take profit|tp)(?: (?:bei|at|auf|of|is|plus|to|von))* ?[$+]? ?(?<n>${FIG})(?!\\d)`,
    'iu',
  ),
  AS_STOP = patterned(`(?<!\\p{L})(?:stopp?(?: loss)?|sl)(?: (?:bei|at|auf|of|is|minus|to|von))* ?[$–−-]? ?(?<n>${FIG})(?!\\d)`, 'iu'),
  ASKS_WHEN =
    /(?<!\p{L})(?:wann|when|wo|where|ob|whether) (?:[^,;.]* )?(?:liquidiert|liquidated|geschlossen|closed|zugemacht|stopped out|ausgestoppt)(?!\p{L})/iu,
  ALL_N =
    /(?<!\p{L})(?:all|alle)(?: of)?(?: my| the| meine[rn]?| der)? (?<n>[2-9]|two|three|four|five|six|seven|eight|nine|zwei|drei|vier|fünf|sechs|sieben|acht|neun)(?: open| offenen?)? (?:trades|positions|positionen)(?!\p{L})/iu,
  COUNTS = ['2|two|zwei', '3|three|drei', '4|four|vier', '5|five|fünf', '6|six|sechs', '7|seven|sieben', '8|eight|acht', '9|nine|neun'].map(
    (c) => patterned(`^(?:${c})$`, 'iu'),
  ),
  SAFER = w(
    'margin\\p{L}*|marge|collateral|sicherheit\\p{L}*|safety|safer|sicherer|polster\\p{L}*|puffer|cushion\\p{L}*|buffer|behind|dahinter|hinter|back(?:ing|up)?|unterfütter\\p{L}*|breathing|luft|liquidat\\p{L}*|liq|room|spielraum|reserve|cover|deckung|strengthen|stärk\\p{L}*|stütz\\p{L}*|support',
  ),
  OWN_IT = w(
    'spot|to own|just own|own (?:a|some|it|them)|outright|real|actual|echte[nrsm]?|coins? itself|zum (?:behalten|halten)|(?:in|im) (?:meinen )?bestand',
  ),
  TRADES = w('\\p{L}*trades?|positions?|longs?|shorts?|leveraged?|\\p{L}*hebel\\p{L}*|\\d+x|futures?|perps?|bets?|wette\\p{L}*|margin'),
  BY_STAKE = w(
    '(?:größte[nrms]?|höchste[nrms]?|meiste[nrms]?|biggest|largest|highest|most) (?:einsatz|eigene[ns]? geld|margin|stake|of my own money|own money|money in(?: it)?)',
  ),
  TOO_BIG = w('too (?:big|large|much|heavy|high)|zu (?:groß|gross|viel|hoch|fett|schwer)'),
  SELLS = w('liquidate|sell|dump|offload|unload|get rid of|cash out|verkauf(?:e|en|t)?|abstoßen|loswerden|versilber\\p{L}*'),
  BUYS = w(
    'buy\\p{L}*|(?:nach|zurück|ein)?kauf(?:e|en|t)?|get(?! rid)|grab|hol\\p{L}*|add|more|mehr|put|into|for|für|with|mit|proceeds|erlös\\p{L}*|long|dafür|instead|stattdessen|swap|tausch\\p{L}*|then|dann',
  ),
  MORE = w('buy\\p{L}*|kauf\\p{L}*|nachkauf\\p{L}*|add|more|mehr|put|another'),
  DOLLARS = /\$|(?<!\p{L})(?:dollars?|bucks|worth|usdc?)(?!\p{L})/iu;

/** "100 Link", and neither "100 Link coins" nor "$100 Link". */
const SO_MANY_OF = patterned(
  `(?<![\\d.,$€%])(?<n>${FIG}) (?=${NAMES}(?!\\p{L})(?!s?[- ](?:coins?|shares?|aktien?|münzen|tokens?|stück|contracts?|barrels?|ounces?)))`,
  'giu',
);

export function doubt(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  figured: string,
  lines: readonly string[],
): Against | null {
  const shuts = lines.filter((l) => l.startsWith('close '));
  if (shuts.length) {
    const kept = new Set([...sentence.matchAll(STAYS)].flatMap((m) => [...basesIn(m.groups!['x']!, all)])),
      // "Close everything except those" keeps them itself.
      spared = shuts.flatMap((l) => (l.startsWith('close everything') ? (l.split(' except ')[1]?.split(' ').map(baseOf) ?? []) : [])),
      goes = shuts.some((l) => l.startsWith('close everything'))
        ? [...kept].find((b) => !spared.includes(b) && s.pos.some((p) => baseOf(p.market) === b))
        : shuts
            .map((l) =>
              baseOf(
                l
                  .replace(/ at [\d.]+$/, '')
                  .split(' ')
                  .at(-1)!,
              ),
            )
            .find((b) => kept.has(b));
    if (goes)
      return {
        words: `Should ${goes} stay open, or be closed?`,
        next: s.pos
          .filter((p) => !kept.has(baseOf(p.market)))
          .slice(0, 4)
          .map((p) => `close ${p.market}`),
      };
  }
  // The figure behind "target" stands as the stop, and the one behind "stop" as the target.
  for (const l of lines) {
    const has = /^(?<f>.* )?stop (?<s>[\d.]+%?)(?<m> (?:.* )?)target (?<t>[\d.]+%?)(?<e>.*)$/.exec(l)?.groups,
      [up, down] = [AS_TARGET, AS_STOP].map((r) => plain(r.exec(sentence)?.groups?.['n'] ?? ''));
    if (has && up && down && up !== down && up === has['s']!.replace('%', '') && down === has['t']!.replace('%', '')) {
      const right = `${has['f'] ?? ''}stop ${has['t']!}${has['m']!}target ${has['s']!}${has['e']!}`;
      return { words: `The stop at ${has['t']!} and the target at ${has['s']!}?`, next: lines.length === 1 ? [right] : [] };
    }
  }
  // "Wann werde ich bei Tesla liquidiert": asked, and nobody wants it closed for that.
  if (shuts.length && ASKS_WHEN.test(sentence)) return { words: 'Should it be closed, or do you only want to know when that happens?' };
  // "Close all five trades", and six are open: which one was forgotten?
  const counted = ALL_N.exec(sentence)?.groups;
  if (counted && shuts.length === lines.length && lines.some((l) => l.startsWith('close everything')) && s.pos.length) {
    const n = COUNTS.findIndex((c) => c.test(counted['n']!)) + 2;
    if (n > 1 && n !== s.pos.length) return { words: `You have ${String(s.pos.length)} open trades, not ${String(n)}. Close all of them?` };
  }
  // "The trade with the biggest stake": the most of their own money, or the biggest on the whole.
  const most =
    lines.length === 1 && BY_STAKE.test(sentence) ? /^(?:close |flip )?(?:\S+ )*?(\S+-PERP)(?= |$)/.exec(lines[0]!)?.[1] : undefined;
  if (most) {
    const top = [...s.pos].sort((a, b) => Number(mul(b.cost, a.lev) - mul(a.cost, b.lev) > ZERO) * 2 - 1)[0];
    if (top && top.market !== most) return { words: 'The most of your own money, or the biggest one?', next: [top.market, most].map((m) => lines[0]!.replace(most, m)) }; // prettier-ignore
  }
  // "I'd rather own a bit more spot Bitcoin, 0.002 coins": the coin, and no trade.
  const perp = lines.length === 1 ? /^(?:if [^,]*, )?(?:long|short) (?:exactly [\d.]+ )?(\S+)-PERP(?= |$)/.exec(lines[0]!)?.[1] : undefined;
  if (perp && OWN_IT.test(sentence) && !TRADES.test(sentence) && all.some((m) => m.kind === 'spot' && m.base === baseOf(`${perp}-X`)))
    return { words: `The ${baseOf(`${perp}-X`)} coin itself, or a trade in it?` };
  // "My Hype bet may grow by 40 dollars": a bigger trade, and not a safer one.
  const safer = lines.length === 1 ? /^add \$([\d.]+) margin to (\S+)$/.exec(lines[0]!) : null,
    whose = safer && s.pos.find((p) => p.market === safer[2]);
  if (safer && whose && !SAFER.test(sentence))
    return {
      words: `$${safer[1]!} more in the ${baseOf(safer[2]!)} trade, or only behind it as margin?`,
      next: [`${whose.dir === 1 ? 'long' : 'short'} ${safer[2]!} $${safer[1]!}`, lines[0]!],
    };
  // "My Solana long is 400 dollars too big": then no more of it.
  if (lines.some((l) => /^(?:long|short|buy) /.test(l)) && TOO_BIG.test(sentence) && !MORE.test(sentence))
    return { words: 'How much of it should go?' };
  // "Between my Link and my Hype coins, liquidate the Link ones": sold, and nothing bought.
  if (lines.some((l) => l.startsWith('buy ')) && SELLS.test(sentence) && !BUYS.test(sentence)) return { words: 'Sell it, or buy it?' };
  // "Buy 100 of ADA": so many, or dollars.
  const much = lines.length === 1 ? /^(?:buy|long|short) (\S+) \$([\d.]+)/.exec(lines[0]!) : null,
    price = much && look.mark(much[1]!);
  if (much && price && !DOLLARS.test(sentence)) {
    const n = parse(much[2]!),
      // In figures: "a hundred of Link" is money to everybody.
      of = [...sentence.matchAll(patterned(`(?<![\\d.,$€%])(?<n>${FIG}) (?:of|von) (?:the |some )?(?=${NAMES}(?!\\p{L}))`, 'giu'))],
      same = of.some((m) => /^\d+(?:\.\d+)?$/.test(plain(m.groups!['n']!)) && parse(plain(m.groups!['n']!)) === n),
      // "Ether, say fifty".
      say = /(?<!\p{L})(?:say|sagen wir(?: mal)?) (?:\p{L}+|\d[\d.,]*)[\s.!?]*$/iu.test(sentence) && / \$[\d.]+$/.test(lines[0]!);
    // So many that nobody here could pay for them: dollars.
    if ((same || say) && !(s.money && s.money.equity > ZERO && mul(n, price) > mul(s.money.equity, parse('3'))))
      return {
        words: `${text(n)} ${baseOf(much[1]!)}, or $${text(n)} of it?`,
        next: [lines[0]!.replace(` ${much[1]!} $${much[2]!}`, ` exactly ${much[2]!} ${much[1]!}`), lines[0]!],
      };
  }
  // "Buy 100 Link at 7, stop 6": the same question, whatever else is said with it.
  const so = lines.length === 1 ? /^(?:buy|long|short) exactly (\d+[05]) (\S+)/.exec(lines[0]!) : null,
    each = so && look.mark(so[2]!);
  if (so && each && parse(so[1]!) >= parse('20') && !DOLLARS.test(sentence)) {
    const n = parse(so[1]!),
      told = [...sentence.matchAll(SO_MANY_OF)].some((m) => plain(m.groups!['n']!) === so[1]),
      // What they have of it already is no sum of money.
      theirs = [...s.coins.map((c) => c.amount), ...s.pos.map((p) => p.size)].includes(n),
      dear = s.money !== null && s.money.equity > ZERO && mul(n, each) > mul(s.money.equity, parse('3'));
    if (told && !theirs && !dear)
      return {
        words: `${so[1]!} ${baseOf(so[2]!)}, or $${so[1]!} of it?`,
        next: [lines[0]!, lines[0]!.replace(` exactly ${so[1]!} ${so[2]!}`, ` ${so[2]!} $${so[1]!}`)],
      };
  }
  const open = lines.length === 1 && /^(?:long|short|buy) /.test(lines[0]!) ? lines[0]! : null;
  if (open) {
    const [, size, lev] = / \$([\d.]+)(?: (\d+)x)?/.exec(open) ?? [],
      m = AS_MARGIN.exec(figured)?.groups,
      n = plain(m?.['a'] ?? m?.['b'] ?? '');
    // "With a margin of 80 at five times": what is put behind it, and never the whole size.
    if (size && lev && lev !== '1' && /^\d+(?:\.\d+)?$/.test(n) && parse(n) === parse(size))
      return {
        words: `Is $${size} the margin, or the whole size?`,
        next: [open.replace(`$${size}`, `$${text(parse(size) * BigInt(lev))}`), open],
      };
    // "… and keep the leverage at three": it has to stand in the order.
    if (!/ \d+x(?: |$)/.test(open) && LEVERED.test(figured)) return { words: 'Which leverage?' };
    // "Take the profit when 80 is reached" is no stop.
    if (/ stop [\d.]/.test(open) && !/ target /.test(open) && AT_PROFIT.test(sentence) && !AT_LOSS.test(sentence))
      return { words: 'Is that the stop, or where the profit is taken?' };
    // "Use a quarter for Hype": of what, nobody said.
    if (A_PART.test(open) && PART_FOR.test(sentence)) return { words: 'That part of what: of your free money?' };
  }
  // "The Bitcoin trade off, the coins aren't to be touched": they never go.
  for (const l of lines) {
    const m = /^close (?:\S+ )*?(\S+)-(USDC|PERP)$/.exec(l),
      base = m ? baseOf(`${m[1]!}-X`) : '';
    if (!m || lines.some((k) => k !== l && k.startsWith('close ') && k.includes(`${m[1]!}-`))) continue;
    if ((m[2] === 'USDC' ? COINS_STAY : TRADE_STAYS).test(sentence) && !(m[2] === 'USDC' ? TRADE_STAYS : COINS_STAY).test(sentence))
      return {
        words: `Your ${base} coins or the ${base} trade?`,
        next: [l.replace(/-USDC$/, '-PERP'), l.replace(/-PERP$/, '-USDC')],
      };
  }
  return null;
}
