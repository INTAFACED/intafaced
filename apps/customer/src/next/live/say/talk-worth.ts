/**
 * Amounts nobody says as a number: "sell my link and put the money into eth", "as much gold as my hype trade is worth", "a stop 3 percent below my entry".
 * What it comes to follows from what this person holds and from the price now, and it is written into the sentence as a figure. The form shows it before
 * anything is confirmed.
 */
import { patterned } from './patterns';
import type { MarketId } from '../../plug';
import { mul, ONE, toStep, ZERO, type Amount, type Mine } from './seen';
import type { Coin, Figure } from './talk-words';

const PART =
    '((?: (?:all|half|the|my|mein\\w*|alle|alles|ganz\\w*|gesamt\\w*|komplett\\w*|whole|entire|remaining|die|den|das|der|of|von|vom|coins?|S\\d+|C\\d+|N\\d+|D\\d+|worth))*)',
  MONEY =
    '(?:(?:the |das |dem |den |all the |all of the |what i get |whatever i get )?(?:money|proceeds|cash|geld|erloes|ertrag|dollars|result|lot)(?: (?:from (?:that|it)|davon|daraus|dafuer))?|it all|all of it|that|it|alles|everything|das ganze|das|davon|damit|dafuer|dafuer dann)',
  INTO = '(?:into|in|for|to|on|fuer|gegen|auf|zu|nach)',
  FILL =
    '(?: (?:my|mein\\w*|the|a|some|bit|den|die|das|dem|der|lieber|dann|then|instead|stattdessen|bitte|please|direkt|gleich|straight|mal|coins?|position))*',
  PUT =
    '(?:tausch\\w*|swap|turn|convert|change|wechsel\\w*|put|stick|move|throw|roll|invest|reinvest|pack|steck\\w*|leg\\w*|kauf\\w*|buy|get|hol\\w*|nimm|investier\\w*|tu|use|nutz\\w*|with|mit|von|from)',
  END = '(?= (?:[,.!?]|$|and|und|please|bitte|instead|weil|because|now|jetzt|dann|then|um|rein))',
  /** "Sell my link and put the money into eth", "verkauf half of my link and buy sol with it". */
  SOLD = [
    patterned(
      ` (?:sell|dump|close|cash out|cash in|get rid of|verkauf\\w*|verkloppe?|schliess\\w*|mach)(?: (?:off|mal|bitte|please))*${PART} (M\\d+)(?: (?:coins?|zu|weg|off|bitte|mal))*(?: (?:,|[.;]|and|und|then|dann))+(?: (?:dann|then|bitte|just))* ${PUT}(?: (?:mir|me|mal|dann|then|bitte))* ${MONEY}(?: (?:dann|then|bitte|mal|direkt|gleich|straight|all))* ${INTO}${FILL} (M\\d+)(?: (?:rein|coins?|stecken|packen|kaufen))*${END}`,
    ),
    patterned(
      ` (?:sell|dump|close|cash out|get rid of|verkauf\\w*|schliess\\w*)(?: (?:off|mal|bitte|please))*${PART} (M\\d+)(?: (?:coins?|zu|weg|off|bitte|mal))*(?: (?:,|[.;]|and|und|then|dann))+(?: (?:dann|then|bitte|just))* (?:buy|kauf\\w*|get|hol\\w*|nimm)(?: (?:mir|me|mal|dann|then|bitte))*${FILL} (M\\d+)(?: (?:with|for|mit|from|von|dafuer|davon|damit)(?: ${MONEY})?)${END}`,
    ),
    patterned(
      ` (?:sell|dump|verkauf\\w*|schliess\\w*)(?: (?:mal|bitte|please))*${PART} (M\\d+)(?: (?:coins?|zu|weg|bitte|mal))*(?: (?:,|[.;]|and|und|then|dann))+ (?:kauf\\w*|hol\\w*|nimm)(?: (?:mir|mal|dann|bitte))* (?:damit|davon|dafuer)${FILL} (M\\d+)${END}`,
    ),
  ],
  /** "Swap my link for sol", "tausch die hälfte meiner link in eth", "raus aus link und rein in sol". */
  SWAP = [
    patterned(
      ` (?:swap|switch|convert|exchange|trade|rotate|turn|tausch\\w*|umtausch\\w*|eintausch\\w*|wechsel\\w*|wechsle|wandel\\w*|wandle|mach|change)(?: (?:mal|bitte|please|mir|out of|from|aus|out))*${PART} (M\\d+)(?: (?:coins?|bitte|mal|um|over))* ${INTO}${FILL} (M\\d+)(?: (?:um|coins?|ein|rein))*${END}`,
    ),
    patterned(
      ` (?:(?:move|get|go|shift|geh|switch|rotate)(?: (?:me|mich|mal))* )?(?:out of|raus aus|aus|from)${PART} (M\\d+)(?: raus)?(?: (?:,|and|und|then|dann|lieber))* (?:into|rein in|in|to|nach)${FILL} (M\\d+)(?: (?:rein|coins?))*${END}`,
    ),
  ],
  /** "As much gold as my hype trade is worth", "same size as my btc long", "für den Betrag, den meine links jetzt wert sind". */
  WORTH = patterned(
    ` (?:(?:for|with|fuer|mit|um|in|at)(?: (?:the|den|exactly|genau))* )?(?:(?:the )?(?:exact |exactly the |genau )?same (?:size|amount|value|money|dollars)|as (?:much|big)|(?:genau )?(?:so viel|genauso viel|gleich viel|den betrag|die summe|gleich gross|genauso gross|same size|gleiche groesse|gleicher groesse))((?: (?:in|on|of|for|auf|fuer|bei|a|an|einen?|new|neuen?|long|short|M\\d+|geld|money|,))*) (?:as|wie|den|die|das|that|which|what)(?:(?: (?:in|bei))? (?:my|mein\\w*|the|der|die|den)| (?:i|ich|ive) (?:(?:have|hab|habe|got|hold|halte|own) )?(?:in|bei|of|on|von)(?: (?:my|meinen?|the))?) (M\\d+)(?: (?:habe|hab|drin|stecken|trade|position|long|short|coins?|s|is|are|ist|sind|right|now|jetzt|gerade|currently|at the moment|worth|wert|has|hat|big|gross|in))*(?= |$)`,
  ),
  /** "3 percent below my entry", "30 dollars over where I got in". */
  FROM_ENTRY =
    / ([CDN])(\d+)(?: (?:dollars?|bucks|usd))? (below|under|beneath|unter|above|over|ueber) (?:(?:my|the|mein\w*|dem|den|der) )*(?:entry(?: price)?|einstiegs?\w*|einstands?\w*|kaufpreis|where i (?:got in|bought(?: it| in)?|opened))(?= )/g,
  /** "3 sol, so about 180 dollars". */
  ABOUT =
    / ([NS])(\d+)( (?:of |coins? |stueck )?(M\d+))((?: (?:,|so|thats|that is|also|das sind|sind|macht|roughly|around|about|like|or|etwa|rund|ca|circa|ungefaehr|knapp|call it|worth|is|be|should|must|muessten|das|sein))+) D(\d+)(?: worth)?(?= (?:[,.!]|$|and|und|at|with|mit|bei|long|short|stop|target))/;

