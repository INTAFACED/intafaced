/**
 * What only this account can tell: "the one that's down nine bucks", "the six hype I've got", "make the 45k bid 46k". Each is said again with the market
 * it means, before any rule reads the sentence. Where more than one of theirs fits, the words stay as they were said.
 */
import { patterned } from './patterns';
import type { Market, MarketId } from '../../plug';
import { mul, ONE, parse, toStep, ZERO, type Amount, type Mine } from './seen';
import { plainer } from './talk-asides';
import { inSteps } from './talk-parts';
import { settled } from './talk-several';
import { dollarsLost } from './talk-loss';
import { addedTo, worthOf } from './talk-worth';
import type { Coin, Figure, Taken } from './talk-words';

const DOWN = /(?:^| )(?:down|minus|loss|losses|verlust|losing|lost|red|roten?|hinten|miese[nrs]?|behind|loses|verliert|negative)(?= |$)/,
  UP =
    /(?:^| )(?:up|plus|profit|profits|gewinn|gain|gains|green|gruenen?|vorne|ahead|making|makes|made|positive|gemacht|macht|bringt)(?= |$)/;
const ELSE = /(?:^| )(?:stop|stopp|target|tp|sl|ziel|kursziel|profit|alert|tell|ping|remind|notify|bescheid|melde?|warn)(?= |$)/;
const MOVES =
  /(?:^| )(?:make|change|switch|move|mach|mache|machen|macht|setz\w*|leg\w*|zieh\w*|schieb\w*|verschieb\w*|bring|raise|lower|bump|draus|daraus|sondern|statt|anstatt|instead|tippfehler|typo|mistake|wrong|falsch|aender\w*|anpassen|hoch|runter|rauf|up|down|nimm|new|neue[nrs]?|lieber|better|besser|adjust|update|edit|amend|korrigier\w*|heb\w*|senk\w*|tief|low|high|hoeher|higher|tiefer)(?= |$)/;
/** Words of another wish than a step for a price that stands. */
const NO_STEP =
  / (?:add|margin|marge|leverage|hebel|close|schliess\w*|sell|verkauf\w*|aufstock\w*|nachleg\w*|profit|long|short|below|above|under|over|unter|ueber|unterhalb|oberhalb|away|abstand|entry|einstieg|kurs|current price|market|loss|verlust|if|wenn|when|falls|sobald) /;
/** "The btc buy", "my bid", "die Kauforder": what waits, and no wish to buy. */
const WAITING =
  /(?:^| )(?:orders?|bids?|auftrag|kauforder|limitorder|kaufauftrag|bestellung|gebot|kauflimit|(?:the|my|that|this|den|der|dem|die|beim|vom|mein\w*)(?: M\d+)? (?:buy|kauf|limit)|M\d+ (?:buy|kauf|limit)(?= (?:at|bei|from|von|to|auf|bitte|order)| N| D|$)|(?:doch )?(?:nicht|not) (?:bei|at|for|fuer|zu)(?= [ND])|(?:bei|von|an) (?:dem|der|den) (?:fuer|bei|zu|at)(?= [ND])|the one (?:for|at)(?= [ND]))(?= |$)/;

const near = (a: Amount, b: Amount, by: bigint): boolean => (a > b ? a - b : b - a) * by <= b;
const figureAt = (figures: readonly Figure[], word: string | undefined): Figure | null => {
  const m = /^[A-Z](\d+)$/.exec(word ?? '');
  return m ? (figures[Number(m[1])] ?? null) : null;
};

