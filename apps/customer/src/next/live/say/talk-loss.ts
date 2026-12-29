/**
 * "If hype costs me another 15 dollars I want out", "wenn der btc trade insgesamt 20 Dollar im Minus ist, soll er zugehen": what one may still lose on a
 * trade that is there, said in dollars. It is a stop, and at which price that is follows from the size of the trade.
 */
import { patterned } from './patterns';
import { ONE, parse, text as text0, toStep, ZERO, type Amount, type Mine } from './seen';
import type { Coin, Figure } from './talk-words';

const IF = '(?:if|once|when|as soon as|the moment|wenn|sobald|falls)',
  WHO =
    '(?:it|he|she|that|this|the|my|i|im|ive|is|has|had|goes|gets|me|on|with|in|at|trade|position|posi|long|short|coin|one|thing|er|sie|es|der|die|das|den|dem|mein\\w*|ich|mir|mich|bei|beim|mit|im|am|auf|bin|hab|habe|again|wieder|doch|any|anything|einer|eins|of|von|trades|positions|positionen|mine|really|about|like|so|just|only|than|als|M\\d+)',
  MORE =
    '(?:another|more|further|extra|from here(?: on)?|from now(?: on)?|noch(?: ?mal)?|nochmal|weitere|ab (?:jetzt|hier|heute)|von (?:hier|jetzt)(?: (?:an|aus|ab))?|mehr)',
  /** From where it stands now, and not in all. */
  ANOTHER = patterned(` (?!(?:more|mehr) (?:than|als) )${MORE}(?= )`),
  ALL = '(?:insgesamt|in total|total|overall|altogether|all in all|zusammen)',
  BAD =
    '(?:costs?|costing|loses?|losing|lost|down|minus|in the red|under water|kostet|verlier\\w*|verloren|im minus|minus|verlust|loss|miese|hinten|im roten)',
  SUM = '([DN]\\d+)(?: (?:dollars?|bucks|usd|\\$|quid))?',
  GOOD = '(?:up|make|makes|making|made|gain|plus|im plus|in the green|ahead|vorne|gewinn|profit|verdien\\w*|bringt|brings)',
  OUT =
    '(?:solls (?:zu|weg|dicht)(?: sein)?|take it|take the money|take the profit|take profit|cash (?:me )?out|cash it in|nimms mit|nimm (?:ihn |es |den gewinn |die )?mit|i want out|i want to be out|i need out|get me out|take me out|im (?:out|gone|done|off)|close it|close|sell it|sell|dump it|kill it|cut it|shut it(?: down)?|bail|ill (?:sell|close|bail)|(?:will|moechte|moecht|wuerd) ich (?:da )?(?:raus|draussen(?: sein)?|weg|aussteigen)|ich will (?:da )?(?:raus|draussen sein|weg|aussteigen)|bin ich (?:raus|draussen|weg)|steig ich aus|geh ich raus|hol mich raus|(?:ist|dann ist) (?:schluss|ende|feierabend|sense|aus)|soll (?:er|sie|es|der|die|das|der trade) (?:zugehen|zu|raus|weg|dicht)|mach(?:e|st du)? (?:(?:ihn|es|sie|das|den|die|den trade|alles|mein\\w*|M\\d+|short|long|trade) )+(?:zu|dicht|weg)|verkauf\\w*|schliess\\w*|zumachen|dichtmachen|rausgehen|aussteigen|raus damit|weg damit|raus|zu)',
  OF =
    '(?: (?:of|from|with|aus|beim|bei|mit|von|vom|it|this|that|the|my|dem|der|den|die|das|mein\\w*|trade|position|long|short|coin|one|then|dann|bitte|please|damit|da|there|M\\d+))*';