const FALLS =
    'drops?|falls?|dips?|slips?|sinks?|slides?|goes down|moves down|comes down|faellt|fallt|sinkt|rutscht|runtergeht|runter geht|nachgibt|abrutscht',
  RISES = 'rises?|climbs?|jumps?|goes up|moves up|steigt|klettert|hochgeht|hoch geht|raufgeht|zulegt',
  HERE =
    '(?:from here(?: on)?|from now(?: on)?|from the current price|from (?:its|the) price now|von hier(?: aus| an)?|von jetzt(?: an)?|ab hier|ab jetzt|vom jetzigen (?:kurs|preis)|more|weiter)',
  BY = '(?:by|um|another|noch|weitere|nochmal|noch mal|a further)',
  /** "If it drops 50 bucks from here", "wenn btc um 500 dollar fällt": so far from the price now. */
  STEP = [
    patterned(
      ` (${FALLS}|${RISES})((?: ${BY})*) ([ND])(\\d+)(?: (?:dollars?|bucks|usd))?((?: ${HERE})*)(?= (?!(?:to|auf|unter|ueber|below|above|under|over|bis|or|oder|and [ND]) ))`,
    ),
    patterned(
      `((?: ${BY})*) ([ND])(\\d+)(?: (?:dollars?|bucks|usd))?((?: ${HERE})*) (${FALLS}|${RISES})(?= (?!(?:to|auf|unter|ueber|or|oder) ))`,
    ),
  ],
  /** "Wenn es 50 dollar billiger ist", "when it's 50 bucks cheaper". */
  CHEAPER =
    / (if|when|once|wenn|sobald|falls)((?: (?:its|it is|it gets|its price is|the price is|it|es|er|sie|der preis|der kurs|M\d+|M\d+ is|is|gets|nochmal|noch|another|um|by))*) ([ND])(\d+)(?: (?:dollars?|bucks|usd))? (cheaper|lower|billiger|guenstiger|tiefer|niedriger|dearer|higher|hoeher|teurer)(?: (?:ist|is|wird|geworden ist|than now|than it is now|als jetzt|gets))*(?= )/;
/** The price it would have then, or what it costs where that is more than the price. */
function stepped(s: Mine, text: string, figures: Figure[], coins: readonly Coin[], mark: (id: MarketId) => Amount | null): string {
  const names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => Number(x.slice(2))))];
  if (
    names.length !== 1 ||
    / (?:trade|position|posi|account|konto|i|ich|we|wir) (?:drops?|falls?|rises?|climbs?|faellt|steigt) /.test(text)
  )
    return text;
  const m = coins[names[0]!]?.ms[0],
    now = m && mark(m.id);
  if (!m || !now) return text;
  const cheap = CHEAPER.exec(text);
  if (cheap && !/ (?:stop|stopp|sl|target|tp|ziel|order|bid) /.test(text)) {
    const f = figures[Number(cheap[4])]!,
      down = !/^(?:dearer|higher|hoeher|teurer)$/.test(cheap[5]!);
    return f.or.length || f.v <= ZERO || f.v * 3n > now
      ? text
      : text.replace(
          cheap[0],
          ` ${cheap[1]!}${cheap[2]!} ${/^(?:if|when|once)$/.test(cheap[1]!) ? (down ? 'falls' : 'rises') : down ? 'faellt' : 'steigt'} to N${figures.push({ is: 'N', v: toStep(m, down ? now - f.v : now + f.v), or: [] }) - 1}`,
        );
  }
  for (const [k, of] of STEP.entries()) {
    const x = of.exec(text);
    if (!x) continue;
    const [way, by, is, n, here] = k ? [x[5]!, x[1]!, x[2]!, x[3]!, x[4]!] : [x[1]!, x[2]!, x[3]!, x[4]!, x[5]!],
      f = figures[Number(n)]!,
      far = `${by}${here}`.trim() !== '',
      down = patterned(`^(?:${FALLS})$`).test(way);
    // "Buy the dip 100 bucks", "unter 1500 fällt 200 dollar".
    if (/ (?:the|this|that|a|den|dem|der|einen|[ND]\d+)$/.test(text.slice(0, x.index)) && !(k && !by)) return text;
    if (f.or.length || f.v <= ZERO || (is === 'N' && (!far || f.v < 100n * ONE))) return text;
    if (f.v * 3n <= now)
      return text.replace(x[0], ` ${way} to N${figures.push({ is: 'N', v: toStep(m, down ? now - f.v : now + f.v), or: [] }) - 1}`);
    return f.v > now && far && down && s.pos.some((p) => p.market === m.id) ? text.replace(x[0], ` costs me another D${n}`) : text;
  }
  return text;
}