export function minded(s: Mine, all: readonly Market[], taken: Taken, mark: (id: MarketId) => Amount | null = () => null): Taken {
  const given = plainer(taken),
    figures = [...given.figures],
    coins: Coin[] = [...given.coins],
    baseOf = (id: MarketId): string | undefined => all.find((m) => m.id === id)?.base,
    /** This market as a name that was said. */
    named = (id: MarketId): string => {
      const base = baseOf(id),
        at = coins.findIndex((c) => c.ms.length > 0 && c.ms.every((m) => m.base === base));
      return `M${at >= 0 ? at : coins.push({ said: (base ?? id).toLowerCase(), ms: all.filter((m) => m.base === base) }) - 1}`;
    };
  /** The one that has the most or the least of something. Null: two of them have as much. */
  const ranked = (those: readonly Mine['pos'][number][], of: (p: Mine['pos'][number]) => Amount, least: boolean): string | null => {
    const [a, b] = [...those].sort((x, y) => (of(x) === of(y) ? 0 : of(x) < of(y) === least ? -1 : 1));
    return a && those.length > 1 && of(a) !== of(b!) ? ` my ${named(a.market)} trade` : null;
  };
  // "Out of link, into sol", "link for 100 …, no, skip the link": a word that could be something else is the coin they hold, or the one they name later on.
  let known = given.text;
  for (const [n, c] of given.coins.entries())
    if (/^(?:LINK|NEAR)$/.test(c.ms[0]?.base ?? ''))
      known = known.replace(patterned(` ${c.ms[0]!.base.toLowerCase()}(?= (?!(?:to|zu|the|N\\d+)(?: |$)))`, 'g'), ` M${n}`);
  if (s.coins.some((c) => baseOf(c.market) === 'LINK') || s.pos.some((p) => baseOf(p.market) === 'LINK'))
    known = known.replace(
      / (out of|aus|my|mein\w*|sell|verkauf\w*|close|swap|tausch\w*|from|vom|ganzen|all|half|haelfte|viel|viele|S\d+)( coins?| of| von)? link(?= (?!to |zu ))/g,
      (_hit, w: string, more: string | undefined) =>
        ` ${w}${more ?? ''} ${named((s.coins.find((c) => baseOf(c.market) === 'LINK') ?? s.pos.find((p) => baseOf(p.market) === 'LINK'))!.market)}`,
    );
  // "Verkauf mein link und kauf dafür near."
  known = known.replace(
    / (dafuer|davon|damit|into|gegen) near(?= (?:[,.!?]|$|rein|coins?|kaufen))/g,
    (_hit, w: string) => ` ${w} ${named(all.find((m) => m.base === 'NEAR')?.id ?? ('NEAR-USDC' as MarketId))}`,
  );
  let text = worthOf(s, settled(inSteps(s, known, figures, coins, mark), figures, coins), figures, coins, named, mark);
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
    / (?:(?:(?:the|that|this|den|die|das|dem|der|my|mein\w*|your|beim|vom) )+(?:one|trade|position|posi|coin|ding|thing|long|short|die|der|den|das|dem)|one|die|der|den|das|dem)(?: ,)?((?: (?:that|which|da|says|shows|zeigt|hier|insgesamt|total|schon|already|thats|whichs|die|der|das|mit|with|den|dem|showing|has|hat|is|ist|im|in|currently|gerade|grad|was|the|a|about|by|around|etwa|rund|so|like|just|only|up|down|minus|plus|loss|gain|profit|gewinn|verlust|making|losing|sitting|at|bei|steht|liegt|of|von|knapp|noch|im|i|am|ich|bin|wo|where|for|mir|me|brings?|bringt))+) ([DN]\d+)((?: (?:on|bin|drauf|up|down|im|in|the|minus|plus|gewinn|verlust|profit|loss|red|green|roten?|gruenen?|hinten|vorne|steht|ist|liegt|macht|gemacht|hat|behind|ahead|der|den|miesen))*)(?= )/g,
    (hit, before: string, fig: string, behind: string) => {
      const words = `${before}${behind}`,
        way = DOWN.test(words) ? -1 : UP.test(words) ? 1 : 0,
        v = figures[Number(fig.slice(1))]!.v;
      if (!way) return hit;
      const those = s.pos.filter(
        (p) =>
          p.profit !== undefined && (way < 0 ? p.profit < ZERO : p.profit > ZERO) && near(p.profit < ZERO ? -p.profit : p.profit, v, 25n),
      );
      return those.length === 1 ? ` my ${named(those[0]!.market)} trade` : hit;
    },
  );
  const further = (from0: string): string => {
    // "Knock five hundred off the take profit on bitcoin."
    const from = from0.replace(
      / (?:knock|shave|chop|take) ([ND]\d+) (?:off|from) (?:(?:of|the|my) )*(stop loss|stop|stoploss|sl|target|tp|take profit|takeprofit)(?: (?:on|of|for|from) (?:(?:the|my) )*(M\d+))?(?= )/,
      (_hit, fig: string, what: string, m?: string) =>
        ` move the ${what.startsWith('s') ? 'stop' : 'target'}${m ? ` of ${m}` : ''} ${fig} lower`,
    );
    const names = [...new Set([...from.matchAll(/ M(\d+)(?= )/g)].map((m) => Number(m[1])))],
      what =
        / (?:order|orders|bid|kauforder|limitorder|auftrag|limit|kauflimit|gebot|bestellung) /.test(from) ||
        (!/ (?:stop|stopp|target|ziel|tp) /.test(from) && WAITING.test(from))
          ? 'order'
          : / (?:target|ziel|kursziel|tp|takeprofit|take profit) /.test(from)
            ? 'target'
            : 'stop';
    if (names.length > 1 || (what !== 'stop') === / (?:stop|stopp|stoploss|sl) /.test(from)) return from;
    const ours = (id: MarketId): boolean => !names.length || !!coins[names[0]!]?.ms.some((m) => m.base === baseOf(id)),
      there =
        what === 'order'
          ? s.orders.filter((o) => ours(o.market) && o.price).map((o) => ({ at: parse(o.price!), dir: 1 }))
          : s.pos.flatMap((p) => {
              const x = what === 'stop' ? p.stop : p.target;
              return x && ours(p.market) ? [{ at: x.price, dir: p.dir }] : [];
            });
    if (there.length !== 1) return from;
    const { at, dir } = there[0]!,
      UPS = 'higher|hoeher|up|hoch|rauf|raise|raised|raising|increase|heb\\w*|anheb\\w*|hochzieh\\w*|hochsetz\\w*|raufsetz\\w*',
      DOWNS =
        'lower|lowered|tiefer|down|runter|herunter|herab|cheaper|guenstiger|billiger|drop|senk\\w*|runterzieh\\w*|runtersetz\\w*|niedriger',
      way = patterned(` (?:${UPS})(?= )`).test(from)
        ? patterned(` (?:${DOWNS})(?= )`).test(from)
          ? 0
          : 1
        : patterned(` (?:${DOWNS})(?= )`).test(from)
          ? -1
          : what === 'stop' && / (?:tighter|tighten|enger|closer|naeher|nachziehen|nachzieh) /.test(from)
            ? dir
            : what === 'stop' && / (?:wider|weiter weg|lockerer|looser) /.test(from)
              ? -dir
              : 0,
      figs0 = [...from.matchAll(/ ([ND])(\d+)(?= )/g)],
      // "Lower my bid by 500 from the 45,000": the price that stands there already.
      stands = figs0.filter((m) => {
        const f = figures[Number(m[2])]!;
        return [f.v, f.v * 1000n, ...f.or].includes(at);
      }),
      figs = figs0.length === 2 && stands.length === 1 ? figs0.filter((m) => m !== stands[0]) : figs0;
    // "Raise my eth stop by 1 percent", "btc ziel um 2 prozent höher": from where it stands, and not from the price.
    const part =
      / (?:by|um|up|down|higher|lower|another|noch|nochmal|weitere) C(\d+)(?= )/.exec(from) ??
      / C(\d+) (?:higher|hoeher|lower|tiefer|niedriger|tighter|enger|wider)(?= )/.exec(from);
    if (way && part && what !== 'order' && !figs0.length && (from.match(/ [CXRSF]\d+(?= )/g) ?? []).length === 1 && !NO_STEP.test(from)) {
      const p = s.pos.find((x) => ours(x.market) && (what === 'stop' ? x.stop : x.target))!,
        k = coins.flatMap((c) => c.ms).find((x) => x.id === p.market) ?? all.find((x) => x.id === p.market),
        exact = at + (BigInt(way) * at * figures[Number(part[1])]!.v) / (100n * ONE);
      if (exact > ZERO)
        return ` set the ${what} of ${named(p.market)} to N${figures.push({ is: 'N', v: k ? toStep(k, exact) : exact, or: [] }) - 1} `;
    }
    if (
      !way ||
      figs.length !== 1 ||
      (figs === figs0 && NO_STEP.test(from)) ||
      / [CXRSF]\d+ /.test(from) ||
      (figs === figs0 && / (?:buy|kauf|kaufe) (?!order|bid)/.test(from))
    )
      return from;
    const v = figures[Number(figs[0]![2])]!.v;
    // A price is near the one that stands there, and a step is far below it.
    // "Too high, take 52" is where it goes: 52,000.
    if (
      (v < 1000n * ONE && v * 1000n * 4n > at * 3n && v * 1000n * 3n < at * 4n) ||
      / (?:zu|too|bit) (?:hoch|tief|niedrig|high|low|far|close|tight|eng|knapp|weit|nah) /.test(from)
    )
      return from;
    if (v <= ZERO || v * 8n > at || patterned(` (?:to|auf|at|bei|zu|nach) ${figs[0]![1]!}${figs[0]![2]!} `).test(from)) return from;
    const to = `N${figures.push({ is: 'N', v: at + BigInt(way) * v, or: [] }) - 1}`;
    if (figs !== figs0 && names.length < 2) {
      const m0 = names.length
        ? `M${names[0]}`
        : named(
            what === 'order'
              ? s.orders.find((o) => ours(o.market) && o.price)!.market
              : s.pos.find((p) => ours(p.market) && (what === 'stop' ? p.stop : p.target))!.market,
          );
      return what === 'order' ? ` move the ${m0} order to ${to} ` : ` set the ${what} of ${m0} to ${to} `;
    }
    return from.replace(
      patterned(
        `(?: (?:by|um|another|noch|nochmal|weitere|about|etwa|a|another))* [ND]\\d+(?: (?:higher|hoeher|lower|tiefer|niedriger|more|weiter|enger|tighter))?(?: (?:than|als)(?: (?:it|its|is|now|currently|at|the|moment|jetzt|bisher|aktuell|er|ist|gerade|vorher|before))*| from(?: (?:where|it|is|its|now|there|at))+| von(?: (?:da|wo|er|jetzt|ist|aus))+)?(?= )`,
      ),
      ` ${/ (?:den|der|die|mein\w*|ziel|stopp|setz\w*|zieh\w*|leg\w*|mach) /.test(from) ? 'auf' : 'to'} ${to}`,
    );
  };
  // ---- "no wait, short, same amount", "für denselben Betrag noch Ethereum", "gleicher Hebel": what was said a moment ago
  const once = (before: string, is: Figure['is']): string | null => {
    const had = [...new Set([...before.matchAll(patterned(` ${is}(\\d+)(?= )`, 'g'))].map((m) => m[1]!))];
    return had.length === 1 ? `${is}${figures.push({ ...figures[Number(had[0])]! }) - 1}` : null;
  };
  text = text.replace(
    / (?:(?:with|at|mit|the|bei|dem|den|und|and) )*(?:same|gleich\w*|selb\w*|demselben|denselben) (?:leverage|hebel)(?: (?:again|wieder|as before|wie vorher|bitte))?(?= )/g,
    (hit, at: number, whole: string) => {
      const before = `${whole.slice(0, at)} `,
        by = [...before.matchAll(/ (?:leverage|hebel) (?:(?:of|von|auf|at|mit) )?N(\d+)(?= )/g)].map((m) => m[1]!),
        x = once(before, 'X') ?? (by.length === 1 ? `X${figures.push({ ...figures[Number(by[0])]!, is: 'X' }) - 1}` : null);
      return x ? ` ${x}` : hit;
    },
  );
  text = text.replace(
    / (?:(the|for|with|fuer|mit|um|den|die|das|in) )*(?:(?:same|gleichen?|selben?|denselben|dieselbe|demselben|dasselbe) (?:amount|money|sum|size|betrag|summe|geld|einsatz)|(?:genauso|genau so|ebenso|gleich|ebensoviel|genausoviel) viel(?:e|en)?(?: geld)?)(?: (?:again|nochmal|noch|of|in|von|on|fuer|for))*(?= )/g,
    (hit, _p: string | undefined, at: number, whole: string) => {
      const before = `${whole.slice(0, at)} `,
        n = once(before, 'D') ?? (/ D\d+ /.test(before) ? null : once(before, 'N'));
      return n && !/ (?:wie|as) /.test(whole.slice(at + hit.length, at + hit.length + 12))
        ? ` ${n}${/ (?:in|on)$/.test(hit) ? ' in' : ''}`
        : hit;
    },
  );
  // ---- "200 on gold and twice that on silver", "für 200 Bitcoin und für die Hälfte davon Ethereum", "1000 ada, ach nee, die Hälfte reicht"
  const CLOSES =
    / (?:sell|verkauf\w*|close|schliess\w*|zumach\w*|raus|take|nimm|cut|trim|halbier\w*|reduzier\w*|cash|stop|stopp|target|ziel|tp|sl|mach\w* (?:\S+ ){1,6}(?:zu|dicht|weg)) /;
  const portion = (whole: string, at: number, times: (v: Amount) => Amount): string | null => {
    const before = `${whole.slice(0, at)} `,
      n = once(before, / D\d+ /.test(before) ? 'D' : 'N');
    // "At 55" is a price, and nobody halves it.
    if (!n || (n[0] === 'N' && patterned(` (?:at|bei|ab|hits|unter|ueber|below|above|under|over|reaches) ${n} `).test(before))) return null;
    const f = figures[Number(n.slice(1))]!;
    figures[Number(n.slice(1))] = { ...f, v: times(f.v), or: [] };
    return n;
  };
  if (!CLOSES.test(text)) {
    text = text.replace(
      / (?:(?:the|das|mit|with|auf|a|an|nen|einen?) )?(?:(twice|double) (?:that|as much|the amount)|(doppelte|doppelt so viel|X\d+)|(?:S\d+ (?:of |von )?(?:that|as much|davon)|halb so (?:viel|gross\w*)))(?= (?:on|in|into|of|auf|for|fuer|von|bei|M\d+|long|short|[,.])| $)/g,
      (hit, two: string | undefined, zwei: string | undefined, at: number, whole: string) => {
        if (zwei?.startsWith('X')) {
          // "Lieber das Doppelte": twice as much, and no leverage.
          const x = figures[Number(zwei.slice(1))]!;
          if (
            !hit.startsWith(' das X') ||
            (x.v !== 2n * ONE && x.v !== 3n * ONE) ||
            / (?:hebel|leverage|risik\w*|risk) /.test(whole.slice(at, at + hit.length + 14))
          )
            return hit;
          const n = portion(whole, at, (v) => (v * x.v) / ONE);
          return n ? ` ${n}` : hit;
        }
        const part = / S(\d+)/.exec(hit),
          share = part ? figures[Number(part[1])]!.v : ONE / 2n,
          n = portion(whole, at, (v) => (two || zwei ? v * 2n : (v * share) / ONE));
        return n ? ` ${n}` : hit;
      },
    );
    text = text.replace(
      / (?:no|nee|nein|ne|ach|hmm|actually|lieber|wait|warte|doch)(?: ,)?((?: (?:no|nee|nein|ne|ach|hmm|thats|a|lot|actually|lieber|wait|warte|doch|make|it|do|mach|nur|just|only|die|the|half|haelfte))*) S(\d+)(?: (?:reicht|genuegt|is enough|is plenty|will do|does it|of it|that|langt))+(?= )/,
      (hit, _m: string, part: string, at: number, whole: string) => {
        const share = figures[Number(part)]!.v,
          n = portion(whole, at, (v) => (v * share) / ONE);
        return n ? ` no make it ${n}` : hit;
      },
    );
    // "Gimme 25 in doge. Nah, double it."
    text = text.replace(
      / (?:no|nah|nee|nein|ach|actually|wait|hmm|komm)(?: ,)?(?: (?:actually|make|lets|ach|komm|just|mach|wait|,))* (?:double it|double that|verdopple?(?: das| es)?|doppelt so viel)(?=(?: (?:please|bitte))?(?: [.!,])* $)/,
      (hit, at: number, whole: string) => {
        const n = portion(whole, at, (v) => v * 2n);
        return n ? ` no make it ${n}` : hit;
      },
    );
  }
  // ---- "seven and a quarter"
  text = text.replace(
    / N(\d+) (?:and|und) (?:a|an|ein|einen?|nen) S(\d+)(?= (?!of|von|vom|meine\w*|my|mein|the|der|des|M\d))/g,
    (hit, a: string, b: string) => {
      const [x, y] = [figures[Number(a)]!, figures[Number(b)]!];
      return x.v % ONE === ZERO && !x.or.length && y.v < ONE && x.v < 1000n * ONE
        ? ` N${figures.push({ is: 'N', v: x.v + y.v, or: [] }) - 1}`
        : hit;
    },
  );
  // ---- "den Trade mit dem Stopp auf 1.500": the one whose stop or target stands there
  text = text.replace(
    / (?:(?:the|that|this|den|die|das|dem|der|my|mein\w*) )+(?:one|trade|position|posi)(?: ,)?(?: (?:that|which|with|mit|has|hat|der|die|den|dem|its|the|a|its|sein\w*|einem?|whose|dessen))+ (stop|stopp|stoploss|sl|target|ziel|tp|kursziel)(?: (?:at|auf|bei|of|von|is|ist|steht|liegt|sits|hat))* ([ND]\d+)(?: (?:hat|steht|liegt|ist|has))?(?= )/g,
    (hit, what: string, fig: string) => {
      const f = figureAt(figures, fig)!,
        those = s.pos.filter((p) => {
          const at = what.startsWith('s') ? p.stop : p.target;
          return !!at && [f.v, f.v * 1000n, ...f.or].includes(at.price);
        });
      return those.length === 1 ? ` my ${named(those[0]!.market)} trade` : hit;
    },
  );
  // ---- "the two without a stop", "everything that doesn't have one"
  const list = (of: readonly { readonly market: MarketId }[]): string => of.map((p) => `my ${named(p.market)}`).join(' and ');
  text = text.replace(
    / ((?:(?:the|die|den|der|dem|all|alle|allen|both|beide|beiden|two|zwei|three|drei|everything|every|each|jede\w*|alles|trades?|positions?|positionen|ones|one|meine|meinen|my|open|offenen?|of|von|them) )+)(?:, )?(?:(?:that|which|die|wo|where|who|the ones) )*(?:(?:still|noch|currently|gerade|im|i|am|ich) )*(?:without|ohne|(?:dont|do not|doesnt|does not|havent|hasnt|have no|has no|keinen?|noch keinen?)(?: (?:have|has|got|any|yet|even))*)(?: (?:any|a|an|einen?|nen))*(?: (stop|stopp|stoploss|stops|stopps|sl|one)(?: loss)?)(?: (?:yet|haben|hat|habe|drin|gesetzt|set|on it|on them|on))*(?= )/g,
    (hit, who: string, what: string, at: number) => {
      const those = s.pos.filter((p) => !p.stop),
        many = / (?:two|zwei|both|beiden?) /.test(` ${who}`) ? 2 : / (?:three|drei) /.test(` ${who}`) ? 3 : 0,
        single = / (?:one|trade|position) $/.test(` ${who}`) && !/ (?:every|each|jede\w*|all|alle) /.test(` ${who}`);
      if (
        !/ (?:all|alle|allen|both|beiden?|two|zwei|three|drei|everything|every|each|jede\w*|alles|trades?|positions?|positionen|ones|one) /.test(
          ` ${who}`,
        )
      )
        return hit;
      // "One" is the stop only where it was named before.
      if (what === 'one' && !/ (?:stop|stops|stopp|stopps|sl) /.test(text.slice(0, at + 1))) return hit;
      if (!those.length || (many && those.length !== many)) return hit;
      // "A trade without a stop" is a new one.
      if (single && (those.length !== 1 || !/ (?:the|die|den|der|dem|my|meine|meinen) /.test(` ${who}`))) return hit;
      return ` ${list(those)}`;
    },
  );
  // ---- "die beiden, mit denen ich im Minus bin", "both that are ahead"
  text = text.replace(
    / (?:(?:the|die|den|von|of) )*(beiden?|both|two)(?: (?:trades|positions|positionen|of them))?( (?:zu|raus|weg|dicht))?(?: ,)?(?: (?:mit|bei|in|on|with|where|wo|that|which|die|denen|im|i|am|ich|are|grad|gerade|currently|losing|money|liegen|sind))+ (im minus|in the red|down|hinten|im roten|losing|red|vorne|ahead|im plus|up|winning|im gewinn|im verlust|in profit|in the green|im gruenen)(?: (?:bin|liegen|sind|sein|stehen|on|money))*(?= )/g,
    (hit, _n: string, verb: string | undefined, how: string) => {
      const down = /minus|red|down|hinten|roten|losing|verlust/.test(how),
        those = s.pos.filter((p) => p.profit !== undefined && (down ? p.profit < ZERO : p.profit > ZERO));
      return those.length === 2 ? ` ${list(those)}${verb ?? ''}` : hit;
    },
  );
  // ---- "von dem Coin, den ich schon in der Wallet hab": where they own just one
  text = text.replace(
    / (?:(?:the|that|dem|den|der|my|meinem) )(?:coin|coins|token)(?: ,)?(?: (?:that|which|den|die|ich|i|ive|schon|already|bereits|in|the|der|meiner|my|wallet|noch|eh))* (?:hab|habe|have|own|got|hold|halte|besitze|wallet)(?= )/g,
    (hit) => {
      const own = s.coins.filter((c) => baseOf(c.market));
      return own.length === 1 && / (?:hab|habe|have|own|got|hold|halte|besitze) | (?:hab|habe|have|own|got|hold|halte|besitze)$/.test(hit)
        ? ` ${named(own[0]!.market)}`
        : hit;
    },
  );
  // ---- "the one where I make money if it goes down": the short, where only one is
  text = text.replace(
    / (?:(?:the|that|my|den|die|der|dem) )(?:one|trade|position)(?: ,)?(?: (?:where|that|which|der|die|bei|dem|wo|with))* (?:(?:i|ich|it|er|mir) )?(?:make|makes|earn|earns|win|wins|gain|gains|verdiene?|gewinne?|geld|bringt|pays|pay)(?: (?:money|geld|me|mir|ich|verdiene?|bringt))* (?:if|when|wenn|falls) (?:it|the price|the market|er|es|der kurs|der preis|M\d+) (?:(goes down|drops|falls|sinkt|faellt|runtergeht|crashes|dumps)|goes up|rises|climbs|steigt|hochgeht|pumps)(?= )/g,
    (hit, down?: string) => {
      const those = s.pos.filter((p) => p.dir === (down ? -1 : 1));
      return those.length === 1 ? ` my ${named(those[0]!.market)} trade` : hit;
    },
  );
  // ---- "on those six hype I've got", "the one with six coins": all there is of it
  const sizeOf = (base: string | undefined): Amount[] => [
    ...s.pos.filter((p) => baseOf(p.market) === base).map((p) => p.size),
    ...s.coins.filter((c) => baseOf(c.market) === base).map((c) => c.amount),
  ];
  /** As many more of it as make so many. */
  const total = (m: string, fig: string, unit: string | undefined): string | null => {
    const base = coins[Number(m.slice(1))]?.ms[0]?.base,
      p = s.pos.find((x) => baseOf(x.market) === base),
      c = s.coins.find((x) => baseOf(x.market) === base),
      f = figureAt(figures, fig)!,
      had = p ? p.size : c?.amount;
    if (had && !(p && c) && !f.or.length && fig.startsWith('D')) {
      const at = mark((p ?? c)!.market),
        more = at ? ((f.v - mul(had, at)) / (ONE / 100n)) * (ONE / 100n) : ZERO;
      // "Bring my eth up to 1000 dollars": what is missing at the price now.
      return more > ONE
        ? `${p && p.dir < 0 ? 'short' : p ? 'long' : 'buy'} ${m} for D${figures.push({ is: 'D', v: more, or: [] }) - 1}`
        : null;
    }
    if (!had || (p && c) || f.or.length || !(fig.startsWith('N') || fig.startsWith('S')) || !unit || f.v <= had) return null;
    return `${p && p.dir < 0 ? 'short' : p ? 'long' : 'buy'} N${figures.push({ is: 'N', v: f.v - had, or: [] }) - 1} coins of ${m}`;
  };
  // ---- "mach aus den 10 sol 12", "turn my 10 sol into 7": what is missing, or what is too much
  text = text.replace(
    / (?:mach\w*|turn|make) (?:mal |bitte )?(?:aus |out of )?(?:den|meinen|my|the|those) ([NS]\d+) (?:coins? )?(M\d+)(?: (?:im|in|long|short|trade|position|mal|bitte|dem|my))* (?:(?:into|nur|noch|mal|bitte|only|just) )*([NS]\d+)(?= (?:[,.]|$))/g,
    (hit, was: string, m: string, to: string) => {
      const base = coins[Number(m.slice(1))]?.ms[0]?.base,
        [a, b] = [figureAt(figures, was)!, figureAt(figures, to)!];
      if (!sizeOf(base).includes(a.v) || a.or.length || b.or.length || b.v === a.v) return hit;
      return b.v > a.v ? ((x) => (x ? ` ${x}` : hit))(total(m, to, 'coins')) : ` close my ${m} and leave ${to}`;
    },
  );
  // "Make my sol short twice as big".
  text = text.replace(
    / (?:make|mach\w*)(?: (?:my|the|mein\w*|den|die|das|mal|bitte))* (M\d+)(?: (?:short|long|position|trade|bag))*(?: (?:twice|double|two times|doppelt)(?: (?:as|so))? (?:big|large|gross|size|the size|viel))(?= (?:[,.!?]|$|please|bitte))/g,
    ' double my $1',
  );
  // ---- "double my sol short", "verdopple meine hype position": as much again
  text = text.replace(
    / (?:double|verdopple?|verdoppeln?|verdoppelst)(?: (?:up|down|on|auf|the|that|size|of|position|trade|short|long|bet|my|mein\w*|den|die|das|der|bitte|mal|mir|du))* (M\d+)(?: (?:short|long|position|trade|bag|bags|stack))*(?= )(?! (?:leverage|hebel|margin|stop|target))/g,
    (hit, m: string) => {
      const base = coins[Number(m.slice(1))]?.ms[0]?.base,
        p = s.pos.find((x) => baseOf(x.market) === base),
        c = s.coins.find((x) => baseOf(x.market) === base),
        had = p ? p.size : c?.amount;
      if (!had || (p && c) || / (?:leverage|hebel|margin) /.test(hit)) return hit;
      return ` ${p && p.dir < 0 ? 'short' : p ? 'long' : 'buy'} N${figures.push({ is: 'N', v: had, or: [] }) - 1} coins of ${m}`;
    },
  );
  // "Lower the leverage on eth by 1", "double the leverage on btc": from what it is.
  if (
    / (?:leverage|hebel) /.test(text) &&
    !/ (?:actually|sod|leave|lass\w*|forget|vergiss|never ?mind|nvm|no|nee|nein|wait|warte|doch|not|nicht|to double|auf doppelt|auf das doppelte|long|short|buy|kauf\w*|if|when|wenn|and|und) /.test(
      text,
    )
  ) {
    const ms = [...new Set(text.match(/ M\d+(?= )/g))].map((m) => m.trim()),
      p =
        ms.length === 1
          ? s.pos.find((x) => coins[Number(ms[0]!.slice(1))]?.ms.some((k) => k.id === x.market))
          : ms.length
            ? undefined
            : s.pos.length === 1
              ? s.pos[0]
              : undefined,
      figs = [...text.matchAll(/ ([NDCSXRF])(\d+)(?= )/g)],
      by = / (?:by|um) [NX](\d+)(?= )/.exec(text),
      up = / (?:raise|increase|up|higher|hoch|rauf|erhoeh\w*|bump|crank|hoeher|more|add) /.test(text),
      down = / (?:lower|reduce|decrease|cut|drop|down|runter|senk\w*|reduzier\w*|verringer\w*|tiefer|less|niedriger) /.test(text),
      to = !p
        ? null
        : by && figs.length === 1 && up !== down
          ? p.lev + (up ? 1n : -1n) * figures[Number(by[1])]!.v
          : !figs.length && / (?:double|verdopp\w*) /.test(text)
            ? p.lev * 2n
            : (figs.length === 1 &&
                  figs[0]![1] === 'S' &&
                  figures[Number(figs[0]![2])]!.v * 2n === ONE &&
                  / S\d+ (?:of |von |vom )?(?:(?:the|my|den|mein\w*) )*(?:leverage|hebel) | (?:leverage|hebel)(?: (?:to|on|auf|by|um|in))* S\d+ /.test(
                    text,
                  )) ||
                (!figs.length && / (?:halve|halbier\w*) /.test(text))
              ? p.lev / 2n
              : null;
    if (p && to !== null)
      return {
        ...given,
        text:
          to >= ONE && to % ONE === ZERO
            ? ` set the leverage of ${named(p.market)} to X${figures.push({ is: 'X', v: to, or: [] }) - 1} `
            : ' change the leverage ',
        figures,
        coins,
      };
  }
  // "Triple my btc": twice as much again.
  text = text.replace(
    / (?:triple|treble|verdreifach\w*)(?: (?:up|down|on|the|my|mein\w*|den|die|das|bitte|mal|size|of))* (M\d+)(?: (?:short|long|position|trade|bag|stack))*(?= )(?! (?:leverage|hebel|margin|stop|target))/,
    (hit, m: string) => {
      const p = s.pos.find((x) => coins[Number(m.slice(1))]?.ms.some((k) => k.id === x.market));
      return p ? ` ${p.dir < 0 ? 'short' : 'long'} N${figures.push({ is: 'N', v: p.size * 2n, or: [] }) - 1} coins of ${m}` : hit;
    },
  );
  // "Leg bei hype nochmal genauso viel nach", "same again on my hype", "the sol short made me money, double it".
  {
    const more = (hit: string, m: string): string => {
      const base = coins[Number(m.slice(1))]?.ms[0]?.base,
        p = s.pos.find((x) => baseOf(x.market) === base),
        c = s.coins.find((x) => baseOf(x.market) === base),
        had = p ? p.size : c?.amount;
      return !had || (p && c)
        ? hit
        : ` ${p && p.dir < 0 ? 'short' : p ? 'long' : 'buy'} N${figures.push({ is: 'N', v: had, or: [] }) - 1} coins of ${m}`;
    };
    if (!/ [NDSC]\d+ /.test(text) && new Set(text.match(/ M\d+(?= )/g)).size === 1) {
      const m = / (M\d+) /.exec(text)![1]!;
      text = text.replace(
        / (?:leg\w*|kauf\w*|pack\w*|hol\w*|nimm|gib|tu|buy|add|get|put|stock\w*)((?: (?:mir|mal|me|bei|beim|zu|on|to|in|auf|von|vom|of|my|mein\w*|the|dem|den|der|trade|position|short|long|M\d+))*)(?: (?:noch|nochmal|noch mal|noch einmal|einmal|again|another))* (?:genauso viele?|genau so viele?|so viele?|the same amount|the same|as much|as many|dasselbe|das gleiche|the same size)((?: (?:again|nach|dazu|drauf|rein|on top|obendrauf|nochmal|noch|mal|on|in|to|of|for|bei|von|auf|my|mein\w*|the|dem|den|der|trade|position|M\d+))*)(?= (?:[,.!?]|$|digga|bitte|please|bro|alter|mate))/,
        (hit, a: string, b: string) =>
          / (?:nochmal|noch|again|another|nach|dazu|drauf|on top|obendrauf|einmal) /.test(`${hit} `) &&
          (/ M\d/.test(a + b) || s.pos.some((p) => coins[Number(m.slice(1))]!.ms.some((k) => k.id === p.market)))
            ? more(hit, m)
            : hit,
      );
      // "Double it" and nothing else is asked of it.
      text = text.replace(
        /^(.* (?:my|the|mein\w*|der|die|den|das) (M\d+)(?: (?:trade|position|long|short))?(?= ).*) (?:double it|double that|verdopple?(?: ihn| es| sie| das| die)|verdoppeln)(?=(?: (?:please|bitte|now|jetzt|up|for me|mal))*(?: [.!])* $)/,
        (hit, before: string, name: string) =>
          / (?:if|wenn|when|sobald|once|falls|leverage|hebel|margin|stop|stopp|target|ziel) /.test(before) ||
          !s.pos.some((p) => coins[Number(name.slice(1))]!.ms.some((k) => k.id === p.market))
            ? hit
            : `${before} ,${more('', name)}`,
      );
    }
  }
  // ---- "bring my solana short from ten coins to twelve", "BTC-Position von 0,02 auf 0,025 vergrößern"
  text = text.replace(
    /(?: (?:id like to|i want to|ich will|ich moechte|please|bitte|can you|kannst du|mal))*(?: (?:build|bring|take|grow|raise|lower|cut|get|stock\w*|erhoeh\w*|vergroesser\w*|reduzier\w*|verkleiner\w*|bau\w*|fahr\w*|mir|heb\w*|senk\w*))?(?: (?:my|the|mein\w*|den|die|das))* (M\d+)(?: (?:short|long|position|trade|bag|bags|stack|coins|up|down|back))* (?:from|von) (?:the |den |meinen |my )?([NS]\d+)(?: (?:coins?|stueck|M\d+))? (?:to|auf|up to|down to) ([NS]\d+)(?: (?:coins?|stueck|M\d+|auf|up|hoch|runter|aufstocken|vergroessern|erhoehen|reduzieren|verkleinern|bitte|please|aufbauen|bringen|senken))*(?= (?:[,.!?]|$|and|und))/g,
    (hit, m: string, was: string, to: string) => {
      const base = coins[Number(m.slice(1))]?.ms[0]?.base,
        [a, b] = [figureAt(figures, was)!, figureAt(figures, to)!],
        all0 = [a.v, ...a.or];
      if (!sizeOf(base).some((v) => all0.includes(v)) || b.or.length || b.v === a.v) return hit;
      return b.v > a.v ? ((x) => (x ? ` ${x}` : hit))(total(m, to, 'coins')) : ` close my ${m} and leave ${to}`;
    },
  );
  // ---- "so viele LINK nachkaufen, dass ich insgesamt 60 habe", "buy link until I've got 60": the ones that are missing
  text = text.replace(
    / (?:buy|get|kauf\w*|hol\w*|add|top up|stock\w*|besorg\w*|bitte|please|mir|me|so viele|enough|genug|more|noch|on|up|my|mein\w*)(?: (?:buy|get|kauf\w*|hol\w*|add|top up|stock\w*|besorg\w*|bitte|please|mir|me|so viele|enough|genug|more|noch|on|up|my|mein\w*))* (M\d+)(?: (?:dazu|nach|nachkaufen|kaufen|dazukaufen|auf|coins?|holen|besorgen|up))*(?: ,)? (?:so (?:that )?i(?:ve| have| own| hold)?(?: got)?|until i(?:ve| have| own| hold)?(?: got)?|till i(?:ve| have| own| hold)?(?: got)?|bis ich|(?:so)?dass ich|damit ich)(?: (?:insgesamt|dann|am ende|zusammen|in total|a total of|genau|exactly))* N(\d+)(?: (?:coins?|stueck|M\d+|of them|davon|in total|total|insgesamt|altogether|im bestand|hab|habe|besitze|halte|zusammen|all in all))*(?= (?:[,.!?]|$|and|und))/g,
    (hit, m: string, fig: string) => ((x) => (x ? ` ${x}` : hit))(total(m, `N${fig}`, 'coins')),
  );
  const got =
    '(?: (?:that |which |die )?(?:ive got|i have|i got|i hold|i own|ich hab|ich habe|ich halte)(?: (?:open|offen|running|there))*)?';
  text = text.replace(
    patterned(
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
    patterned(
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
    / (?:(?:the|that|my|die|der|den|dem|das|beim|vom|im) )+(?:(one|trade|position|posi|long|short|die|der|den|dem|das) )?(?:(?:with|mit|that has|has|wo|where|ive|i|have|got|ich|hab|habe|of|the|den|dem|diesen|those|an) )+([NS])(\d+) (?:coins?|stueck)(?: (?:ive got|i have|hab|habe|drin|open|offen))?(?= )/g,
    (hit, noun: string | undefined, is: string, fig: string) => {
      const f = figures[Number(fig)]!,
        those = s.pos.filter(
          (p) => (is === 'N' || f.v < ONE) && p.size === f.v && (noun === 'long' ? p.dir === 1 : noun === 'short' ? p.dir === -1 : true),
        );
      return those.length === 1 ? ` my ${named(those[0]!.market)} trade` : hit;
    },
  );
  // ---- "the one with the bigger loss", "bei dem mit dem kleineren Verlust", "der größere von den beiden Verlierern"
  text = text.replace(
    / (?:(?:the|that|my|die|der|den|dem|das|beim|vom|im) )+(?:(one|trade|position|posi|long|short|die|der|den|dem|das) )?(?:(?:with|mit|that has|hat|der|die|den|dem|the|has|making|macht) )+(small|klein|less|wenig|low|bigg?|groess|larg|high|hoeh|mehr|more|most|meist|worst|schlimm)\w* (loss|verlust|minus|gewinn|profit|gain|plus)(?= )/g,
    (hit, noun: string | undefined, how: string, what: string) => {
      const down = /loss|verlust|minus/.test(what),
        those = s.pos.filter(
          (p) =>
            p.profit !== undefined &&
            (down ? p.profit < ZERO : p.profit > ZERO) &&
            (noun === 'long' ? p.dir === 1 : noun === 'short' ? p.dir === -1 : true),
        );
      return ranked(those, (p) => (p.profit! < ZERO ? -p.profit! : p.profit!), /^(?:small|klein|less|wenig|low)/.test(how)) ?? hit;
    },
  );
  text = text.replace(
    / (?:(?:the|my|die|der|den|dem) )(small|klein|bigg?|groess|larg)\w*(?: (?:of|von|unter)(?: (?:the|den|my|meinen|two|beiden))*)? (losers?|verlierer\w*|winners?|gewinner\w*)(?: trade)?(?= )/g,
    (hit, how: string, what: string) => {
      const down = /^(?:los|verl)/.test(what),
        those = s.pos.filter((p) => p.profit !== undefined && (down ? p.profit < ZERO : p.profit > ZERO));
      return ranked(those, (p) => (p.profit! < ZERO ? -p.profit! : p.profit!), /^(?:small|klein)/.test(how)) ?? hit;
    },
  );
  // ---- "a stop at 3% on both my losing trades"
  if (
    / (?:stop|stopp|sl|target|ziel|tp|leverage|hebel) /.test(text) &&
    !/ (?:close|sell|verkauf\w*|schliess\w*|dump|zu|dicht|raus|weg|cut) /.test(text)
  )
    text = text.replace(
      / (?:(?:both|all|every|each|alle\w*|beide\w*|jede\w*|the|my|mein\w*|den|die|der|of|von|two|zwei) )+(losing|losers?|red|verlierer\w*|verlust\w*|winning|winners?|profitable|green|gewinner\w*)(?: (?:trades?|positions?|positionen|ones|one))?(?= )/g,
      (hit, how: string) => {
        const down = /^(?:los|red|verl)/.test(how),
          those = s.pos.filter((p) => p.profit !== undefined && (down ? p.profit < ZERO : p.profit > ZERO)),
          many = / (?:both|beide\w*|two|zwei|all|every|each|alle\w*|jede\w*) /.test(`${hit} `);
        return s.pos.some((p) => p.profit === undefined) ||
          !those.length ||
          (!many && those.length !== 1) ||
          (/ (?:both|beide\w*|two|zwei) /.test(`${hit} `) && those.length !== 2)
          ? hit
          : ` ${list(those)}`;
      },
    );
  // "Remove all stops", "alle stops raus".
  text = text.replace(
    /^((?: (?:please|bitte|just|mal|can|you|kannst|du))*)(?: (?:remove|delete|cancel|kill|drop|scrap|take off|take|get rid of|lose|pull|clear|loesch\w*|entfern\w*|nimm|streich\w*|mach\w*))? (?:all|every|alle|saemtliche)(?: (?:of|my|the|mein\w*|die))* (stops?|stopps?|targets?|ziele?|tps?|sls?|stop losses|take profits)((?: (?:off|away|raus|weg|loeschen|entfernen|rausnehmen|streichen|please|bitte|now|jetzt|mal))*)(?=(?: [.!])* $)/,
    (hit, pre: string, what: string, behind: string) => {
      const kind = /^(?:s)/.test(what) ? 'stop' : 'target',
        those = s.pos.filter((p) => (kind === 'stop' ? p.stop : p.target));
      return those.length &&
        (/ (?:remove|delete|cancel|kill|drop|scrap|take off|take|rid|lose|pull|clear|loesch\w*|entfern\w*|nimm|streich\w*) /.test(hit) ||
          / (?:off|away|raus|weg|loeschen|entfernen|rausnehmen|streichen)(?: |$)/.test(behind))
        ? `${pre} ${those.map((p) => `remove the ${kind} of ${named(p.market)}`).join(' and ')}`
        : hit;
    },
  );
  // "Make the eth trade a short", which is a long.
  text = text.replace(
    / (?:make|turn|mach\w*|change|switch)(?: (?:my|the|mein\w*|den|die|das|aus|dem|mal|bitte))* (M\d+)(?: (?:trade|position|posi|bet|one))? (?:(?:into|to) )?(?:a |an |einen |nen )?(short|long)(?= (?:[,.!?]|$|please|bitte|instead|now|jetzt))/,
    (hit, m: string, to: string) => {
      const p = s.pos.find((x) => coins[Number(m.slice(1))]?.ms.some((k) => k.id === x.market));
      return p && (p.dir === 1) !== (to === 'long') ? ` flip my ${m}` : hit;
    },
  );
  // "Stop alle Positionen bei 5 Prozent Verlust".
  text = text.replace(/( (?:stops?|stopps?|sl) (?:.* )?C\d+) (?:verlust|loss|minus|im minus|down)(?=(?: [.!])* $)/, '$1');
  // "Set stops for all my longs at entry".
  if (
    / (?:stops?|stopps?|sl|targets?|ziele?|tp) /.test(text) &&
    / (?:C\d+|entry|einstand|einstieg|break even|breakeven) /.test(text) &&
    !/ (?:[NDXFSM]\d+|close|sell|verkauf\w*|schliess\w*|dump|without|ohne|except|ausser|but) /.test(text)
  )
    text = text.replace(
      / (?:all|alle|every|each|both|beide|meine|my)(?: (?:of|my|the|mein\w*|die|den|open|offenen?))* (longs|shorts)(?: (?:trades?|positions?|positionen))?(?= )/,
      (hit, which: string) => {
        const those = s.pos.filter((p) => (p.dir === 1) === which.startsWith('l'));
        return those.length > 1 ? ` ${list(those)}` : hit;
      },
    );
  // "Set a stop on every trade at 5 percent", "all stops to breakeven".
  if (
    s.pos.length > 1 &&
    !/ [NDXFSM]\d+ /.test(text) &&
    !/ (?:close|sell|verkauf\w*|schliess\w*|dump|zu|dicht|raus|weg|cut|remove|delete|cancel|loesch\w*|off|without|ohne|except|ausser|but|long|short|longs|shorts) /.test(
      text,
    )
  )
    text = text
      .replace(
        / (?:all|alle|every|each|jeden)(?: (?:of|my|the|mein\w*|die|den|single))* (stops?|stopps?|targets?|ziele?)(?= (?:to|auf|at|bei|zu)(?: (?:the|den|my|mein\w*))* (?:C\d+|entry|einstand|einstieg|break even|breakeven) )/,
        (hit, what: string) => {
          const those = s.pos.filter((p) => (what.startsWith('s') ? p.stop : p.target));
          return those.length ? ` ${list(those)} ${what.startsWith('s') ? 'stop' : 'target'}` : hit;
        },
      )
      .replace(
        / (?:(?:all|every|each|alle\w*|jede\w*|saemtliche\w*)(?: (?:of|my|the|mein\w*|den|die|single|open|offenen?|running|laufenden?|one|single))* (?:trades?|positions?|positionen|deals?)|(?:all|every one|each) of them|allen?|everything|alles)(?= (?:[,.!?]|$|to|at|auf|bei|stop|stopp|einen?|an?|stopps|stops|the|den|please|bitte|C\d+))/,
        (hit, at: number, whole: string) =>
          / (?:stops?|stopps?|sl|targets?|ziele?|tp) /.test(whole) &&
          / (?:C\d+|R\d+|entry|einstand|einstieg|break even|breakeven) /.test(whole)
            ? ` ${list(s.pos)}`
            : hit,
      );
  // "A 5 percent target on my btc and my sol": the same for each.
  text = text.replace(
    /^((?: (?:please|bitte|put|set|setz\w*|give|add|leg\w*|pack\w*|mach\w*|i want|ich will|mir|me|can|you))*)(?: (?:a|an|einen?|nen|the))? (?:([CR]\d+) (stops?|stopps?|targets?|ziele?|tps?|sls?)|(stops?|stopps?|targets?|ziele?|tps?|sls?) (?:at |of |bei |auf |von |around )?([CR]\d+))(?: (?:away|weg|entfernt|abstand|below|drunter))?(?: (?:on|for|to|bei|auf|fuer|under|unter))+((?: my M\d+(?: and)?){2,})(?=(?: (?:please|bitte|each|jeweils|[.!]))* $)/,
    (_hit, _p: string, a: string | undefined, b: string | undefined, c: string | undefined, d: string | undefined, those: string) =>
      ` ${(those.match(/M\d+/g) ?? []).map((m) => `set the ${(b ?? c)!.startsWith('s') ? 'stop' : 'target'} of ${m} to ${(a ?? d)!}`).join(' and ')}`,
  );
  // "A stop on my btc and my sol at 5 percent".
  text = text.replace(
    /^((?: (?:please|bitte|put|set|setz\w*|give|add|leg\w*|pack\w*|mach\w*|i want|ich will|mir|me|can|you|a|an|the|einen?|den))*) (stops?|stopps?|targets?|ziele?|tps?|sls?)(?: (?:on|for|bei|auf|fuer|under|unter))*((?: my M\d+(?: and)?){2,})(?: (?:at|to|of|von|bei|auf|with|mit))*(?: (?:my|the))? (entry|einstand|einstieg|break even|breakeven|[CR]\d+)(?=(?: (?:please|bitte|below|above|away|drunter|weg|entfernt|abstand|from here|each|jeweils|[.!]))* $)/,
    (_hit, _p: string, what: string, those: string, to: string) =>
      ` ${(those.match(/M\d+/g) ?? []).map((m) => `set the ${what.startsWith('s') ? 'stop' : 'target'} of ${m} to ${to}`).join(' and ')}`,
  );
  // "Alle Gewinner Stopp auf Einstand", "stop to entry on my btc and my sol".
  text = text
    .replace(
      /^(?: (?:please|bitte|put|set|setz\w*|bei|on|for|auf|zieh\w*|move|mach\w*))*((?: my M\d+(?: and)?){2,})(?: (?:the|den|einen?))? (stops?|stopps?|sl|targets?|ziele?|tp)(?: (?:to|auf|at|bei|zu|on|von|of)(?: (?:the|den|my|mein\w*))*) (entry|einstand|einstieg|break even|breakeven|[CR]\d+)(?=(?: (?:please|bitte|setzen|ziehen|[.!]))* $)/,
      (_hit, those: string, what: string, to: string) =>
        ` ${(those.match(/M\d+/g) ?? []).map((m) => `set the ${what.startsWith('s') ? 'stop' : 'target'} of ${m} to ${to}`).join(' and ')}`,
    )
    .replace(
      /^(?: (?:please|bitte|put|set|setz\w*|zieh\w*|move|mach\w*|the|a|den|die|einen?|my))* (stops?|stopps?|sl|targets?|ziele?|tp)(?: (?:to|auf|at|bei|zu)(?: (?:the|den|my|mein\w*))*) (entry|einstand|einstieg|break even|breakeven|[CR]\d+)(?: (?:on|for|bei|auf|fuer|of|von))((?: my M\d+(?: and)?){2,})(?=(?: (?:please|bitte|setzen|ziehen|[.!]))* $)/,
      (_hit, what: string, to: string, those: string) =>
        ` ${(those.match(/M\d+/g) ?? []).map((m) => `set the ${what.startsWith('s') ? 'stop' : 'target'} of ${m} to ${to}`).join(' and ')}`,
    );
  // ---- "whichever is down the most", "my best trade", "the one that's up most"
  text = text.replace(
    / (?:(?:whichever|whatever|which ever)(?: (?:one|trade|position|of them))?(?: (?:is|s|has))?|(?:(?:the|that|my|den|der|die|dem|das|beim) )+(?:one|trade|position|posi|long|short|der|die|den|das|dem)(?: ,)?(?: (?:thats|that is|that|which|whichs|is|der|die|das|has))+) (down|up|losing|winning|lost|made|making|im minus|im plus|in the red|in the green|hinten|vorne|minus|plus|verliert|verloren)(?: (?:money|by|geld))?(?: (?:the|am|das))* (most|least|meisten|meiste|wenigsten|wenigste|weitesten)(?: (?:money|geld|is|ist|hinten|vorne|im minus|im plus))?(?= )/g,
    (hit, way: string, how: string) => {
      const down = /^(?:down|los|im minus|in the red|hinten|minus|verl)/.test(way),
        those = s.pos.filter((p) => p.profit !== undefined && (down ? p.profit < ZERO : p.profit > ZERO));
      return ranked(those, (p) => (p.profit! < ZERO ? -p.profit! : p.profit!), /^(?:least|wenig)/.test(how)) ?? hit;
    },
  );
  text = text.replace(
    / (?:(?:the|my|mein\w*|den|der|die|das|dem|beim) )+(best|beste\w*|top|worst|schlechteste\w*|schlimmste\w*)(?: (?:performing|running|laufende\w*))? (?:trade|position|posi|performer|one)(?= )/g,
    (hit, how: string) => {
      const those = s.pos.filter((p) => p.profit !== undefined);
      return those.length < s.pos.length ? hit : (ranked(those, (p) => p.profit!, /^(?:worst|schl)/.test(how)) ?? hit);
    },
  );
  // ---- "the only trade with a target", "der eine Long ohne Stopp"
  text = text.replace(
    / (?:(?:the|my|die|der|den|dem|das|beim) )+(?:only|einzige[nrs]?|eine[nr]?|single|one)(?: (one|trade|position|posi|long|short))?(?: ,)?(?: (?:that|which|der|die|das|wo|i|ich|ive))*(?: (with|mit|has|hat|got|without|ohne|hasnt|doesnt have|keinen))(?: (?:a|an|the|nem|einem|einen|nen|ein|got|any|noch))* (stop|stopp|stoploss|target|ziel|kursziel|tp)(?: (?:loss|hat|has|on it))*(?= )/g,
    (hit, noun: string | undefined, how: string, what: string) => {
      const no = /^(?:without|ohne|hasnt|doesnt have|keinen)$/.test(how),
        those = s.pos.filter(
          (p) =>
            !!(what.startsWith('s') ? p.stop : p.target) !== no && (noun === 'long' ? p.dir === 1 : noun === 'short' ? p.dir === -1 : true),
        );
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
      // "… and let me know if it hits 46k": what is to be told is no new price.
      / (?:let me know|tell me|alert|notify|ping me|bescheid|alarm|warn mich|melde? dich|heads up|give me a shout)(?= )/.test(
        ` ${said} `,
      ) ||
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
    / (?:bring|get|take|cut|reduce|lower|scale|trim|shrink|run|bring\w*|fahr\w*|reduzier\w*|schraub\w*|dampf\w*|stutz\w*)((?: (?:the|my|den|die|das|mein\w*|mal|bitte|position|trade|long|short|size|on|in|back|whole))*) (M\d+)((?: (?:position|trade|long|short|size|mal|bitte|back))*) (?:down|back|runter|zurueck)(?: (?:down|back|bis|wieder))* (?:to|auf)(?: (?:about|just|only|like|etwa|nur|around|roughly|noch|so|a|an|one|ein\w*))* ([NDS]\d+)( (?:of an?|coins?|stueck|M\d+)(?: coin| M\d+)?)?(?= )/g,
    (hit, _a: string, m: string, _b: string, fig: string, unit: string | undefined) => {
      const f = figureAt(figures, fig)!,
        base = coins[Number(m.slice(1))]?.ms[0]?.base,
        p = s.pos.find((x) => baseOf(x.market) === base),
        mark = p && p.size > ZERO ? (p.cost * ONE) / p.size : null;
      if (p && unit && f.v < p.size && !f.or.length) return ` close my ${m} and leave N${figures.push({ is: 'N', v: f.v, or: [] }) - 1}`;
      if (fig.startsWith('S')) return hit;
      // Worth less than the trade, and nowhere near the price of one.
      if (!p || mark === null || f.v * ONE >= p.size * mark || f.v * 3n > mark) return hit;
      return ` close my ${m} and leave D${figures.push({ is: 'D', v: f.v, or: [] }) - 1}`;
    },
  );
  // ---- "bring my link bag up to 50 coins", "btc long auf insgesamt 1500 dollar aufstocken": as much as that takes
  text = text.replace(
    / (?:bring|get|take|top|build|raise|grow|increase|stock|bump|boost|fill|stocke?|heb\w*|bau|erhoeh\w*|vergroesser\w*|fuell\w*)(?: (?:the|my|den|die|das|mein\w*|mal|bitte|up))* (M\d+)((?: (?:position|trade|long|short|bag|size|holdings?|bestand|stack|mal|bitte|up))*)(?: (?:up|back up))? (?:to|auf)(?: (?:insgesamt|gesamt|total|a total of|genau|exactly|zusammen))* ([NS]\d+) (coins?|stueck|in total|total|insgesamt|altogether|zusammen|M\d+)(?: (?:auf|in total|total|insgesamt|altogether|hoch|spot))*(?= )/g,
    (hit, m: string, _b: string, fig: string, unit: string) =>
      ((x) => (x ? ` ${x}` : hit))(
        unit.startsWith('M') && coins[Number(unit.slice(1))]?.ms[0]?.base !== coins[Number(m.slice(1))]?.ms[0]?.base
          ? null
          : total(m, fig, unit),
      ),
  );
  // "Bring my eth up to 1000 dollars", "buy enough eth to have 1000 dollars of it", "stock meine btc auf 1500 dollar auf".
  text = text
    .replace(
      / (?:bring|get|take|top|build|raise|grow|increase|stock\w*|bump|boost|fill|heb\w*|bau|erhoeh\w*|vergroesser\w*|fuell\w*)(?: (?:the|my|den|die|das|mein\w*|mal|bitte|up))* (M\d+)(?: (?:position|trade|long|short|bag|size|holdings?|bestand|stack|mal|bitte|up))*(?: (?:up|back up))? (?:to|auf)(?: (?:insgesamt|a total of|total|about|around|etwa|rund))* (D\d+)(?: (?:worth|auf|in total|total|insgesamt|hoch|altogether))*(?= (?:[,.!?]|$|and|und|please|bitte))/g,
      (hit, m: string, fig: string) => ((x) => (x ? ` ${x}` : hit))(total(m, fig, 'dollars')),
    )
    .replace(
      / (?:buy|get|kauf\w*|hol\w*)(?: (?:me|mir|enough|genug|so viele?|more|noch|some|of))* (M\d+)(?: (?:nach|dazu))?(?: ,)? (?:(?:so )?that i(?: have|ve got|ve)?|so i(?: have|ve got|ve)|to have|until i(?: have|ve got|ve)|(?:so )?dass ich|damit ich|bis ich)(?: (?:a total of|insgesamt|in total|about|etwa|genau|im ganzen|for|fuer))* (D\d+)(?: (?:worth|of it|of them|in it|davon|drin|insgesamt|in total|total|habe?|altogether|hab))*(?= (?:[,.!?]|$|and|und|please|bitte))/g,
      (hit, m: string, fig: string) => ((x) => (x ? ` ${x}` : hit))(total(m, fig, 'dollars')),
    );
  // "Remove the leverage on eth", "hebel raus bei eth": one times.
  text = text
    .replace(
      / (?:remove|take off|drop|kill|lose|get rid of|no|scrap|nimm|entfern\w*)(?: (?:all|the|my|any|den|mein\w*))* (?:leverage|hebel)(?: (?:raus|weg|off))?(?: (?:on|from|of|for|bei|beim|von|vom|auf|in|the|my|dem|den|mein\w*))+ (M\d+)(?: (?:trade|position|long|short|raus|weg))*(?= (?:[,.!?]|$|please|bitte|and|und))/,
      (_hit, m: string) => ` set the leverage of ${m} to X${figures.push({ is: 'X', v: ONE, or: [] }) - 1}`,
    )
    .replace(
      / (?:leverage|hebel) (?:raus|weg|off|gone)(?: (?:on|from|bei|beim|von|vom|auf|in|the|my|dem|den|mein\w*))+ (M\d+)(?= (?:[,.!?]|$|please|bitte|and|und))/,
      (_hit, m: string) => ` set the leverage of ${m} to X${figures.push({ is: 'X', v: ONE, or: [] }) - 1}`,
    );
  // "Max leverage on btc long 50".
  if (!/ X\d+ /.test(text) && new Set(text.match(/ M\d+(?= )/g)).size === 1) {
    const most = coins[Number(/ M(\d+) /.exec(text)![1])]?.ms.find((x) => x.kind === 'perp')?.maxLeverage;
    if (most && !/ (?:what|whats|was|wie|how|is|ist|which|welche\w*) /.test(text))
      text = text.replace(
        / (?:(?:with|mit|at|bei|the|dem|den|and|und) )*(?:max|maximum|maximal\w*|highest|full|vollem?|hoechst\w*)(?: (?:possible|allowed|moeglich\w*))? (?:leverage|hebel)(?= )/,
        () => ` with X${figures.push({ is: 'X', v: BigInt(most) * ONE, or: [] }) - 1}`,
      );
  }
  // "Make my eth position 1 eth", "i want my sol short to be 15 coins", "mach die btc position 1500 dollar groß".
  text = text.replace(
    / (?:make|set|get|bring|take|want|have|mach\w*|setz\w*|will|haette gern)(?: (?:my|mein\w*|the|den|die|das|mal|bitte))+ (M\d+)(?: (?:position|trade|long|short|bag|size))+(?: (?:to|be|auf|up|down|zu|in total|insgesamt|exactly|genau|at))* ([NDS]\d+)( (?:coins?|stueck|dollars?|M\d+))?(?: (?:gross|big|in size|in total|insgesamt|haben|total|instead|large))*(?= (?:[,.!?]|$|please|bitte))/g,
    (hit, m: string, fig: string, unit: string | undefined) => {
      const base = coins[Number(m.slice(1))]?.ms[0]?.base,
        p = s.pos.find((x) => baseOf(x.market) === base),
        f = figureAt(figures, fig)!,
        about = p && p.size > ZERO ? (p.cost * ONE) / p.size : null;
      if (!p || !about || f.or.length || f.v <= ZERO) return hit;
      if (fig.startsWith('D')) {
        const has = (p.size * about) / ONE;
        // A price, or the size?
        if (f.v * 3n > about || f.v === has) return hit;
        return f.v < has
          ? ` close my ${m} and leave ${fig}`
          : ` ${p.dir < 0 ? 'short' : 'long'} ${m} for D${figures.push({ is: 'D', v: ((f.v - has) / (ONE / 100n)) * (ONE / 100n), or: [] }) - 1}`;
      }
      if (!unit || (unit.startsWith(' M') && coins[Number(unit.slice(2))]?.ms[0]?.base !== base)) return hit;
      return f.v < p.size
        ? ` close my ${m} and leave N${figures.push({ is: 'N', v: f.v, or: [] }) - 1}`
        : ((x) => (x ? ` ${x}` : hit))(total(m, fig, 'coins'));
    },
  );
  // "Bei sol mit dem short auf 15 stück hochgehen", "die 40 link auf 45 ergänzen".
  text = text.replace(
    / (?:(?:bei|beim|mit|die|den|das|dem|der|mein\w*|my|the|please|bitte|mal|coins?|stueck|short|long|position|trade|von|N\d+) )*(M\d+)((?: (?:short|long|position|trade|coins?|stueck|mit|dem|den|der|die|das|mein\w*|wuerd\w*|will|moechte|ich|gern\w*|bitte|mal|bestand))*) auf(?: (?:insgesamt|gesamt|genau|zusammen))* ([NS]\d+)(?: (coins?|stueck))?(?: (?:hochgehen|hoch gehen|ergaenzen|ergaenz|aufstocken|erhoehen|auffuellen|vergroessern|ausbauen|raufgehen|aufrunden|hochfahren))(?: ,)?(?: (?:bitte|also|und|die|fehlenden?|fehlende|restlichen|noch|dazukaufen|nachkaufen|kaufen|hol\w*|kauf\w*|dazu|nach))*(?= )/g,
    (hit, m: string, _b: string, fig: string) => ((x) => (x ? ` ${x}` : hit))(total(m, fig, 'coins')),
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
  // ---- "raise my btc stop by fifty dollars", "go a thousand higher with my bitcoin order": to where that is
  text = further(dollarsLost(s, addedTo(s, text, figures, coins), figures, coins, named));
  // "I don't need the stop at 1500 any more", "weg mit dem Stopp bei fünfzehnhundert": the one that stands there.
  text = text.replace(
    / (?:[^ ,.]+ ){0,6}?(stop|stopp|stoploss|sl|target|ziel|tp|takeprofit)(?: (?:loss|order))?(?: (?:von|bei|at|of|on|for|auf|the|der|die))+ ([ND]\d+)(?: [^ ,.MNDC]+){0,7}(?: ,(?: [^ ,.MNDC]+){1,6})?(?= (?:[,.!?]|$|and|und))/g,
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