/** "Ab jetzt nicht mehr als 50": what is lost already doesn't count. */
const HERE = / (?:from here|from now|from this point|from today|ab jetzt|ab hier|ab heute|von hier|von jetzt|vom jetzigen \w+) /;
const COND = `${IF}((?: (?:${WHO}|${MORE}|${ALL}|${BAD}|${GOOD})){0,9}) ${SUM}((?: (?:${MORE}|${ALL}|${BAD}|${GOOD}|dollars?|bucks|usd|on|mit|bei|beim|in|the|my|dem|der|den|auf|auf dem|ist|is|bin|hat|hab|habe|macht|mache|bringt|im|trade|position|long|short|it|him|M\\d+))*)`,
  AFTER = patterned(
    ` ${COND}(?: ,)?(?: (?:then|dann|please|bitte|just|einfach|so))* ${OUT}${OF}(?= (?:[,.!?]|$|and|und|weil|because|cause|denn))`,
  ),
  BEFORE = patterned(
    ` (?:(?:please|bitte|just|also) )*((?:(?:beim|bei|aus|bei meinem|mit) (?:(?:dem|meinem|the|my) )?M\\d+(?: (?:long|short|trade))? )?)${OUT}(${OF})(?: ,)? ${COND}(?= (?:[,.!?]|$|and|und|weil|because|cause|denn))`,
  ),
  /** "Mehr als 40 Dollar Minus auf dem ganzen SOL short will ich nicht sehen", "I don't want to lose more than 40 on my sol short". */
  MOST =
    / (?:(?:i )?(?:dont|do not|wont|cant|never) (?:want to |wanna |let me |afford to )?(?:lose|risk losing) (?:any )?more than ([DN]\d+)|(?:mehr als|nicht mehr als) ([DN]\d+)(?: (?:minus|verlust|miese))?)((?: (?:on|auf|bei|beim|mit|in|dem|der|den|the|my|mein\w*|whole|ganzen|gesamten|trade|position|long|short|it|minus|verlust|M\d+))+)(?: (?:(?:will|moechte|moecht|darf|mag|kann|gibts|gibt es|gehen|lass)(?: (?:ich|da|mir|es|er|der|das|auf keinen fall))* (?:nicht|nix|nie)(?: (?:sehen|verlieren|haben|machen|riskieren|geben|akzeptieren|hinnehmen|minus|verlust))*|verlieren will ich nicht))?(?= (?:[,.!?]|$))/;
const SO_THAT =
  / (?:(?:set|put|move|place|setz\w*|leg\w*|mach\w*|zieh\w*|schieb\w*|i want|ich will|bitte|please) )*(?:(?:a|the|my|den|einen?|nen|mein\w*|dem|M\d+) )*(?:stop|stopp|sl|stop loss)(?: (?:bei|beim|on|for|of|auf|fuer|my|the|mein\w*|dem|den|der|trade|position|long|short|M\d+))*(?: ,)? (?:so|where|wo|such|dahin|dort|da)(?: ,)?(?: (?:setzen|legen|that|dass|das|wo|so))*(?: ,)? (?:i|ich)(?: (?:insgesamt|only|nur|can|kann|cant|dont|do not|never|wont|nicht|total|im ganzen))*(?: (?:hoechstens|maximal|max|at most|no more than|not more than|nicht mehr als|mehr als|only|nur))* (?:(?:lose|risk losing)(?: (?:at most|no more than|not more than|more than|only|max|maximum|just))* ([DN]\d+)|([DN]\d+)(?: (?:dollar|bucks))? (?:verliere|verlier|verlieren kann|loswerde|minus mache|verlust mache))(?: (?:at most|max|maximum|tops|in total|total|altogether|insgesamt))?(?= (?:[,.!?]|$|and|und))/;
const ASKS =
  /^ (?:(?:ok|okay|hey|hi|so|also|und|and|aber|but|sag mal|,) )*(?:kann|koennte|could|can|will|would|wuerde|werde|how|wie|was|what|warum|why|is|ist|am|bin|do|does|did|muss|habe|hab|have) (?:i|ich|my|mein\w*|it|es|the|der|die|das|viel|much|there|man|we|wir) /;
const CAPPED =
    / (?:cap|limit|begrenz\w*|deckel\w*|max|maximum|maximal\w*|maximaler|hoechstens|mehr als|more than|at most|grenze|live with|insgesamt|total|all told|overall|allowed|darf|worst case) /,
  LOSS = / (?:loss|losses|verlust|verluste|gesamtverlust|lose|losing|verlieren|cost|costs|kosten|kostet|miese|minus|im minus|down) /,
  /** A trade of its own, something told, or a question. */
  ELSE =
    / (?:buy|kauf\w*|open|eroeffne\w*|enter|go long|go short|geh\w* (?:long|short)|another|target|ziel|tp|tell|alert|sag|bescheid|melde?|ping|lost|verloren|had|was|war|hatte|how|wie|what|was|why|warum|if|wenn|falls|sobald|when|once|close|sell|verkauf\w*|schliess\w*|profit|gewinn|margin|leverage|hebel|order|orders|risk|riskier\w*|risiko|yesterday|gestern|already|schon) /;