/** "Buy 100 btc and tell me when …": a hundred of them is more than all they have would ever buy, so it is dollars. */
function inMoney(s: Mine, text: string, figures: Figure[], coins: readonly Coin[], mark: (id: MarketId) => Amount | null): string {
  const all = s.money?.equity;
  if (!all || / (?:coins?|stueck|shares?|tokens|units|stk) /.test(text)) return text;
  // "Buy doge 100", "long xrp 60 stop 3 percent": behind the name it is money, whatever one of them costs.
  const behind = text.replace(
    /( (?:buy|kauf|kaufe|long|short|get|grab|hol)) (M\d+) N(\d+)(?= (?:[,.!]|$|and|und|stop|stopp|sl|target|tp|ziel|with|mit|please|bitte|X\d+)(?: |$))/g,
    (hit, is: string, m: string, n: string) => {
      const f = figures[Number(n)]!,
        k = coins[Number(m.slice(1))]?.ms[0],
        at = k && mark(k.id);
      return !at || f.or.length || f.v < 20n * ONE || (f.v * 3n > at && f.v < at * 3n)
        ? hit
        : `${is} ${m} D${figures.push({ ...f, is: 'D' }) - 1}`;
    },
  );
  return behind.replace(
    /(^| (?:buy|buying|kauf|kaufe|kaufen|long|short|get|grab|hol|nimm|me|mir)(?: (?:mal|bitte|just|please))*) N(\d+) (M\d+)(?= )/g,
    (hit, before: string, n: string, m: string) => {
      const f = figures[Number(n)]!,
        k = coins[Number(m.slice(1))]?.ms[0],
        at = k && mark(k.id),
        each = at && /^k[A-Z]/.test(k.base) ? at / 1000n : at;
      if (
        !each ||
        f.or.length ||
        f.v < 20n * ONE ||
        mul(f.v, each) < all * 12n ||
        f.v * 2n > each ||
        (f.v * 1000n * 2n > each && f.v * 1000n < each * 2n)
      )
        return hit;
      return `${before} D${figures.push({ ...f, is: 'D' }) - 1} of ${m}`;
    },
  );
}
/** The word before it: "62 fifty". */
function split(text: string, figures: Figure[], coins: readonly Coin[], mark: (id: MarketId) => Amount | null): string {
  const names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => Number(x.slice(2))))],
    m = names.length === 1 ? coins[names[0]!]?.ms[0] : undefined,
    now = m && mark(m.id);
  if (!now) return text;
  // "Stop 47 five": 47,500 where it costs as much, and 62.50 for something at 60.
  const text1 = text.replace(
    / (at|to|auf|bei|zu|above|below|under|over|unter|ueber|hits|stop|stopp|sl|target|tp|ziel) N(\d+) N(\d+)(?= (?:[,.!?]|$|and|und|please|bitte|with|mit|then|dann|stop|target|stopp|ziel|for|fuer|on|bei|tp|sl)(?: |$))/g,
    (hit, w: string, a: string, b: string) => {
      const [x, y] = [figures[Number(a)]!, figures[Number(b)]!.v],
        scale = now >= 10000n * ONE ? 1000n : 1n;
      return x.v % ONE === ZERO &&
        x.v >= 10n * ONE &&
        x.v < 1000n * ONE &&
        y % ONE === ZERO &&
        y >= ONE &&
        y < 10n * ONE &&
        x.v * scale * 2n > now &&
        x.v * scale < now * 2n
        ? ` ${w} N${figures.push({ is: 'N', v: x.v * scale + (y * scale) / 10n, or: [] }) - 1}`
        : hit;
    },
  );
  if (text1 !== text || now >= 1000n * ONE) return text1;
  return text.replace(
    / (at|to|auf|bei|zu|above|below|under|over|unter|ueber|hits) N(\d+) N(\d+)(?= (?:[,.!?]|$|and|und|please|bitte|with|mit|then|dann|stop|target|stopp|ziel) ?)/g,
    (hit, w: string, a: string, b: string) => {
      const [x, y] = [figures[Number(a)]!.v, figures[Number(b)]!.v];
      // "At 62 fifty" is 62.50 where it costs as much.
      return x % ONE === ZERO &&
        y % ONE === ZERO &&
        x >= ONE &&
        y >= 10n * ONE &&
        y < 100n * ONE &&
        x * 2n > now &&
        x < now * 2n &&
        y * 3n !== now
        ? ` ${w} N${figures.push({ is: 'N', v: x + y / 100n, or: [] }) - 1}`
        : hit;
    },
  );
}

