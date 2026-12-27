/**
 * What only this account can tell: "the one that's down nine bucks", "the six hype I've got", "make the 45k bid 46k". Each is said again with the market
 * it means, before any rule reads the sentence. Where more than one of theirs fits, the words stay as they were said.
 */
import type { Market, MarketId } from '../../plug';
import { ONE, parse, ZERO, type Amount, type Mine } from './seen';
import type { Coin, Figure, Taken } from './talk-words';

const DOWN = /(?:^| )(?:down|minus|loss|losses|verlust|losing|lost|red|roten?|hinten|miese[nrs]?|behind|loses|verliert|negative)(?= |$)/,
  UP =
    /(?:^| )(?:up|plus|profit|profits|gewinn|gain|gains|green|gruenen?|vorne|ahead|making|makes|made|positive|gemacht|macht|bringt)(?= |$)/;
const ELSE = /(?:^| )(?:stop|stopp|target|tp|sl|ziel|kursziel|profit|alert|tell|ping|remind|notify|bescheid|melde?|warn)(?= |$)/;
const MOVES =
  /(?:^| )(?:make|change|switch|move|mach|mache|machen|macht|setz\w*|leg\w*|zieh\w*|schieb\w*|verschieb\w*|bring|raise|lower|bump|draus|daraus|sondern|statt|anstatt|instead|tippfehler|typo|mistake|wrong|falsch|aender\w*|anpassen|hoch|runter|rauf|up|down|nimm|new|neue[nrs]?|lieber|better|besser|adjust|update|edit|amend|korrigier\w*|heb\w*|senk\w*|tief|low|high|hoeher|higher|tiefer)(?= |$)/;
/** "The btc buy", "my bid", "die Kauforder": what waits, and no wish to buy. */
const WAITING =
  /(?:^| )(?:orders?|bids?|auftrag|kauforder|limitorder|kaufauftrag|bestellung|gebot|kauflimit|(?:the|my|that|this|den|der|dem|die|beim|vom|mein\w*)(?: M\d+)? (?:buy|kauf|limit)|M\d+ (?:buy|kauf|limit)(?= (?:at|bei|from|von|to|auf|bitte|order)| N| D|$)|(?:doch )?(?:nicht|not) (?:bei|at|for|fuer|zu)(?= [ND])|(?:bei|von|an) (?:dem|der|den) (?:fuer|bei|zu|at)(?= [ND])|the one (?:for|at)(?= [ND]))(?= |$)/;

const near = (a: Amount, b: Amount, by: bigint): boolean => (a > b ? a - b : b - a) * by <= b;
const figureAt = (figures: readonly Figure[], word: string | undefined): Figure | null => {
  const m = /^[A-Z](\d+)$/.exec(word ?? '');
  return m ? (figures[Number(m[1])] ?? null) : null;
};