export function dollarsLost(
  s: Mine,
  text: string,
  figures: Figure[],
  coins: readonly Coin[],
  named: (id: Mine['pos'][number]['market']) => string,
): string {
  const whose = (part: string): Mine['pos'][number] | null => {
      const names = (of: string): number[] => [...new Set([...of.matchAll(/ M(\d+)(?= )/g)].map((m) => Number(m[1])))],
        said = names(` ${part} `).length ? names(` ${part} `) : names(text),
        those = said.length ? s.pos.filter((p) => said.every((n) => coins[n]?.ms.some((m) => m.id === p.market))) : s.pos;
      return those.length === 1 ? those[0]! : null;
    },
    stop = (p: Mine['pos'][number] | null, fig: string, said: string): string | null => {
      const f = figures[Number(fig.slice(1))]!,
        [down, up] = [patterned(` ${BAD}(?= )`).test(` ${said} `), patterned(` ${GOOD}(?= )`).test(` ${said} `)];
      if (!p || down === up || f.or.length || p.size <= ZERO || p.profit === undefined || f.v <= ZERO) return null;
      const more = ANOTHER.test(` ${said} `) && !patterned(` ${ALL}(?= )`).test(` ${said} `),
        name = named(p.market),
        // "Down 48,000" is a price.
        entry: Amount = (p.cost * ONE) / p.size,
        m = coins.flatMap((c) => c.ms).find((x) => x.id === p.market);
      if (!m || (fig.startsWith('N') && !/ (?:im|i|ive|ich|me|mich|mir) /.test(` ${said} `) && f.v * 3n > entry && f.v < entry * 3n))
        return null;
      if (up) {
        const made = more ? p.profit + f.v : f.v,
          at = toStep(m, entry + (BigInt(p.dir) * made * ONE) / p.size);
        // So much is made already.
        return made > p.profit && at > ZERO ? ` set the target of ${name} to N${figures.push({ is: 'N', v: at, or: [] }) - 1}` : null;
      }
      const lost = more ? f.v - p.profit : f.v;
      // So much is gone already, or more than went into it: "at $50,100" is a price.
      if (lost <= ZERO || lost <= -p.profit || lost >= p.cost) return null;
      const exact = entry - (BigInt(p.dir) * lost * ONE) / p.size,
        near = toStep(m, exact),
        // On the market's step, and never past what may be lost.
        at = (near - exact) * BigInt(p.dir) < ZERO ? near + BigInt(p.dir) * parse(m.priceStep(text0(exact))) : near;
      return at > ZERO ? ` set the stop of ${name} to N${figures.push({ is: 'N', v: at, or: [] }) - 1}` : null;
    };
  // "Tell me when my hype trade is down 50 dollars": at which price that is.
  if (TELLS.test(text)) {
    // "Let me know when eth is at my entry", "ping me when my btc target hits".
    const level = LEVEL.exec(text) ?? LEVEL_HIT.exec(text),
      of = level && whose(text);
    if (
      level &&
      of &&
      !/ [NDC]\d+ /.test(text) &&
      !/ (?:close|sell|near|nearly|gets close|naeher|almost|fast|before|bevor|schliess\w*|verkauf\w*) /.test(text)
    ) {
      const what = /^(?:stop|stopp|sl)/.test(level[1]!)
          ? of.stop?.price
          : /^(?:target|tp|take|ziel|kursziel)/.test(level[1]!)
            ? of.target?.price
            : (of.cost * ONE) / of.size,
        m = coins.flatMap((c) => c.ms).find((x) => x.id === of.market);
      if (what && m) return ` tell me when ${named(of.market)} hits N${figures.push({ is: 'N', v: toStep(m, what), or: [] }) - 1} `;
    }
    const c = patterned(` ${COND}(?= )`).exec(text),
      said = c ? ` ${c[1]!} ${c[3]!} ` : '';
    if (!c || !OWN.test(said) || / (?:close|sell|schliess\w*|verkauf\w*|stop|stopp) /.test(text)) return text;
    // "When any of my trades is down 50": each of them has a price of its own for that.
    const any = ANY.exec(text);
    if (any && !/ M\d+ /.test(text) && s.pos.length > 1) {
      const each = s.pos.map((x) => ((y) => (y ? / to (N\d+)$/.exec(y)?.[1] : undefined))(stop(x, c[2]!, said)));
      return each.every((x) => x) ? ` ${s.pos.map((x, i) => `tell me when ${named(x.market)} hits ${each[i]!}`).join(' and ')} ` : text;
    }
    const p = whose(c[0]),
      at = p && stop(p, c[2]!, said),
      n = at && / to (N\d+)$/.exec(at)?.[1],
      down = patterned(` ${BAD}(?= )`).test(said) !== patterned(` ${GOOD}(?= )`).test(said);
    if (!down) return text;
    return n ? ` tell me when ${named(p!.market)} hits ${n} ` : p ? ` tell me when ${named(p.market)} ` : text;
  }
  const opened = opening(text, figures);
  if (opened) return opened;
  // "Sell eth when i'm at break even", "raus aus eth sobald ich bei null bin": where they got in.
  const even = EVEN.exec(
    text.replace(/ (?:bei|auf) N(\d+)(?= )/g, (hit, n: string) => (figures[Number(n)]!.v === ZERO ? ' bei null' : hit)),
  );
  if (
    even &&
    ![...text.matchAll(/ [NDCSXR](\d+)(?= )/g)].some((x) => figures[Number(x[1])]!.v !== ZERO) &&
    !/ (?:stop|stopp|sl|target|tp|ziel|half|haelfte|rest) /.test(text) &&
    / (?:sell|close|exit|out|dump|raus|zu|verkauf\w*|schliess\w*|dicht|weg|bail) /.test(text)
  ) {
    const p = whose(text),
      m = p && coins.flatMap((c) => c.ms).find((x) => x.id === p.market);
    if (p?.profit !== undefined && m && p.size > ZERO)
      return ` set the ${p.profit < ZERO ? 'target' : 'stop'} of ${named(p.market)} to N${figures.push({ is: 'N', v: toStep(m, (p.cost * ONE) / p.size), or: [] }) - 1} `;
  }
  // "300 into hype and get me out if I'm down 30 bucks" is about the new trade, never about the one that is there.
  if (OPENS.test(text) && [...text.matchAll(/ [DN]\d+(?= )/g)].length > 1) return text;
  const a = AFTER.exec(text);
  if (a) return text.replace(AFTER, (hit) => stop(whose(hit), a[2]!, `${a[1]!} ${a[3]!}`) ?? hit);
  const b = BEFORE.exec(text);
  if (b) return text.replace(BEFORE, (hit) => stop(whose(hit), b[4]!, `${b[3]!} ${b[5]!}`) ?? hit);
  // "Can I lose more than 600 on my short" asks something.
  if (ASKS.test(text)) return text;
  // "Cap my loss on hype at thirty bucks", "don't let hype cost me more than 45 all told": nothing else is said in it.
  const only = [...text.matchAll(/ ([A-Z])(\d+)(?= )/g)].filter((m) => m[1] !== 'M');
  if (only.length === 1 && /[DN]/.test(only[0]![1]!) && CAPPED.test(text) && LOSS.test(text) && !ELSE.test(text)) {
    const at = stop(whose(text), `${only[0]![1]!}${only[0]![2]!}`, `loss${HERE.test(text) ? ' from here' : ''}`);
    if (at) return `${at} `;
  }
  // "Stop bei eth so, dass ich höchstens 40 Dollar verliere", "put the stop on hype where I lose 40 at most".
  const so = SO_THAT.exec(text);
  if (so) {
    const at = stop(whose(so[0]), (so[1] ?? so[2])!, `loss ${so[0]}${HERE.test(text) ? ' from here' : ''}`);
    if (at) return text.replace(so[0], at);
  }
  const c = MOST.exec(text);
  return c ? text.replace(MOST, (hit) => stop(whose(hit), (c[1] ?? c[2])!, `loss${HERE.test(text) ? ' from here' : ''}`) ?? hit) : text;
}