/** "100 of my own money", "$100 margin", "mit 100 Eigenkapital": what goes into it, before the leverage. */
const OWN =
    '(?:(?: (?:of|von|vom|as|als|an|in))*(?: (?:my|mein\\w*|the))?(?: (?:own (?:money|dollars|cash|funds|capital)|eigen\\w* (?:geld|geldes|gelde|kohle|kapital|dollar|mitteln?|tasche)|own|margin|marge|eigenkapital|eigengeld|eigenmitteln?|collateral|sicherheit|margin money)))',
  OWN_SUM = [
    patterned(` ([ND])(\\d+)(?: (?:dollars?|bucks|usd))?${OWN}(?= )`, 'g'),
    / (?:own (?:money|dollars|cash|funds|capital)|margin|marge|eigenkapital|collateral)(?: (?:of|von|is|ist|:|at))* ([ND])(\d+)(?: (?:dollars?|bucks|usd))?(?= )/g,
    / ([ND])(\d+)(?: (?:dollars?|bucks|usd))? (?:of |von )(?:my|mein\w*) (?:money|cash|funds|geld|kohle)(?= )/g,
  ],
  THERE_ALREADY =
    / (?:add|adding|more|extra|mehr|nachschiess\w*|nachleg\w*|dazu|drauf|remove|take|pull|top|top up|behind|hinzu\w*|raise|lower|increase|reduce|free|close|schliess\w*|my (?:M\d+|long|short|trade|position)|mein\w* (?:M\d+|long|short|trade|position)|cross|isolated|isoliert\w*|how|wie|what|was) /;
/** The trade as large as that makes it. The form says both before anything is confirmed. */
function leveraged(s: Mine, text: string, figures: Figure[], coins: readonly Coin[]): string {
  if (!/ (?:long\w*|short\w*|buy|kauf\w*|into|in|auf|on) /.test(text) || THERE_ALREADY.test(text)) return text;
  const xs = [...text.matchAll(/ X(\d+)(?= )/g)],
    names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => Number(x.slice(2))))],
    m = names.length === 1 ? coins[names[0]!]?.ms : undefined;
  if (!names.length || xs.length > 1) return text;
  // "Another 75 in margin on eth" goes to the trade that is there. A new one says how large it gets, or that it is new.
  if (
    / (?:margin|marge|collateral|sicherheit) /.test(text) &&
    (!/ (?:long|short) /.test(text) ||
      (!xs.length && !/ (?:a|an|new|einen|nen|neuen) (?:M\d+ )?(?:long|short) | (?:long|short) (?:a |some )?M\d+ /.test(text)) ||
      / (?:another|noch|nochmal|needs?|braucht|give|gib|added|adding|onto) /.test(text))
  )
    return text;
  for (const [k, of] of OWN_SUM.entries()) {
    const hits = [...text.matchAll(of)];
    if (!hits.length || (k === 2 && !xs.length)) continue;
    // "So it's worth 500 with 100 of my own": five times as much.
    const others = [...text.matchAll(/ [ND](\d+)(?= )/g)].filter(
        (x) => !hits.some((h) => h[0].includes(` ${h[1]}${h[2]}`) && h[2] === x[1]),
      ),
      own = figures[Number(hits[0]![2])]!.v;
    if (
      !xs.length &&
      hits.length === 1 &&
      others.length === 1 &&
      / (?:worth|position|size|total|insgesamt|gross|big|volumen|trade|control|bewegen) /.test(text)
    ) {
      const all = figures[Number(others[0]![1])]!.v;
      if (own > ZERO && all > own && all % own === ZERO && all / own <= 50n)
        return text
          .replace(of, ' ')
          .replace(
            ` ${others[0]![0].trim()} `,
            ` D${figures.push({ is: 'D', v: all, or: [] }) - 1} with X${figures.push({ is: 'X', v: (all / own) * ONE, or: [] }) - 1} `,
          );
      return text;
    }
    const lev = xs.length
      ? figures[Number(xs[0]![1])]!.v
      : m?.length
        ? s.setting(m.find((x) => x.kind === 'perp')?.id ?? m[0]!.id)?.lev
        : undefined;
    if (!lev || lev < ONE) return text;
    return text.replace(
      of,
      (_hit, _is: string, n: string) => ` D${figures.push({ is: 'D', v: (figures[Number(n)]!.v * lev) / ONE, or: [] }) - 1}`,
    );
  }
  return text;
}