export function minded(s: Mine, all: readonly Market[], given: Taken): Taken {
  const figures = [...given.figures],
    coins: Coin[] = [...given.coins],
    baseOf = (id: MarketId): string | undefined => all.find((m) => m.id === id)?.base,
    /** This market as a name that was said. */
    named = (id: MarketId): string => {
      const base = baseOf(id),
        at = coins.findIndex((c) => c.ms.length > 0 && c.ms.every((m) => m.base === base));
      return `M${at >= 0 ? at : coins.push({ said: (base ?? id).toLowerCase(), ms: all.filter((m) => m.base === base) }) - 1}`;
    };
  let text = given.text;
  // Said in cents once, and in cents after that: "58 cents, take profit at 50".
  if (figures.some((f) => f.is === 'D' && f.v < ONE && f.v > ZERO))
    for (const [i, f] of figures.entries())
      if (f.is === 'N' && f.v >= ONE && f.v < 100n * ONE && !f.or.length) figures[i] = { ...f, or: [f.v / 100n] };
  // "Seven dollars and fifty cents."
  text = text.replace(/ D(\d+) (?:und|and) D(\d+)(?= )/g, (hit, a: string, b: string) => {
    const [x, y] = [figures[Number(a)]!, figures[Number(b)]!];
    return x.v >= ONE && x.v % ONE === ZERO && y.v < ONE ? ` D${figures.push({ is: 'D', v: x.v + y.v, or: [] }) - 1}` : hit;
  });

  // ---- "the one that's down nine bucks", "der Trade mit den 18 Dollar Gewinn"
  text = text.replace(
    / (?:(?:the|that|this|den|die|das|dem|der|my|mein\w*|your) )*(?:one|trade|position|posi|coin|ding|thing|die|der|den|das)(?: ,)?((?: (?:that|which|thats|whichs|die|der|das|mit|with|den|dem|showing|has|hat|is|ist|im|in|currently|gerade|grad|was|the|a|about|by|around|etwa|rund|so|like|just|only|up|down|minus|plus|loss|gain|profit|gewinn|verlust|making|losing|sitting|at|bei|steht|liegt|of|von|knapp|noch))+) D(\d+)((?: (?:up|down|im|in|the|minus|plus|gewinn|verlust|profit|loss|red|green|roten?|gruenen?|hinten|vorne|steht|ist|liegt|macht|gemacht|hat|behind|ahead|der|den|miesen))*)(?= )/g,
    (hit, before: string, fig: string, behind: string) => {
      const words = `${before}${behind}`,
        way = DOWN.test(words) ? -1 : UP.test(words) ? 1 : 0,
        v = figures[Number(fig)]!.v;
      if (!way) return hit;
      const those = s.pos.filter(
        (p) =>
          p.profit !== undefined && (way < 0 ? p.profit < ZERO : p.profit > ZERO) && near(p.profit < ZERO ? -p.profit : p.profit, v, 25n),
      );
      return those.length === 1 ? ` my ${named(those[0]!.market)} trade` : hit;
    },
  );
  // ---- "on those six hype I've got", "the one with six coins": all there is of it
  const sizeOf = (base: string | undefined): Amount[] => [
    ...s.pos.filter((p) => baseOf(p.market) === base).map((p) => p.size),
    ...s.coins.filter((c) => baseOf(c.market) === base).map((c) => c.amount),
  ];
  const got =
    '(?: (?:that |which |die )?(?:ive got|i have|i got|i hold|i own|ich hab|ich habe|ich halte)(?: (?:open|offen|running|there))*)?';
  text = text.replace(
    new RegExp(
      ` (on|for|of|from|off|behind|to|bei|auf|fuer|von|vom|aus|hinter|with|mit|zu|out of)((?: (?:the|those|these|my|that|this|den|dem|die|meine[nr]?|diesen?))+) ([NS]\\d+)(?: (?:coins?|a|an|of|stueck))* (M\\d+)(?: (?:long|short))?${got}(?= )`,
      'g',
    ),
    (hit, prep: string, _x: string, fig: string, m: string) => {
      const f = figureAt(figures, fig)!,
        base = coins[Number(m.slice(1))]?.ms[0]?.base;
      return sizeOf(base).some((v) => v === f.v) ? ` ${prep} my ${m}` : hit;
    },
  );
  text = text.replace(
    new RegExp(
      ` (?:that|this|those|these|diese[nr]?) ([NS]\\d+)(?: (?:coins?|a|an|of|stueck))* (M\\d+)(?: (?:long|short))?${got}(?= )`,
      'g',
    ),
    (hit, fig: string, m: string) => {
      const f = figureAt(figures, fig)!,
        base = coins[Number(m.slice(1))]?.ms[0]?.base;
      return sizeOf(base).some((v) => v === f.v) ? ` my ${m}` : hit;
    },
  );
  text = text.replace(
    / (?:the |that |die |den |der )?(?:one|trade|position|die|der|den)(?: (?:with|mit|that has|where i have|of))+(?: (?:the|den))? N(\d+) (?:coins?|stueck)(?= )/g,
    (hit, fig: string) => {
      const v = figures[Number(fig)]!.v,
        those = s.pos.filter((p) => p.size === v);
      return those.length === 1 ? ` my ${named(those[0]!.market)} trade` : hit;
    },
  );

  // "As many link as I have already."
  text = text.replace(
    / (?:(?:noch|nochmal|noch ?mal|again|another|the same|genau|exactly|genauso|ebenso) )*(?:so viele?|as many|as much|the same amount of) (M\d+)(?: ,)? (?:wie|as)(?: (?:ich|i|ive))(?: (?:schon|already|bereits|noch|jetzt|got|eh|ja))* (?:hab|habe|have|own|got|besitze|halte|hold)(?: (?:already|now|jetzt|schon|at the moment))?(?= )/g,
    (hit, m: string) => {
      const base = coins[Number(m.slice(1))]?.ms[0]?.base,
        there = sizeOf(base);
      return there.length === 1 ? ` N${figures.push({ is: 'N', v: there[0]!, or: [] }) - 1} ${m}` : hit;
    },
  );

  // ---- "make the 45k bid 46k": an order that waits, by its price
  const words = text.trim().split(/\s+/);
  for (const o of s.orders) {
    if (!o.price || o.side === undefined) continue;
    const at = parse(o.price),
      is = (f: Figure | null): boolean => !!f && (f.is === 'N' || f.is === 'D') && [f.v, f.v * 1000n, ...f.or].some((v) => v === at),
      i = words.findIndex((w) => is(figureAt(figures, w)));
    if (i < 0 || s.orders.filter((x) => x.price && parse(x.price) === at).length !== 1) continue;
    const base = baseOf(o.market),
      other = (w: string): boolean => /^M\d+$/.test(w) && !coins[Number(w.slice(1))]!.ms.some((m) => m.base === base),
      price = (w: string): boolean => {
        const f = figureAt(figures, w);
        return !!f && (f.is === 'N' || f.is === 'D') && [f.v, f.v * 1000n, ...f.or].some((v) => v !== at && near(v, at, 4n));
      };
    // Where this thought begins, and where the new price stands behind it or before it.
    let from = i;
    while (from > 0 && !/^(?:[.!?]|and|und|then|dann)$/.test(words[from - 1]!)) from--;
    const behind = words.findIndex((w, k) => k > i && k < i + 18 && price(w)),
      before = words.findLastIndex((w, k) => k < i && k >= Math.max(0, i - 12) && price(w));
    let to = -1,
      now = -1;
    if (behind > 0) [now, to] = [behind, behind];
    else if (
      before >= 0 &&
      /(?:^| )(?:instead of|statt|anstatt|rather than|not|nicht|from|von|dont think .*|glaub nicht .*)(?: [a-z]+){0,5}$/.test(
        words.slice(before + 1, i).join(' '),
      )
    ) {
      [now, to] = [before, i];
      while (from > 0 && from > before - 12 && !/^(?:[.!?]|and|und|then|dann)$/.test(words[from - 1]!)) from--;
      from = Math.min(from, before);
      while (from > 0 && !/^(?:[.!?]|and|und|then|dann)$/.test(words[from - 1]!)) from--;
    } else continue;
    const span = words.slice(from, to + 1),
      tail = words
        .slice(to + 1, to + 5)
        .join(' ')
        .split(/ ?[,.!?]| (?:and|und) /)[0]!,
      said = [...span, tail].join(' '),
      step = figureAt(figures, words[now])!,
      moved = [step.v, step.v * 1000n, ...step.or].find((v) => v !== at && near(v, at, 4n))!,
      // Any other number in between would be lost, unless it says how far it goes.
      extra = span.filter(
        (w, k) =>
          /^[A-Z]\d+$/.test(w) &&
          !w.startsWith('M') &&
          from + k !== i &&
          from + k !== now &&
          !is(figureAt(figures, w)) &&
          !((figureAt(figures, w)?.v ?? ZERO) === (moved > at ? moved - at : at - moved)),
      );
    if (
      extra.length ||
      span.some(other) ||
      ELSE.test(` ${said} `) ||
      !WAITING.test(` ${said} `) ||
      !(MOVES.test(` ${said} `) || / (?:to|auf|nach) [ND]\d+$/.test(` ${span.join(' ')}`))
    )
      continue;
    const drop =
      /^(?:(?:draus|daraus|hoch|runter|rauf|please|bitte|instead|legen|setzen|machen|ziehen|verschieben|aendern|raufsetzen|hochsetzen|runtersetzen|stattdessen|lieber|kaufen)(?: |$))+/
        .exec(`${words.slice(to + 1, to + 5).join(' ')} `)?.[0]
        .trim()
        .split(' ').length ?? 0;
    words.splice(from, to + 1 - from + drop, 'aendere', 'die', named(o.market), 'order', 'auf', words[now]!);
    text = ` ${words.join(' ')} `;
    break;
  }
  // ---- "bring my btc down to 500 bucks": so much of it stays
  text = text.replace(
    / (?:bring|get|take|cut|reduce|lower|scale|trim|shrink|run|bring\w*|fahr\w*|reduzier\w*|schraub\w*|dampf\w*|stutz\w*)((?: (?:the|my|den|die|das|mein\w*|mal|bitte|position|trade|long|short|size|on|in|back|whole))*) (M\d+)((?: (?:position|trade|long|short|size|mal|bitte|back))*) (?:down|back|runter|zurueck)(?: (?:down|back|bis|wieder))* (?:to|auf)(?: (?:about|just|only|like|etwa|nur|around|roughly|noch|so))* ([ND]\d+)(?= )/g,
    (hit, _a: string, m: string, _b: string, fig: string) => {
      const f = figureAt(figures, fig)!,
        base = coins[Number(m.slice(1))]?.ms[0]?.base,
        p = s.pos.find((x) => baseOf(x.market) === base),
        mark = p && p.size > ZERO ? (p.cost * ONE) / p.size : null;
      // Worth less than the trade, and nowhere near the price of one.
      if (!p || mark === null || f.v * ONE >= p.size * mark || f.v * 3n > mark) return hit;
      return ` trim my ${m} to D${figures.push({ is: 'D', v: f.v, or: [] }) - 1}`;
    },
  );
  // ---- "I don't want to buy btc at 45 any more": the order that waits for it
  text = text.replace(
    / (?:(?:i|ich|we|wir) )?(?:(?:dont|do not|no longer|not)(?: (?:really|actually))? (?:want to|wanna|want|need to)(?: (?:buy|get|bid(?: for)?))?(?: (?:any|the|my|that))* (M\d+)(?: (?:at|for|bei) [ND]\d+)?(?: (?:anymore|any more|any longer|after all|now))|(?:will|moechte|wills|wuerd|brauch)(?: (?:ich|den|die|das|keine?n?))* (M\d+)(?: (?:fuer|bei|zu|um) [ND]\d+)? (?:doch |jetzt )?(?:nicht mehr|nimmer|nicht)(?: (?:kaufen|haben|holen))?)(?= (?:[,.!]|and|und|$))/g,
    (hit, a?: string, b?: string) => {
      const m = (a ?? b)!,
        base = coins[Number(m.slice(1))]?.ms[0]?.base,
        those = s.orders.filter((o) => baseOf(o.market) === base);
      if (those.length !== 1 || those[0]!.side !== 'buy' || !/ (?:buy|bid|kaufen|get|holen|N\d+|D\d+)/.test(hit)) return hit;
      const n = /[ND]\d+/.exec(hit)?.[0],
        f = figureAt(figures, n),
        at = those[0]!.price ? parse(those[0]!.price) : null;
      return f && (at === null || ![f.v, f.v * 1000n, ...f.or].includes(at)) ? hit : ` cancel my ${m} order`;
    },
  );
  // ---- "move the 47,100 up to 48,000", "den Verkauf bei 53.000 auf 54.500": a stop or a target, by where it stands
  const now0 = text.trim().split(/\s+/),
    levels = s.pos.flatMap((p) => [
      ...(p.stop ? [{ what: 'stop', at: p.stop.price, market: p.market }] : []),
      ...(p.target ? [{ what: 'target', at: p.target.price, market: p.market }] : []),
    ]);
  for (const [i, w] of now0.entries()) {
    const f = figureAt(figures, w);
    if (!f || (f.is !== 'N' && f.is !== 'D')) continue;
    const all0 = [f.v, f.v * 1000n, ...f.or],
      hits = levels.filter((l) => all0.includes(l.at));
    if (hits.length !== 1 || s.orders.some((o) => o.price && all0.includes(parse(o.price)))) continue;
    const l = hits[0]!,
      j = now0.findIndex(
        (x, k) =>
          k > i &&
          k < i + 8 &&
          ((g) => !!g && (g.is === 'N' || g.is === 'D') && [g.v, g.v * 1000n, ...g.or].some((v) => v !== l.at && near(v, l.at, 4n)))(
            figureAt(figures, x),
          ),
      );
    if (j < 0) continue;
    let from = i;
    while (from > 0 && !/^(?:[,.!?]|and|und|then|dann|bitte|please)$/.test(now0[from - 1]!)) from--;
    const span = now0.slice(from, j + 1),
      said = ` ${span.join(' ')} `,
      other = l.what === 'stop' ? / (?:target|tp|ziel|kursziel|profit|takeprofit) / : / (?:stop|stopp|sl|stoploss) /;
    if (span.some((x) => /^M\d+$/.test(x) && !coins[Number(x.slice(1))]!.ms.some((m) => m.base === baseOf(l.market)))) continue;
    if (span.some((x, k) => /^[A-Z]\d+$/.test(x) && !x.startsWith('M') && from + k !== i && from + k !== j)) continue;
    if (
      other.test(said) ||
      / (?:order|bid|alert|tell|ping|buy|kauf|long|short|rises?|falls?|wenn|if|when) /.test(
        said.replace(/ (?:my|the|mein\w*|den|dem|der|on|vom|beim) (?:[a-z]+ )?(?:M\d+ )?(?:long|short) /g, ' '),
      ) ||
      !/ (?:to|auf|nach) (?:[a-z]+ ){0,2}[ND]\d+ $/.test(said)
    )
      continue;
    if (
      !/ (?:stop|stopp|sl|stoploss|target|tp|ziel|kursziel|verkauf|sale|sell|exit|ausstieg|takeprofit) /.test(said) &&
      !/^(?:the|den|die|das|my|that)$/.test(now0[i - 1] ?? '')
    )
      continue;
    now0.splice(from, j + 1 - from, 'set', l.what, 'of', named(l.market), 'to', now0[j]!);
    text = ` ${now0.join(' ')} `.replace(
      /( to [ND]\d+) (?:anheben|hochsetzen|hochziehen|setzen|legen|ziehen|verschieben|aendern|raufsetzen|runtersetzen|senken|hoch|runter|rauf)(?= )/,
      '$1',
    );
    break;
  }
  // "I don't need the stop at 1500 any more", "weg mit dem Stopp bei fünfzehnhundert": the one that stands there.
  text = text.replace(
    / (?:[^ ,.]+ ){0,6}?(stop|stopp|stoploss|sl|target|ziel|tp|takeprofit)(?: (?:loss|order))?(?: (?:von|bei|at|of|on|for|auf|the|der|die))+ ([ND]\d+)(?: [^ ,.MNDC]+){0,7}(?: ,(?: [^ ,.MNDC]+){1,6})?(?= (?:[,.]|$|and|und))/g,
    (hit, what: string, fig: string) => {
      if (
        !/ (?:weg|raus|loesch\w*|entfern\w*|remove|off|delete|kill|cancel|scrap|lose|drop|out|rid|no longer|nicht mehr|doch nicht|anymore|any more|streich\w*|storn\w*)(?= |$)/.test(
          hit,
        ) ||
        / (?:M\d+|to|nach|statt|instead)(?= |$)/.test(hit)
      )
        return hit;
      const f = figureAt(figures, fig)!,
        kind = what.startsWith('s') ? 'stop' : 'target',
        those = levels.filter((l) => l.what === kind && [f.v, f.v * 1000n, ...f.or].includes(l.at));
      return those.length === 1 ? ` ${named(those[0]!.market)} no ${kind}` : hit;
    },
  );
  // "The one that's short", where only one is.
  text = text.replace(
    / (?:the|that|my|den|die|der|dem) (?:(?:one|trade|position|ones) (?:thats|that is|which is|that i am|im) (long|short)|(long|short) one)(?= )/g,
    (hit, a?: string, b?: string) => {
      const those = s.pos.filter((p) => (p.dir === 1) === ((a ?? b) === 'long'));
      return those.length === 1 ? ` my ${named(those[0]!.market)} trade` : hit;
    },
  );
  // "Btc long, take 300 off it": the one that is there.
  text = text.replace(
    /^ (?:(?:my|the|mein\w*|der|den|die|please|bitte|so|ok|okay|also|and|now|then) )*(M\d+) (long|short) (?:,|:|\.|-) (?=(?:please |bitte |just |mal |can you |now |jetzt )*(?:take|close|move|trim|halve|sell|cut|add|reduce|nimm|mach|zieh\w*|schliess\w*|halbier\w*|verkauf\w*|flip|dreh\w*|hol|get|lock|half|haelfte|zu|raus|out) )(?!.*\b(?:buy|kauf\w*)\b)/,
    (hit, m: string, side: string) =>
      s.pos.some((p) => baseOf(p.market) === coins[Number(m.slice(1))]?.ms[0]?.base && (p.dir === 1) === (side === 'long'))
        ? ` my ${m} , `
        : hit,
  );
  // "200 on gold short stop 2 % above": the stop of what is being opened, and not of a short that nobody has.
  text = text.replace(
    / (M\d+) (long|short) (?=(?:with |mit |und |and )?(?:(?:a|the|ein\w*|nem|nen) )?(?:stop|stopp|stoploss|sl|target|tp|ziel|kursziel|takeprofit|take profit) )/g,
    (hit, m: string, side: string, at: number, whole: string) => {
      const base = coins[Number(m.slice(1))]?.ms[0]?.base,
        there = s.pos.some((p) => baseOf(p.market) === base && (p.dir === 1) === (side === 'long')),
        before = whole.slice(0, at),
        sum = / [NDSC]\d+(?: (?:auf|of|in|on|von|worth|dollars?|coins?|fuer|for|mit|with|the|den|a|an|nen|n|einen?|stueck))*$/.test(before);
      return !/ (?:my|mein\w*|the|den|der|dem|die|beim|vom|on|auf|bei|for|fuer)$/.test(
        before.replace(/ [NDSC]\d+(?: (?:auf|on|in|of))?$/, ' '),
      ) &&
        (sum || !there)
        ? ` ${m} ${side} , `
        : hit;
    },
  );
  return { ...given, text, figures, coins };
}