/** Somebody who wants to be told, and about what they have. */
const TELLS =
    / (?:tell me|let me know|lemme know|alert|alarm|ping|notify|notification|warn|warne|remind me|text me|shout|heads up|bescheid|sag mir|sag|melde?|benachrichtig\w*|erinner\w*|gib laut|message me) /,
  EVEN =
    / (?:if|when|once|as soon as|wenn|sobald|falls|the moment)(?: (?:i|im|i am|its|it is|it|he|ich|er|es|der|wir|we|get|gets|got|am|is|are|back|at|to|bei|auf|wieder|plus|minus|again|ich bin|my|mein\w*|M\d+))* (?:break even|breakeven|breaks even|broken even|even|null|zero|zeros|my entry|entry|einstand|einstandspreis|einstieg|whole again)(?: (?:bin|ist|bist|again|wieder|steh|stehe|raus|rauskomm\w*))*(?= )/,
  LEVEL =
    / (?:if|when|once|as soon as|wenn|sobald|falls) (?:[a-zM\d]+ ){1,5}?(?:at|to|hits|reaches|touches|below|under|above|over|bei|auf|unter|ueber|zu)(?: (?:my|the|mein\w*|den|dem|der))* (entry(?: price)?|break ?even|breakeven|einstand|einstieg|einstiegspreis|stop|stopp|sl|target|tp|ziel|kursziel)(?= (?:[,.!?]|$|erreicht|ist|faellt|steigt|on|bei|again|wieder|kommt))/,
  LEVEL_HIT =
    / (?:if|when|once|as soon as|wenn|sobald|falls)(?: (?:my|the|mein\w*|der|den|das|M\d+))* (stop|stopp|sl|target|tp|take profit|ziel|kursziel)(?: (?:on|for|of|bei|von|auf|my|M\d+))* (?:hits|hit|is hit|gets hit|triggers|fills|is reached|goes off|erreicht|erreicht ist|getroffen|getroffen wird|ausgeloest|ausgeloest wird|greift|gerissen wird|ausloest)(?= )/,
  ANY =
    / (?:any|anything|any one|one|either|each|every|einer|eine|eins|irgendein\w*|jede\w*|all|alle)(?: (?:one|thing|trade|position))?(?: (?:of|von|aus))?(?: (?:my|mein\w*|mine|them|the|den))? (?:mine|trades?|positions?|positionen|coins|is|ist|goes|drops|falls) /,
  OWN = / (?:i|im|ive|ich|my|mein\w*|trade|position|posi|long|short) /;