/** "Eth raus bei 1700 oder 1500", "sell btc at 53 or 46 whichever comes first": out at either of them, one above and one below. */
function either(
  s: Mine,
  text: string,
  figures: Figure[],
  coins: readonly Coin[],
  named: (id: MarketId) => string,
  mark: (id: MarketId) => Amount | null,
): string {
  const names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => Number(x.slice(2))))],
    p = names.length === 1 ? s.pos.find((x) => coins[names[0]!]?.ms.some((m) => m.id === x.market)) : undefined,
    now = p && mark(p.market),
    m = p && coins[names[0]!]!.ms.find((x) => x.id === p.market);
  if (!p || !now || !m) return text;
  if (
    !/ (?:close|sell|exit|out|dump|raus|zu|verkauf\w*|schliess\w*|dicht|weg|bail) /.test(text) ||
    / (?:stop|stopp|sl|target|tp|ziel|half|haelfte|rest|buy|kauf\w*|tell|alert|bescheid|order|short|not|nicht|no|nee|nein|sorry|wait|actually|lieber|doch|make) /.test(
      text,
    )
  )
    return text;
  const x =
    / [ND](\d+)(?: (?:dollars?|bucks))?(?: ,)? (?:or|oder)(?: (?:at|bei|auf|if|when|wenn|it|er|es|hits|drops|falls|goes|to|unter|ueber|below|above|rises|faellt|steigt|geht))* [ND](\d+)(?= )/.exec(
      text,
    );
  if (!x || (text.match(/ [A-LN-Z]\d+(?= )/g) ?? []).length !== 2) return text;
  const at = (n: string): Amount | undefined =>
      ((f) => [f.v, f.v * 1000n, ...f.or].find((v) => v * 2n > now && v < now * 2n))(figures[Number(n)]!),
    [a, b] = [at(x[1]!), at(x[2]!)];
  if (a === undefined || b === undefined || a > now === b > now) return text;
  const [high, low] = a > b ? [a, b] : [b, a],
    fig = (v: Amount): string => `N${figures.push({ is: 'N', v: toStep(m, v), or: [] }) - 1}`;
  return ` set the stop of ${named(p.market)} to ${fig(p.dir === 1 ? low : high)} and the target to ${fig(p.dir === 1 ? high : low)} `;
}
/** "Bet 50 that btc hits 52k": up or down follows from the price now, and there it is won. */
function betOn(text: string, figures: Figure[], coins: readonly Coin[], mark: (id: MarketId) => Amount | null): string {
  return text.replace(
    /^((?: (?:i|ich|ill|id|will|ok|please|bitte|and|und|lets|want to|just|mal))*) (?:bet|wager|wette|wett|setz|setze|put)(?: (?:me|mir|mal|bitte))* ([ND])(\d+)(?: (?:dollars?|bucks))?(?: (?:that|dass|on|auf|darauf|drauf|it|,))+ (M\d+)(?: (?:will|would|is|gonna|going to|noch|bald|wieder|still|auf|to|hits?|hitting|reaches|reaching|gets?|getting|goes|going|touches|erreicht|geht|steigt|faellt|klettert|knackt|schafft|drops|falls|climbs|rises))+ ([ND])(\d+)(?: (?:erreicht|geht|steigt|faellt|knackt|schafft|this week|today|heute|soon|bald|diese woche))*(?=(?: [.!])* $)/,
    (hit, pre: string, _a: string, n: string, m: string, _b: string, t: string) => {
      const k = coins[Number(m.slice(1))]?.ms[0],
        now = k && mark(k.id),
        f = figures[Number(t)]!,
        at = now ? [f.v, f.v * 1000n, ...f.or].find((v) => v * 2n > now && v < now * 2n) : undefined;
      if (!now || at === undefined || at === now) return hit;
      return `${pre} ${at > now ? 'long' : 'short'} ${m} with D${figures.push({ ...figures[Number(n)]!, is: 'D' }) - 1} target N${figures.push({ is: 'N', v: at, or: [] }) - 1}`;
    },
  );
}

const OVER = '(?:above|over|higher than|more than|beyond|past|ueber|hoeher als|teurer als|mehr als|oberhalb von)',
  UNDER =
    '(?:below|under|lower than|less than|cheaper than|beneath|unter|tiefer als|niedriger als|billiger als|guenstiger als|weniger als|unterhalb von)',
  ITS = '(?:its|it is|it s|he is|hes|the price is|price is|er|es|sie|der preis|der kurs|M\\d+|M\\d+ is|is|ist|it|he|its price is)',
  FILLS = '(?:still|noch|immer|already|schon|gerade|currently|trading|at|bei|only|nur|just)',
  AT = '(?: (?:at|bei|zu|fuer|for|auf))?',
  /** "But not above 1600", "unless it's over 1600", "aber höchstens zu 1500": how dear or how cheap it may be. */
  CAPS: readonly (readonly [is: 'most' | 'least', of: RegExp])[] = (
    [
      ['most', `(?:not|nicht|never|nie|no|keinesfalls|auf keinen fall)${AT} ${OVER}`],
      ['least', `(?:not|nicht|never|nie|no|keinesfalls|auf keinen fall)${AT} ${UNDER}`],
      ['most', `(?:unless|except if|except when|not if|nicht wenn|ausser(?: wenn)?|es sei denn)(?: ${ITS})*(?: ${FILLS})* ${OVER}`],
      ['least', `(?:unless|except if|except when|not if|nicht wenn|ausser(?: wenn)?|es sei denn)(?: ${ITS})*(?: ${FILLS})* ${UNDER}`],
      [
        'most',
        `(?:as long as|so long as|provided|only while|while|only if|nur wenn|only when|solange?|sofern|if|wenn|falls)(?: ${ITS})+(?: ${FILLS})* ${UNDER}`,
      ],
      [
        'least',
        `(?:as long as|so long as|provided|only while|while|only if|nur wenn|only when|solange?|sofern|if|wenn|falls)(?: ${ITS})+(?: ${FILLS})* ${OVER}`,
      ],
      ['most', `(?:only|nur)${AT} ${UNDER}`],
      ['least', `(?:only|nur)${AT} ${OVER}`],
      [
        'most',
        `(?:hoechstens|maximal|max|at most|no higher than|no more than|not more than|nicht mehr als|not higher than)(?: (?:zu|bei|at|for|fuer|auf|a price of))+`,
      ],
      ['most', `(?:no|not) (?:higher|dearer) than`],
      ['least', `(?:mindestens|at least|no lower than|no less than)(?: (?:zu|bei|at|for|fuer|auf|a price of))+`],
      ['least', `(?:no|not) (?:lower|cheaper) than`],
    ] as const
  ).map(([is, of]) => [
    is,
    patterned(
      `(?: ,)?(?: (?:but|aber|and|und|just|though|allerdings|however))* ${of} (N\\d+)(?: (?:ist|is|liegt|steht|kostet|costs|bleibt|stays|notiert|each|per coin|pro stueck|a piece|a coin|das stueck))*(?= (?:[,.!?]|$|and|und|with|mit|please|bitte|stop|target|for|fuer) ?)`,
    ),
  ]),
  /** "But if it's over 1600 don't". */
  DONT: readonly (readonly [is: 'most' | 'least', of: RegExp])[] = (
    [
      ['most', OVER],
      ['least', UNDER],
    ] as const
  ).map(([is, of]) => [
    is,
    patterned(
      `(?: ,)?(?: (?:but|aber|and|und))* (?:if|when|wenn|falls|sobald)(?: ${ITS})*(?: ${FILLS})* ${of} (N\\d+)(?: (?:ist|liegt|steht|kostet|geht|goes))?(?: ,)?(?: (?:then|dann|please|bitte|just))* (?:dont|do not|dont do it|dont buy(?: it)?|leave it|forget it|skip it|no|not|nicht|dann nicht|lass es|lass|lieber nicht|kauf nicht|kauf es nicht|nicht kaufen)(?= (?:[,.!?] ?)*$)`,
    ),
  ]);
/** A trade with the dearest it may be. Where it costs less now, nothing is left to wait for; where it costs more, it waits for that price. */
function capped(text: string, figures: Figure[], coins: readonly Coin[], mark: (id: MarketId) => Amount | null): string {
  const names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => Number(x.slice(2))))],
    m = names.length === 1 ? coins[names[0]!]?.ms[0] : undefined,
    now = m && mark(m.id),
    short = / (?:short\w*|sell|verkauf\w*) /.test(text);
  if (
    !now ||
    (!short && !/ (?:buy|kauf\w*|long|get|grab|hol\w*|nimm|put|steck\w*|in|into) /.test(text)) ||
    (short && / (?:long|buy|kauf\w*) /.test(text.replace(/ (?:as|so) long as /, ' ')))
  )
    return text;
  if (
    / (?:tell|alert|ping|notify|bescheid|melde?|warn\w*|stop|stopp|sl|remind|erinner\w*|close|schliess\w*|my|mein\w*|order|bid) /.test(text)
  )
    return text;
  for (const [is, of] of [...DONT, ...CAPS]) {
    const x = of.exec(text);
    if (!x || (is === 'most') === short) continue;
    const n = figures[Number(x[1]!.slice(1))]!,
      at = [n.v, ...n.or].find((v) => v * 2n > now && v < now * 2n);
    if (at === undefined || !/ [NDCSX]\d+ | (?:all|alles) /.test(text.replace(x[0], ''))) continue;
    const already = short ? now >= at : now <= at;
    return text.replace(x[0], already ? '' : ` at N${figures.push({ is: 'N', v: at, or: [] }) - 1}`);
  }
  return text;
}