/** A sentence that begins a trade of its own, with how much. */
const OPENS =
  /^ (?:(?:and|und|ok|okay|so|hey|please|bitte|just|can you|could you|i want|id like|ich will|lets|let us) )*(?:(?:put|stick|throw|drop|give me|get me|gimme|grab|buy|long|short|bet|scoop up|pick up|pack|steck|setz|leg|kauf|kaufe|gib mir|hol mir|nimm|go long|go short|open|eroeffne)(?: me| mir| with| on| for| fuer| mit| of| von| M\d+| a| an| another| more| nochmal| noch| about| etwa| rund){0,4} )?[DN]\d+(?: (?:dollars?|bucks|usd|worth|on|into|in|of|von|auf|long|short|the|den|die|a|an|coins?|stueck))* M\d+ /;

/** What may stand in the part that says when a new trade ends. */
const TAIL = new Set(
  'if when once or and too also as well then at with on it its the this that trade deal position thing im i am me my a up down lose losing loss losses make made making gain gains profit profits plus minus red green in out close get take cash sell bail stop done wenn sobald falls oder und auch dann bei mit auf dem den der das ich bin ein im verlust verluste gewinn gewinne verliere verlier verlieren verdiene verdient verdien mach mache machen raus zu dicht schluss beende beenden beendest schliess schliesse schliessen verkauf verkaufe verkaufen bitte please wieder again will moechte moecht want wanna so es sie geschaeft jeweils hoechstens maximal maximale maximalem maximum max most more than no not nicht mehr als da aber but cut kill dump shut bail only just nur either way hit me hol mich steig aus soll sein automatisch automatically worth of , .'.split(
    ' ',
  ),
);
/** "$500 short on tesla. If I'm down 25 I'm out, if I'm up 75 I'm out too": both ends of a new trade, in shares of what goes into it. */
function opening(text: string, figures: Figure[]): string | null {
  const words = text.trim().split(' '),
    sums = words.flatMap((w, i) => (/^[DN]\d+$/.test(w) ? [{ i, f: figures[Number(w.slice(1))]! }] : [])),
    by = (i: number): 'stop' | 'target' | null => {
      // The word right beside it: "down 25", "bei 20 Dollar Gewinn", "make a hundred".
      const [near, after] = [words.slice(Math.max(0, i - 2), i).join(' '), words[i + 1] ?? ''];
      // "Pick me up 100 dollars worth".
      if (
        /(?:^| )(?:pick|picks|end|ends|wake|hit|beam|sign|set|load|pump|scoop|scoops|snap|gobble|mop|top|bump|stock)(?: (?:me|us|it|them|some))? up$/.test(
          words.slice(Math.max(0, i - 3), i).join(' '),
        )
      )
        return null;
      return /^(?:verlust|minus|loss|miese|down|verlier\w*)$/.test(after)
        ? 'stop'
        : /^(?:gewinn|plus|profit|up|verdien\w*)$/.test(after)
          ? 'target'
          : /(?:^| )(?:down|lose|losing|minus|verlier\w*|loss of|verlust von)$/.test(near)
            ? 'stop'
            : /(?:^| )(?:up|make|made|making|gain|plus|verdien\w*|profit of|gewinn von)$/.test(near)
              ? 'target'
              : null;
    },
    ends = sums.flatMap((x) => ((is) => (is ? [{ ...x, is }] : []))(by(x.i))),
    sizes = sums.filter((x) => !ends.some((e) => e.i === x.i));
  // Percent said beside it: then "plus 15" is percent too.
  if (
    / C\d+(?= )/.test(text) ||
    sizes.length !== 1 ||
    !ends.length ||
    ends.length > 2 ||
    new Set(ends.map((e) => e.is)).size !== ends.length
  )
    return null;
  const size = sizes[0]!,
    opens =
      / (?:long|short|buy|kauf\w*|put|bet|steigen\w*|fallen\w*|geh|go|up|down|into|in|auf|anstieg|steig\w*|investier\w*|verdienen|mitverdienen|rise|rising|falling|fall) /.test(
        ` ${words.slice(0, ends[0]!.i).join(' ')} `,
      );
  // "Stop at 3680, and I lose 60 at most": how large it gets follows from both.
  if (
    /^(?:at|bei|stop|stopp|sl|auf|unter|ueber|below|above|under|over|to|zu|target|ziel|tp)$/.test(words[size.i - 1] ?? '') &&
    !/ (?:long|short|setz\w*|bet|steigen\w*|fallen\w*) auf$/.test(` ${words.slice(0, size.i).join(' ')}`)
  )
    return null;
  if (!opens || size.i > ends[0]!.i || size.f.v <= ZERO || size.f.or.length || (text.match(/ M\d+(?= )/g) ?? []).length !== 1) return null;
  if (/ (?:my|mein\w*|coins?|shares?|stueck) /.test(` ${words.slice(0, ends[0]!.i).join(' ')} `)) return null;
  // "100 sol" are coins, "für 300 link" are dollars.
  if (/^M\d+$/.test(words[size.i + 1] ?? '') && !words[size.i]!.startsWith('D') && !/^(?:for|fuer|with|mit)$/.test(words[size.i - 1] ?? ''))
    return null;
  // Where that part begins: everything from there on is about how it ends.
  let from = ends[0]!.i;
  while (from > 0 && TAIL.has(words[from - 1]!)) from--;
  // "Gold going down and get me out if …": which way it goes stays.
  while (from < ends[0]!.i && /^(?:up|down|hoch|runter|it|on|auf|mit|with)$/.test(words[from]!)) from++;
  if (words.slice(from).some((w, k) => !TAIL.has(w) && !ends.some((e) => e.i === from + k) && !/^[.!?]$/.test(w))) return null;
  const share = (e: (typeof ends)[number]): string =>
    `${e.is} C${figures.push({ is: 'C', v: (e.f.v * 100n * ONE) / size.f.v, or: [] }) - 1}`;
  return ` ${words.slice(0, from).join(' ')} , ${ends.map(share).join(' ')} `;
}