export function worthOf(
  s: Mine,
  given: string,
  figures: Figure[],
  coins: readonly Coin[],
  named: (id: MarketId) => string,
  mark: (id: MarketId) => Amount | null,
): string {
  given = betOn(either(s, given, figures, coins, named, mark), figures, coins, mark);
  let text = capped(
    stepped(s, leveraged(s, split(inMoney(s, given, figures, coins, mark), figures, coins, mark), figures, coins), figures, coins, mark),
    figures,
    coins,
    mark,
  );
  const cents = ONE / 100n,
    idsOf = (m: string): MarketId[] => (coins[Number(m.slice(1))]?.ms ?? []).map((x) => x.id),
    coin = (m: string): Mine['coins'][number] | undefined => s.coins.find((c) => idsOf(m).includes(c.market)),
    pos = (m: string): Mine['pos'][number] | undefined => s.pos.find((p) => idsOf(m).includes(p.market)),
    dollars = (v: Amount): string => `D${figures.push({ is: 'D', v: (v / cents) * cents, or: [] }) - 1}`,
    /** How many of the coins they hold. Null: it isn't clear. */
    share = (part: string, have: Amount, at: Amount): { readonly n: Amount; readonly said: string; readonly usd?: Amount } | null => {
      const figs = part.match(/[SCND]\d+/g) ?? [];
      if (figs.length > 1) return null;
      if (!figs.length) return / half /.test(` ${part} `) ? { n: have / 2n, said: 'half of' } : { n: have, said: '' };
      const f = figures[Number(figs[0]!.slice(1))]!,
        n = f.is === 'S' ? mul(have, f.v) : f.is === 'C' ? mul(have, f.v) / 100n : f.is === 'D' ? (f.v * ONE) / at : f.v;
      return n > ZERO && n <= have
        ? { n, said: `${figs[0]!}${f.is === 'N' ? '' : f.is === 'D' ? ' worth of' : ' of'}`, ...(f.is === 'D' ? { usd: f.v } : {}) }
        : null;
    };
  // ---- one coin turned into another
  for (const of of [...SOLD, ...SWAP]) {
    const m = of.exec(text);
    if (!m) continue;
    const [part, from, to] = [m[1]!, m[2]!, m[3]!],
      held = coin(from),
      at = held && mark(held.market),
      some = held && at && share(part, held.amount, at);
    if (!held || !at || !some || pos(from) || idsOf(to).includes(held.market) || !idsOf(to).length) break;
    const v = some.usd ?? mul(some.n, at);
    if (v < ONE) break;
    text = text.replace(m[0], ` sell ${some.said ? `${some.said} ` : ''}my ${from} and buy ${dollars(v)} of ${to}`);
    break;
  }
  // ---- as large as what they have
  const w = WORTH.exec(text);
  if (w) {
    const p = pos(w[2]!),
      c = coin(w[2]!),
      id = (p ?? c)?.market,
      at = id && mark(id);
    if (at && !(p && c)) text = text.replace(w[0], ` with ${dollars(mul(p ? p.size : c!.amount, at))}${w[1]!}`);
  }
  // ---- from where they got in
  // Another amount beside them is the size of a new trade, and its entry is still to come.
  // "Sol stop 5 percent from entry": on the side where a stop of that trade has to stand.
  if (s.pos.length)
    text = text.replace(
      / (stop|stopp|sl|target|ziel|tp)((?: [^ ]+){0,6}?) ([CDN]\d+)(?: (?:dollars?|bucks|usd))? (?:away from|from|off|von|vom)(?= (?:(?:my|the|mein\w*|dem|den|der) )*(?:entry|einstieg|einstand|kaufpreis|where i (?:got in|bought|opened)) )/,
      (hit, what: string, between: string, fig: string) => {
        const names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => x.trim()))],
          those = names.length ? s.pos.filter((p) => names.some((m) => idsOf(m).includes(p.market))) : s.pos;
        return those.length === 1 ? ` ${what}${between} ${fig} ${(those[0]!.dir === 1) === what.startsWith('s') ? 'below' : 'above'}` : hit;
      },
    );
  const rest = text
    .replace(FROM_ENTRY, ' ')
    .replace(/ (?:stop|stopp|sl|target|tp|ziel)(?: (?:at|to|auf|bei|zu|loss|is|of))* [NDCR]\d+(?= )/g, ' ');
  if (rest !== text && !/ [NDSCXF]\d+ /.test(rest)) {
    const names = [...new Set((text.match(/ M\d+(?= )/g) ?? []).map((x) => x.trim()))],
      those = names.length ? s.pos.filter((p) => names.some((m) => idsOf(m).includes(p.market))) : s.pos;
    if (those.length === 1 && those[0]!.size > ZERO) {
      const p = those[0]!,
        entry = (p.cost * ONE) / p.size,
        m = coins.flatMap((c) => c.ms).find((x) => x.id === p.market);
      text = text.replace(FROM_ENTRY, (hit, is: string, n: string, way: string) => {
        const f = figures[Number(n)]!,
          off = is === 'C' ? (entry * f.v) / (100n * ONE) : f.v,
          price = /^(?:below|under|beneath|unter)$/.test(way) ? entry - off : entry + off;
        return f.or.length || off <= ZERO || price <= ZERO || off * 2n > entry
          ? hit
          : ` at N${figures.push({ is: 'N', v: m ? toStep(m, price) : price, or: [] }) - 1}`;
      });
    }
  }
  // ---- the same amount said twice, once in coins and once in dollars
  text = text.replace(ABOUT, (hit, is: string, n: string, name: string, m: string, _so: string, d: string) => {
    const id = idsOf(m)[0],
      at = id && mark(id),
      v = at ? mul(figures[Number(n)]!.v, at) : ZERO,
      said = figures[Number(d)]!.v;
    return v > ZERO && (said > v ? said - v : v - said) * 7n < v
      ? ` ${is}${n} coins${name.replace(/^ (?:of |coins? |stueck )?/, ' ')}`
      : hit;
  });
  // ---- "2x on all my trades"
  const all =
      / (?:on|for|of|in|bei|auf|fuer|von)? ?(?:all|every|each|alle\w*|jede\w*|saemtliche\w*)(?: (?:of|my|mein\w*|the|den|open|offenen?|single|running|laufenden?))* (?:trades?|positions?|positionen|longs? and shorts?) /.exec(
        text,
      ),
    x = [...text.matchAll(/ (X\d+)(?= )/g)];
  if (all && x.length === 1 && / (?:leverage|hebel|lever) /.test(text) && !/ [NDCSM]\d+ /.test(text) && s.pos.length > 1)
    text = ` ${s.pos.map((p) => `set the leverage of ${named(p.market)} to ${x[0]![1]}`).join(' and ')} `;
  // "Swap my eth for sol", where eth is a trade and not a coin that has a worth of its own.
  return text.replace(
    /^((?: (?:please|bitte|ok|so|can you|kannst du))*) (?:swap|exchange|trade|switch|tausch\w*)(?: (?:my|mein\w*|all my|the|bitte|mal))+ (M\d+)(?: (?:position|long|coins?))? (?:for|into|to|gegen|in)(?: (?:a|an|some))* (M\d+)(?: (?:um|ein))?(?= (?:[,.!] )*$)/,
    (hit, a: string, m: string, n: string) => (m === n ? hit : `${a} close my ${m} and buy ${n}`),
  );
}
/** "Add 100 to my sol trade", which is a short: it gets larger the way it goes. */
export function addedTo(s: Mine, given: string, figures: Figure[], coins: readonly Coin[]): string {
  if (/ (?:margin|marge|stop|stopp|sl|target|ziel|tp|leverage|hebel|collateral|sicherheit) /.test(given)) return given;
  const held = (m: string): Mine['pos'][number] | undefined =>
      s.pos.find((x) => coins[Number(m.slice(1))]?.ms.some((k) => k.id === x.market)),
    by = (hit: string, fig: string, m: string): string => {
      const p = held(m),
        f = figures[Number(fig.slice(1))]!;
      if (!p) return hit;
      const way = p.dir === 1 ? 'long' : 'short';
      // "Add 50 percent to my eth": half as much again.
      return fig[0] === 'C' || fig[0] === 'S'
        ? ` ${way} N${figures.push({ is: 'N', v: mul(p.size, f.v) / (fig[0] === 'C' ? 100n : 1n), or: [] }) - 1} coins ${m}`
        : ` ${way} ${m} with ${fig}`;
    },
    text = given
      .replace(
        / (?:increase|grow|raise|up|bump up|boost|vergroesser\w*|erhoeh\w*|stock\w*)(?: (?:my|the|mein\w*|den|die|das|der|size|of))* (M\d+)(?: (?:trade|position|posi|long|short|size))* (?:by|um)(?: (?:a|die|ein))? ([CNDS]\d+)(?: (?:dollars?|bucks|auf))*(?= (?:[,.!]|and|und|please|bitte|$))/,
        (hit, m: string, fig: string) => by(hit, fig, m),
      )
      // "Make my eth 20 percent bigger", "make my eth bigger by half".
      .replace(
        / (?:make|mach\w*)(?: (?:my|the|mein\w*|den|die|das|mal|bitte))* (M\d+)(?: (?:trade|position|posi|long|short|size))* (?:(?:um |by )?(?:a |die |ein )?([CDS]\d+) (?:bigger|larger|groesser)|(?:bigger|larger|groesser) (?:by|um) (?:a |die |ein )?([CDS]\d+))(?= (?:[,.!]|and|und|please|bitte|$))/,
        (hit, m: string, a: string | undefined, b: string | undefined) => by(hit, a ?? b!, m),
      )
      .replace(
        / (?:(?:my|the|mein\w*|den|die|das|der) )*(M\d+)(?: (?:trade|position|posi|long|short))* (?:nochmal |noch |bitte )*(?:um|by) ([CND]\d+)(?: (?:dollars?|bucks))? (?:aufstock\w*|vergroesser\w*|erhoeh\w*|bigger|larger|groesser(?: machen)?)(?= )/,
        (hit, m: string, fig: string) => by(hit, fig, m),
      )
      .replace(
        / (?:(?:my|the|mein\w*|den|die|das|der|bitte|mal) )*(M\d+)(?: (?:trade|position|posi|long|short|bitte|mal|noch))* (?:aufstocken|vergroessern|erhoehen) (?:um|by) ([CND]\d+)(?: (?:dollars?|bucks))?(?= (?:[,.!]|and|und|please|bitte|$))/,
        (hit, m: string, fig: string) => by(hit, fig, m),
      )
      .replace(
        / (?:(?:my|the|mein\w*|den|die|das|der|bitte|mal) )*(M\d+)(?: (?:trade|position|posi|long|short|bitte|mal|noch))* (?:aufstocken|vergroessern|erhoehen) (?:um|by) ([CND]\d+)(?: (?:dollars?|bucks))?(?= (?:[,.!]|and|und|please|bitte|$))/,
        (hit, m: string, fig: string) => by(hit, fig, m),
      )
      .replace(
        / (?:add|put)(?: (?:another|noch))* (C\d+)(?: (?:more|mehr))* (?:to|on|onto|zu|auf)(?: (?:my|the|mein\w*|den|dem|die|der))+ (M\d+)(?: (?:trade|position|posi|long|short))?(?= (?:[,.!]|and|und|please|bitte|$))/,
        (hit, fig: string, m: string) => by(hit, fig, m),
      );
  return text.replace(
    / (?:add|put|leg|lege|pack|packe|chuck|throw|stick)(?: (?:another|noch|nochmal|mal|bitte))* ([ND]\d+)(?: (?:dollars?|bucks|more|mehr))* (?:to|on|onto|into|zu|auf|in)(?: (?:my|the|mein\w*|den|dem|die|der))+ (M\d+) (?:trade|position|posi)(?: (?:drauf|dazu|rein))?(?= )/,
    (hit, fig: string, m: string) => {
      const p = s.pos.find((x) => coins[Number(m.slice(1))]?.ms.some((k) => k.id === x.market));
      return p ? ` ${p.dir === 1 ? 'long' : 'short'} ${m} with ${fig}` : hit;
    },
  );
}
