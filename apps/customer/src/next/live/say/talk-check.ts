/**
 * A second look at what is about to be offered, by the words of the sentence alone and without the rules that read it: somebody who says "short" is never
 * offered a long, and "forget it" at the end leaves nothing to confirm. Each check names a word that no line answers to.
 */
import type { Want } from '../../plug/heard';
import { parse, text, ZERO, type Amount, type Mine } from './seen';
import { swapped } from './talk-asides';

const has = (text: string, words: string): boolean => new RegExp(` (?:${words})(?= )`).test(text);
/** What puts right what was said before it. */
const FIX =
  'no|nope|sorry|nee|ne|nein|noe|quatsch|mean|meine|mein|meant|actually|wait|warte|make that|make it|lieber|instead|statt|anstatt|natuerlich|moment|halt|hold on|scratch|rather|sondern|not|nicht|flip\\w*|switch|dreh\\w*|wechsel\\w*|umdrehen|opposite|andersrum|gegenteil|aus|out of|raus|into|in einen|verwandel\\w*|turn';
/** Said as what they don't want. */
const WITHOUT =
  '(?:no|not|dont|without|kein\\w*|ohne|nicht|never|skip|instead of|statt|anstatt|from|von|vom|leave|lass|keep|behalt\\w*)(?: (?:the|a|my|any|den|dem|einen?|mein\\w*|profit|take|der|die|das|with|mit|on|auf|bei|beim|M\\d+)){0,3}';

/** A sum of dollars that is next to the price of the order waiting there: it is where that one goes, and no size. */
const nearly = (sum: string | undefined, at: string): boolean => {
  if (!sum) return false;
  const [a, b] = [parse(sum), parse(at)];
  return a >= 1000n * parse('1') && (a > b ? a - b : b - a) * 7n < b;
};
/** A new trade each way in one market. */
const both = (lines: readonly string[]): boolean => {
  const went = new Map<string, Set<string>>();
  for (const l of lines) {
    const m = /^(long|short|buy) (?:exactly \S+ )?(\S+)/.exec(l);
    if (m) went.set(m[2]!, (went.get(m[2]!) ?? new Set()).add(m[1] === 'short' ? 'short' : 'long'));
  }
  return [...went.values()].some((x) => x.size > 1);
};

/** The words of the sentence that no line answers to. */
export function amiss(
  s: Mine,
  said: string,
  wants: readonly Want[],
  named: (market: string) => readonly number[] = () => [],
  mark: (market: string) => Amount | null = () => null,
): string[] {
  const lines = wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line.toLowerCase()]));
  if (!lines.length || wants.some((w) => w.is === 'ask')) return [];
  const t = ` ${said
      .replace(/[,.!?;]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()} `,
    wanted = t
      .replace(
        new RegExp(` ${WITHOUT}(?= (?:short|long|stop|stopp|stoploss|target|tp|ziel|kursziel|leverage|hebel|limit|buy|kauf)\\w* )`, 'g'),
        ' _no',
      )
      .replace(/ _no \S+/g, ' '),
    all = ` ${lines.join(' ')} `,
    out: string[] = [],
    /** The side of the trade that is there, of a line that changes or leaves it. */
    theirs = (dir: 1 | -1): boolean =>
      s.pos.some(
        (p) =>
          p.dir === dir &&
          (lines.some((l) => l.includes(p.market.toLowerCase()) && !/^(?:long|short|buy) /.test(l)) ||
            /(?:close|stop on|target on) (?:\S+ (?:of )?)?(?:everything|all)/.test(all)),
      ),
    others = lines.some((l) => !/^(?:if .*, )?(?:long|short|buy) /.test(l)),
    turned = / flip /.test(all),
    fixed = has(t, FIX);
  // Nothing would change: the stop or the target that is there already.
  if (
    has(t, 'weg|raus|nicht|off|remove|away|delete|kill|scrap|loesch\\w*|entfern\\w*|dont|longer|drop|lose|ohne|without|cancel|anymore|mehr')
  )
    for (const p of s.pos)
      for (const [what, level] of [
        ['stop', p.stop],
        ['target', p.target],
      ] as const)
        if (level && lines.some((l) => l === `${p.market.toLowerCase()} ${what} ${text(level.price)}`)) out.push('same');
  // "Don't short it yet": whatever is meant, it is no long.
  if (
    / short\w* /.test(t) &&
    / long | buy /.test(all) &&
    !/ short /.test(all) &&
    !/ (?:long|buy|kauf\w*|cover|longs) /.test(t) &&
    !theirs(-1)
  )
    out.push('short');
  // "Turn it round, I want to be short", and they are short.
  for (const l of lines) {
    const id = /^flip (\S+)/.exec(l)?.[1],
      p = id ? s.pos.find((x) => x.market.toLowerCase() === id) : undefined,
      to = / (?:to|be|sein|into|in|now|jetzt) (?:[a-z]+ ){0,2}(long|short) /.exec(
        t.replace(/ (?:my|the|mein\w*|den|dem) (?:M\d+ )?(?:long|short)(?= )/g, ' '),
      )?.[1];
    if (p && to && (to === 'long') === (p.dir === 1)) out.push(to);
  }
  // Which way it goes. Where they put it right, the last one counts.
  const ways = [
    ...wanted
      .replace(/ (?:how|so|as|too|very|all day|no|not) long(?= )/g, ' ')
      .replace(/ long (?:time|day|term|ago|story|enough|week|night|shift|run|weekend|way)(?= )/g, ' ')
      .replace(/ short (?:on|of) (?:cash|money|time|funds)(?= )/g, ' ')
      .matchAll(/ (long|short)(?:s|e|en|ing|ed|position|positionen)?(?= )/g),
  ].map((m) => m[1] as 'long' | 'short');
  const answered = (w: 'long' | 'short'): boolean =>
    turned || new RegExp(` ${w} | all ${w}s`).test(all) || (w === 'long' && / buy /.test(all)) || theirs(w === 'long' ? 1 : -1);
  // "Short, uh, no, long": the last word they said, and no "no long".
  const last = t
    .trim()
    .split(' ')
    .findLast((w) => /^(?:long|short)$/.test(w)) as 'long' | 'short' | undefined;
  if (
    fixed &&
    last &&
    answered(last) &&
    / (?:no|nein|nee|ne|sorry|mean|meine|meinte|quatsch|actually|make) (?:[a-z]+ ){0,3}(?:long|short) /.test(t)
  ) {
    // It counts.
  } else if (new Set(ways).size > 1 && fixed) {
    if (!answered(ways.at(-1)!) && !answered(ways[0]!)) out.push(ways.at(-1)!);
  } else for (const w of new Set(ways)) if (!answered(w) && !has(t, 'hedge\\w*|absicher\\w*')) out.push(w);
  if (both(lines) && !has(t, 'both|beide\\w*|hedge\\w*|each way')) out.push('both');
  // More of what they are getting out of, in the same breath.
  for (const l of lines) {
    const id = /^close (?:\S+ )*?(\S+-(?:perp|usdc))/.exec(l)?.[1],
      p = id ? s.pos.find((x) => x.market.toLowerCase() === id) : undefined;
    if (p && lines.some((x) => new RegExp(`^${p.dir === 1 ? 'long' : 'short'} (?:exactly \\S+ )?${id}(?= |$)`).test(x))) out.push('close');
  }
  // "Bump my sol to 10x": the trade they have, and no new one.
  for (const l of lines) {
    const id = /^(?:long|short) (\S+) \d+(?:\.\d+)?x$/.exec(l)?.[1];
    if (!id || !s.pos.some((x) => x.market.toLowerCase() === id)) continue;
    const m = `M(?:${named(id).join('|') || '\\d+'})`,
      goes = '(?:long|short|shorte|longe|buy|kauf\\w*|kaufen)';
    if (!new RegExp(` ${goes} (?:(?!M\\d)\\S+ ){0,4}${m} | ${m} (?:(?!M\\d)\\S+ ){0,2}${goes} `).test(t)) out.push('leverage');
  }
  // "Sell my link, and bnb for 50": the word is about what they have, and nothing they don't have is sold.
  if (
    lines.some((l) => l.startsWith('close ')) &&
    lines.some((l) => l.startsWith('short ')) &&
    !has(
      t,
      'short\\w*|against|dagegen|down|fall\\w*|drops?|dropping|bear\\w*|runter|faellt|sinkt|crash\\w*|puts?|wette|lower|dump\\w*|tiefer|abwaerts',
    ) &&
    [...t.matchAll(/ (?:sell|selling|verkauf\w*|raus|close|schliess\w*|zu|dicht)(?= )/g)].length < 2
  )
    out.push('sell');
  // "And fifty in pepe": what goes into it is never against it.
  for (const l of lines) {
    const id = /^short (?:exactly \S+ )?(\S+)/.exec(l)?.[1],
      m = id ? named(id) : [];
    if (
      m.length &&
      new RegExp(` (?:in|into)(?: (?:the|den|die|das|some))? M(?:${m.join('|')}) `).test(t) &&
      !has(t, 'short\\w*|against|dagegen|down|bear\\w*|fall\\w*|puts?|wette')
    )
      out.push('short');
  }
  // "That 45k bid, make it 46": the order that waits there, and no new one beside it.
  for (const o of s.orders) {
    if (!o.price) continue;
    const at = text(parse(o.price)),
      base = o.market.replace(/-.*$/, '').toLowerCase();
    if (
      lines.some(
        (l) =>
          /^(?:long|short|buy) /.test(l) &&
          l.includes(base) &&
          (nearly(/ \$(\d+(?:\.\d+)?)(?= |$)/.exec(l)?.[1], at) ||
            (l.endsWith(` at ${at}`) &&
              has(t, 'make|change|move|bring|instead|aender\\w*|setz\\w*|zieh\\w*|raise|lower|stattdessen|mach|stell|aus den|um'))),
      )
    )
      out.push('order');
  }
  if (lines.some((l) => /^buy \S+-usdc .*\d+x(?= |$)/.test(l) || /^buy (?:exactly \S+ )?\S+-usdc(?: \S+)* [\d.]+x$/.test(l)))
    out.push('leverage');
  // "Put a hundred more behind it": it goes in, never out.
  if (/ remove \S+ margin /.test(all) && has(t, 'add|nachschiess\\w*|nachleg\\w*|nach|dazu|aufstock\\w*|more|top up')) out.push('margin');
  // The price of another market: "long ethereum with the stop at 1520, no wait, long gold".
  if (new Set(t.match(/ M\d+(?= )/g) ?? []).size > 1)
    for (const l of lines) {
      const m = /^(?:if .*?, )?(?:long|short|buy) (?:exactly \S+ )?(\S+)/.exec(l),
        now = m && mark(m[1]!);
      if (!now) continue;
      for (const x of l.matchAll(/ (?:stop|target|at) (\d+(?:\.\d+)?)(?= |$)/g)) {
        const p = parse(x[1]!);
        if (p * 5n < now * 2n || p > now * 3n) out.push('price');
      }
    }
  // Taken back at the end.
  if (
    / (?:forget (?:it|that|about it|this|all that)|never ?mind|nvm|vergiss(?: es| das)?|vergessen wirs|lass (?:es|mal|gut sein|stecken|bleiben)|mach (?:gar )?nichts|mach nix|do nothing|scrap that|scratch that|dont bother|doch nicht|lieber nicht|rather not)(?: (?:again|wieder|jetzt|now|please|bitte|mal|lieber|for now|mate|ok|okay|sorry|erstmal|then|actually|though|gar|alles|das|es|it|gut|sein))* $/.test(
      t,
    )
  )
    out.push('forget');
  // What it ends with, and when.
  const guards = / (?:stop|target|at|if|entry|to|when) /.test(all);
  if (has(wanted, 'stop|stopp|stoploss|sl') && !/ stop/.test(all) && !/ if /.test(all) && !guards) out.push('stop');
  if (has(wanted, 'target|tp|takeprofit|ziel|kursziel') && !/ (?:target|close|sell) /.test(all) && !guards) out.push('target');
  if (has(t, 'half|haelfte|halbieren|halbe') && !/ (?:50|25|75|12\.5)%| 0\.5|\$|exactly/.test(all)) out.push('half');
  if (
    has(wanted, 'leverage|hebel|gehebelt|hebeln') &&
    !/ \d+(?:\.\d+)?x/.test(all) &&
    !/ (?:ohne|no|kein\w*|without)(?: \w+)? (?:leverage|hebel) /.test(t)
  )
    out.push('leverage');
  if (has(t, 'cancel|cancelled|canceln|storniere?n?|storno|loesch\\w*') && !/ (?:cancel|no stop|no target|move)/.test(all) && !fixed)
    out.push('cancel');
  if (
    has(
      t,
      'tell me|let me know|alert|alarm|ping me|notify|remind|bescheid|benachrichtig\\w*|erinner\\w*|warn(?:e|en)?|melde dich|meld dich|shout|heads up',
    ) &&
    !/ tell me /.test(all)
  )
    out.push('tell');
  if (has(t, 'if (?!you|possible|i can|i said|that|it)\\S+|sobald|falls') && !guards) out.push('if');
  // Out of something, and only new trades; and the other way round.
  if (
    has(
      t,
      'close|closing|schliess\\w*|dichtmachen|zumachen|glattstellen|verkauf\\w*|sell|dump|raus|get out|take off|cash out|get rid|loswerden',
    ) &&
    !others &&
    !guards &&
    !fixed &&
    !/ short /.test(all)
  )
    out.push('close');
  if (
    has(t, 'buy|kauf|kaufe|kaufen|buying|purchase') &&
    !/ (?:buy|long|cancel|move|tell|if|short) /.test(all) &&
    !has(t, 'back|zurueck\\w*|cover|shorted|kaufpreis|eindecken') &&
    !fixed
  )
    out.push('buy');
  return out;
}

const has2 = (held: readonly (readonly number[])[], at: readonly number[]): boolean => held.some((x) => x.some((n) => at.includes(n)));
const HELD_ON =
    / (?:keep|keeping|behalt\w*|leave|lass|lasse|halte?|hold|holding) (?:(?:the|my|all|whole|rest|of|den|die|das|dem|mein\w*|ganz\w*|alle\w*) )*(M\d+)(?= )/g,
  /** "Raus damit, aber nicht den bei bitcoin." */
  NOT_THAT =
    / (?:not|nicht|except|ausser)(?: (?:the one|the|den|die|das|der|dem|mein\w*|my|on|for|bei|beim|von|vom|auf|in|mit))+ (M\d+)(?=(?: (?:one|trade|position|long|short|stop|stopp|order))* (?:$|and |und |aber |but ))/g,
  HELD_ON_TOO = / (M\d+) (?:(?:will|moechte|wuerde|werd\w*|ich|bitte|mal|erstmal|lieber|noch|weiter) )*(?:behalt\w*|laufen lassen)(?= )/g,
  SELLS = '(?:verkauf\\w*|sell\\w*|sold|clos\\w+|schliess\\w*|dump\\w*|geb|gebe|cash out|get out)',
  BUYS = '(?:kauf\\w*|buy\\w*|bought|touch\\w*|fass|fasse|hol|hole|steck\\w*|invest\\w*|long\\w*|short\\w*|add|adding|put|putting)',
  /** Said as what they won't do: "den verkauf ich nicht", "no way I'm buying that". */
  refused = (does: string): RegExp =>
    new RegExp(
      ` (?:(?!\\w+en )${does} ich (?:(?!M?\\d)\\S+ ){0,4}?(?:nicht|nie|niemals|garantiert nicht)|ich ${does} (?:\\S+ ){0,4}?(?:nicht|nie|niemals)|(?:ich ${does}|${does} ich) (?:doch |bestimmt |sicher )?kein\\w*(?! (?:stop\\w*|hebel|ziel|target|leverage))|(?:im|i am|id|i would|i will|ill) (?:definitely |really |just |still )?(?:not|never) (?:ever |gonna |going to |even )?${does}|(?:i wont|wont|i never|never gonna|not gonna|not going to|aint|refuse to|i refuse to) (?:ever |be )?${does}|(?:no way|niemals|nie im leben|auf keinen fall|im leben nicht|never ever|never) (?:dass |that |am |will |would |wuerd\\w* |werd\\w* )?(?:i|im|ich|ill|id)(?: \\S+){0,4}? ${does})(?= )`,
    ),
  NOT_SOLD = refused(SELLS),
  NOT_BOUGHT = refused(BUYS),
  /** Not even at that price, torn between two things, glad of what is past: whatever else is said, nothing is asked for. */
  TALK =
    / (?:nicht (?:ein)?mal (?:fuer|mit|bei|geschenkt)|auch nicht (?:fuer|mit|bei|geschenkt)|not even (?:for|with|at)|hin und her gerissen|hin und hergerissen|hin und hergerissen|bin gerissen|im torn|so torn|torn between|cant decide|cannot decide|kann mich nicht entscheiden|(?:gut|zum glueck|bin froh|schade)(?: nur)? dass ich|(?:im |so )?glad i (?!can|could|ask)|good thing i (?!can|could)|wuenschte ich haett\w*|i wish i had|(?:havent|didnt|never|dont remember) (?:asked|ask|asking|told|tell|said) (?:you|to)|(?:hab|habe) (?:\w+ ){0,2}(?:nicht|nie) (?:gesagt|verlangt)|if i (?:ever )?(?:win|won|hit) the (?:lottery|jackpot)|(?:wenn|falls) ich (?:mal )?(?:im lotto|den jackpot)) /,
  /** "Turn it round? No way, I stay long." */
  FLATLY =
    / (?:auf keinen fall|hell no|nie im leben|im leben nicht|no chance|kommt nicht in frage|absolutely not|no way)(?: (?![A-Z]\d)\S+){0,6} $/,
  /** "Can you even take margin out of a short?" */
  EVEN = / (?:(?:can|could) (?:you|i|one|we) even|is it (?:even )?possible|(?:geht|kann) (?:das|man|ich) (?:da |sowas )?ueberhaupt)(?= )/,
  /** "If my bonus comes I'll buy gold": it hangs on something in their life, and the app never learns of that. */
  WHEN = / (?:wenn|falls|sobald|if|once|when|as soon as|the moment|the day|whenever) ((?:(?!(?:,|\.|!|\?|then|dann) )\S+ ){2,14})/g,
  /** Said to be nice, or about the price or the trade. */
  NO_LIFE =
    /^(?:possible|moeglich|you|youd|du|geht|gehts|passt|its|thats|ok|okay|need|noetig|remember|recall|mistaken|irre|recht|right|correct|erinner\w*|weiss|know|allowed|says?|sagt|there|noch|already|even|only|anything|nothing|everything|either|both|all|alles|beide\w*|losing|winning|down|up|red|green|profit|minus|plus|gewinn|verlust|not|nicht|ueberhaupt|lieber|moechtest|koennen|can|could|may|darf|kannst|erlaubt|wrong|falsch|danebenlieg\w*|lucky|sie|wir|we|were|was|went|had|said|lost|out|schon|so|price|preis|kurs|kurse|market|markt|chart|it|er|es|falls?|drops?|rises?|steigt|faellt|sinkt|hits?|reaches|breaks?|crash\w*|dump\w*|pump\w*|dips?|climbs?|touch\w*|erreich\w*|runter|hoch|bei|unter|ueber|below|above|zurueck|back|opens?|filled|trade|stop|order|position|einsteig\w*|triggers?|closes|[A-Z]\d+)$/,
  PLANS =
    / (?:ill|i will|im gonna|im going to|id|i would|(?:kauf|verkauf|mach|geh|hol|nehm|schliess|stell|setz|leg|steck|pack|dreh|zieh|werf|schmeiss|investier|shorte?|longe?|close|sell|buy|steig|loesch|stornier|reduzier|halbier|erhoeh|tu|werd|wuerd|goenn)\w* ich|ich (?:kauf|verkauf|mach|geh|hol|nehm|schliess|stell|setz|leg|steck|pack|dreh|zieh|shorte?|steig|loesch|werd|wuerd)\w*)(?= )/,
  /** "Buy eth when it drops": at which price isn't said, and now is what they don't want. */
  BARE_WHEN =
    / (?:when|if|once|as soon as|wenn|sobald|falls)(?: (?:it|he|she|er|sie|es|der|die|das|the|price|preis|kurs|M\d+|they|that|only|just|mal|wieder|next|naechstes|dann|again|finally|eventually))+ (?:drops?|dropped|falls?|dips?|dumps?|crash\w*|sinks?|sinkt|faellt|runtergeht|absackt|einbricht|goes (?:down|up)|comes (?:down|back)|pulls back|cools? (?:off|down)|gets cheap\w*|billiger (?:wird|ist)|guenstiger (?:wird|ist)|steigt|hochgeht|rises?|climbs?|pumps?|breaks out|turns|bounces?|dreht)(?: (?:a|bit|again|wieder|down|back|some|little|more|lower|further|etwas|bisschen|ein|mal|off))*(?= (?:,|[.!]|$|and|und|then|dann|for|fuer|with|mit|buy|sell|kauf\w*|get|please|bitte|i|ich|D\d+))/,
  /** "So I make money when it falls": which way the trade goes, and nothing to wait for. */
  EARNS =
    / (?:win\w*|gewinn\w*|money|geld|earn\w*|verdien\w*|mitverdien\w*|profit\w*|pays?|krieg\w*|benefit\w*|something|was|better off|happy|good|gut|right|bet|bets|wette|setz\w*)(?: \S+){0,3} $/,
  /** After that they come to what they want after all. */
  AFTER_ALL =
    / (?:so|also|aber|but|now|jetzt|nur|just|only|sondern|lieber|instead|stattdessen|trotzdem|anyway|screw it|egal|ok|okay|mach|machs|mache|please|bitte|nimm|pack|dann|then|drum|deshalb|deswegen|therefore|get|give|gib|let|lets|set|setz|tell|sag|cancel|storniere?|scheiss drauf|ach komm|fuck it|i want|ich will|i need) /,
  FIRST =
    '^ (?:(?:hey|hi|hallo|so|und|and|sag mal|um|uh|aeh|also|ok|okay|wait|moment|na|ja|well|omg|lol|haha|btw|naja|man|ugh|ey|bro|digga|honestly|ehrlich|by the way|quick question|kurze frage|frage) )*',
  /** Words of somebody who wants something done. */
  WISHED =
    'so|also|aber|but|now|jetzt|nur|just|only|sondern|lieber|instead|stattdessen|anyway|egal|ok|okay|mach|machs|please|bitte|nimm|pack|dann|then|get|give|gib|let|lets|set|setz|setze|tell|sag|cancel|storniere?|i want|ich will|i need|ich moechte|id like|moechte?|put|buy|kauf|kaufe|verkaufe?|sell|close|schliesse?|hau|stelle?|stick|throw|lege?|another|noch|me|mir|make|move|take|ziehe?|raus|out|hol|hole|deshalb|deswegen|drum|want|wants|need|brauch\\w*|will|can you|could you|kannst|koennt\\w*|darf ich sie|bring|add|bump|raise|lower|flip|dreh\\w*|turn|go|geh|gehe|bescheid|alert|ping|soll|sollen|aendere?|change|switch|kill|dump|nehme?|do|sobald|wette?|bet|longen|shorten|likewise|flag|notify',
  /** "My cousin runs it at five times": somebody else's trade, and nothing said of one's own. */
  OTHERS = new RegExp(
    `${FIRST}(?:my|mein|meine|our|unser|unsere|the|der|die|some|irgendein|a|ein|eine|n|ne) (?:\\S+ ){0,2}?(?:kolleg\\w*|bruder|schwester|mann|frau|sohn|tochter|vater|papa|mama|mutter|onkel|tante|oma|opa|cousin\\w*|nachbar\\w*|chef\\w*|kumpel|freund\\w*|mitbewohner\\w*|brother|sister|wife|husband|son|daughter|dad|mum|mom|uncle|aunt|neighbou?rs?|boss|mates?|friends?|buddy|roommate|roomie|guy|typ|colleague|coworker|dude|kid|partner|ex|nephew|niece|neffe|nichte|schwager|trainer|coach|barber|friseur\\w*|grandma|grandpa|gran)(?= )(?!.* (?:${WISHED}|ich|i|im|id|ill) )`,
  ),
  /** "I bought ten of them last year." */
  PAST = new RegExp(
    `${FIRST}(?:i|ich|we) (?:bought|sold|closed|opened|lost|made|paid|had|was|were|used to|hatte|war|habe?|kaufte|verkaufte|verlor|always|usually|never|nie|dachte|thought|remember|wish|wonder|saw|heard|swore|promised|got|set|put|ordered)(?= )(?!.* (?:${WISHED}|und|and|zu|weg|again|wieder|nochmal|short|long|gern|gerne|bock|wuerd\\w*) )`,
  ),
  /** "What's the least I can put in?" */
  ASKS = new RegExp(
    `${FIRST}(?:is|ist|isnt|are|does|do i|did|didnt|has|hab ich|habe ich|gibts|gibt es|why|warum|wieso|who|wer|how much|how many|how far|how long|how do|how does|hows|wie viel|wieviel|wie hoch|wie weit|wie lange|wie geht|wie steht|whats|what (?:is|was|would|are|does|do|if)|was (?:ist|waere|war|wuerd\\w*|kostet|passiert|krieg|bringt|macht|mach ich|bekomm|bleibt|heisst|bedeutet|haelt)|(?:could|can|would|will|might) (?:i|it|my|that|this|the)(?: \\S+){0,5} (?:lose|cost me) (?:more|as much|that much|it all|everything)|(?:kann|koennte|koennt|wuerde|verlier\\w*) (?:ich|er|es|das|der|die|mein\\w*)(?: \\S+){0,6} (?:mehr als|so viel|alles)(?: \\S+){0,2} (?:verlieren|kosten)|could i lose|can i lose|kann ich verlieren|wasnt|stimmt|lohnt|muss ich|brauch\\w* ich|should i|soll ich|darf ich(?! sie)|which|welche\\w*)(?= )(?! (?:there )?(?:a way|a chance|any chance|any way))(?!.* (?:so|also|aber|but|now|jetzt|nur|just|only|sondern|lieber|instead|stattdessen|anyway|egal|ok|okay|mach|machs|please|bitte|nimm|pack|dann|then|get|give|gib|let|lets|set|setz|tell|sag|cancel|storniere?|i want|ich will|i need|ich moechte|id like|can you|could you|kannst du|koenntest du|darf ich sie|notify|flag) )`,
  ),
  /** An order that waits and is to stay. */
  WAITS_ON =
    / (?:(?:leave|keep|dont touch|dont cancel|do not cancel|not|nicht) (?:(?:the|my|that|die|den|der|mein\w*|btc|limit|buy|M\d+) )*(?:order|bid|limit|auftrag|kauforder)|(?:order|orders|bid|buy|kauf|kauforder|limit|auftrag)(?: (?!trades?|positions?|positionen|stops?|stopps?|target)\S+){0,5}? (?:nicht (?:anfassen|anruehren|loeschen|stornieren)|stehen ?lassen|stehenlassen|in ruhe(?: lassen)?|bleibt|kann bleiben|behalten|drin lassen|can stay|stays|untouched|alone))(?= )/,
  /** "I'm not putting a target that low." */
  NOT_SET = refused(
    '(?:set|setting|put|putting|mov\\w+|chang\\w+|rais\\w+|lower\\w*|setz\\w*|stell\\w*|leg|lege|schieb\\w*|verschieb\\w*|zieh\\w*|aender\\w*|touch\\w*|fass|fasse)',
  ),
  /** "My old target was 55k before I moved it", "die Hälfte hab ich schon verkauft": it is told, and nobody asks for it. */
  WAS = new RegExp(
    ` (?:(?:my|the|mein\\w*|der|das|old|alte\\w*) (?:\\S+ ){0,2}?(?:target|stop|stopp|ziel|kursziel) (?:\\S+ ){0,2}?(?:was|war|lag|stand|used to be) (?:(?:at|bei|auf|on|mal) )*[ND]\\d+ (?:before|until|till|bis|bevor|ehe|and i|und ich|when|as|wo|da|back then|damals)|(?:hab|habe) ich (?:\\S+ ){0,3}?(?:schon|bereits|damals|gestern|neulich|letzte\\w*) (?:\\S+ ){0,3}?(?:verkauft|gekauft|geschlossen|zugemacht|gesetzt|gestellt|storniert|geloescht|abgestossen|reduziert|halbiert)|i (?:have |had |ve )?already (?:sold|closed|bought|cancelled|canceled|moved|cut|halved|set))(?= )(?!.* (?:noch|again|nochmal|leg|another|more|make|change|raise|lower|move|weiter|den rest|the rest) )`,
  ),
  /** "Then I'll have a look at it", and "for that I'd rather buy grandma flowers". */
  LOOKS =
    / (?:(?:schau|guck|seh|ueberleg)\w* ich (?:mir|mal|s mir|es mir)|(?:ill|i will|im gonna|im going to|gonna|let me) (?:just |maybe )?(?:have a look|take a look|look at|look into|sleep on)) /,
  ACTS =
    'mach|machs|nimm|pack|set|setze?|cancel|storniere?|buy|kaufe?|verkaufe?|sell|close|schliesse?|hau|stelle?|put|get|give|gib|make|move|take|ziehe?|hol|bring|add|raise|lower|flip|turn|change|i want|ich will|i need|tell|sag|long|short|reduziere?|halbiere?|halve|cut|dump|ping|leg',
  RATHER =
    / \? (?:da|dann|dafuer|for that|then|nah|nee|ne|no)(?: ,)? (?:(?:kauf|nehm|geh|spar|behalt|hol|mach|goenn)\w* ich|(?:id|i would|ill) rather) (?!.* M\d)/,
  AT_MOST = / (?:nie(?:mals)?(?: wieder| mehr)?|never(?: again| ever)?) (?:mehr als|more than|above|over|ueber) X\d+ /,
  /** Somebody who wants to be told. */
  TOLD_ME =
    'tell|let me know|lemme know|alert\\w*|alarm\\w*|ping\\w*|notif\\w*|remind\\w*|reminder|bescheid|benachrichtig\\w*|erinner\\w*|warn\\w*|meld\\w*|shout\\w*|heads up|sag|sage|sagst|sagen|know|wissen|text|message|nachricht|holler|buzz|weck|wecke|wake|schreib\\w*|info|infos|informier\\w*|call me|ruf|signal\\w*|push|watch|eye|auge|beep|klingel\\w*|poke|nudge|say|hear|hoeren|flag|when|wann|give me|gib|send|schick\\w*|update|note|mitteil\\w*|hinweis|piep\\w*|ring|bell|glocke|sing out|yell|stups\\w*|anstups\\w*|ansag\\w*|kontaktier\\w*|mail|report|catch|show|zeig\\w*',
  MORE = / (?:vergroesser\w*|aufstock\w*|nachkauf\w*|nachleg\w*|increase|enlarge|grow|bigger|scale in|scale into|build up|beef up)(?= )/,
  LESS =
    / (?:clos\w*|sell\w*|schliess\w*|verkauf\w*|raus\w*|out|zu|off|cut|trim|halve\w*|halbier\w*|reduc\w*|reduzier\w*|cover\w*|weg|take|nimm|cash|verkleiner\w*|loswerden|rid|aus|dump\w*|exit|flat|glatt\w*|down|runter|from|von|vom)(?= )/,
  /** "Btc stop 47100", "set the target to 53k": said as a wish, where it stands there already. */
  SETS =
    /^ (?:(?:please|bitte|my|the|a|mein\w*|den|das|der) )*(?:M\d+ )?(?:stop|stopp|sl|target|ziel|tp|take profit|gewinnmitnahme)s?(?: (?:on|for|bei|auf|to|at|zu|my|the|den|dem|mein\w*|M\d+|for))* [ND]\d+(?: (?:on|for|bei|auf|please|bitte|my|the|mein\w*|M\d+))* $| (?:put|set|setz\w*|stell\w*|leg|lege|legen|zieh\w*|move|take(?! ?profit (?:is|on \S+ (?:is|at)|at|bei))|nimm|nehm\w*|get|sell|close|verkauf\w*|pack\w*|mach\w*|bitte|please) /,
  TOLD_SO =
    / (?:already|schon|bereits|drin|right|oder|does|do i|did|ist der|is my|is the|is it|warum|why|stands|steht|sitzt|sits|liegt|thinking|wonder\w*|my (?:stop|target|take profit|tp|sl)(?: on)?(?: M\d+)? is|mein\w* (?:stopp?|ziel|target|tp) (?:bei M\d+ |auf M\d+ )?(?:ist|liegt|steht)|leave it|lass ihn) /,
  GETS_RID = / (?:rid|remove|delete|cancel|scrap|kill|lose|drop|raus|weg|loesch\w*|entfern\w*|streich\w*|away|gone|off) /,
  ALL_NEW =
    /^ (?:(?:please|bitte|ok|okay|just|lets|i want to|ich will|and|und|so) )*(?:go )?(?:buy|long|short|kaufe?|shorte|longe) (?:everything|all|alles|them all|it all|the lot|every \S+|each) (?!back|zurueck)/,
  PUTS =
    / (?:drop|put|throw|stick|chuck|toss|slap|whack|lay|bet|bang|hau|pack|setz|leg|schmeiss|ballere?) (?:(?:me|mir|mal) )?(?:a |an |some |half a |nen |einen? |paar |ein paar )?[a-z]+(?: [a-z]+)? (?:on|onto|into|in|at|auf|behind) (?:the |my |den |die )?M\d+ /,
  CLOSERS =
    / (?:clos\w*|sell\w*|sold|dump\w*|exit\w*|out|off|rid|flat\w*|cash\w*|kill|zu|raus|weg|dicht|schliess\w*|verkauf\w*|zumach\w*|aussteig\w*|glatt\w*|abstoss\w*|loswerd\w*|beend\w*|end|stop|stopp|cover|bail|liquid\w*|unload\w*|offload\w*|ditch\w*|feierabend|schluss|done|finish\w*) /,
  VAGUE =
    /^ (?:(?:could|can|would|you|please|bitte|kannst|koenntest|du|mal|ok|okay|hey|just|mir) )*(?:change|move|make|set|put|bring|shift|adjust|update|aender\w*|setz\w*|schieb\w*|mach\w*|stell\w*|leg\w*|zieh\w*)(?: (?:my|the|mein\w*|den|die|das|der|mal|bitte|from|von|bei|M\d+|[ND]\d+))+(?: (?:up|down|hoch|runter|rauf|over))? (?:to|auf|at|zu) [ND]\d+(?: (?:please|bitte|now|jetzt|mal|setzen|schieben|ziehen|aendern|legen))* $/,
  /** Without one of these nobody takes a stop or a target away: "take profit on btc at 53k", where it stands at 53,000 already. */
  GONE =
    / (?:remov\w*|delet\w*|off|no|not|go|heraus\w*|without|cancel\w*|kill\w*|drop\w*|scrap\w*|scratch\w*|ohne|kein\w*|weg\w*|raus\w*|loesch\w*|entfern\w*|entfaell\w*|streich\w*|pull\w*|lift\w*|clear\w*|rid|away|ditch\w*|dont|doesnt|need\w*|stornier\w*|nicht|nimmer|aufheb\w*|hebe?|run|ride|riding|laufen|lauf|strip\w*|bin|forget|vergiss|none|out|nix|lose|losing|undo|wipe\w*|naked|zurueck\w*|bye|gone|goes|abschaff\w*|abschalt\w*|ausschalt\w*|schalt\w*|ausstell\w*|aus|ausknips\w*|deaktivier\w*|verzicht\w*|loswerden|los|kick\w*|toss\w*|chuck\w*|lassen|lass|never|anymore|free|frei|offen|open|abnehm\w*|skip|leave|nuke|erase|disabl\w*|deactivat\w*|ab|runter\w*|herunter\w*|instead|statt|weniger|only|nur) /,
  EACH_OF_THEM =
    / (?:all of them|(?:all|each|every)(?: (?:of|my|the|open|single))* (?:trades?|positions?)|(?:alle\w*|jede\w*|saemtliche\w*)(?: (?:meine\w*|offenen?|der|die))* (?:trades?|position|positionen)) /,
  HURRY = / (?:now|jetzt|right away|sofort|meantime|meanwhile|already|schon|direkt|gleich|inzwischen|immediately|here we are) /,
  ON_CONDITION =
    / (?:if|when|once|as soon as|the moment|wenn|falls|sobald|sowie) (?!(?:you|youd|you d|du|sie|ihr|possible|moeglich|its all) )(?:(?!(?:buy|sell|close|cash|out|kauf\w*|hol\w*|setz\w*|leg\w*|grab|get|put|was|were|war|had|hatte|fuer|for|with|mit|um|unter|je) )[a-z]+ |M\d+ )*(?:(?:unter|below|above|ueber|under|over|um|by) )?[NDC]\d+ /,
  CONDITION_FIRST =
    /^ (?:(?:and|und|ok|so|hey|also|please|bitte) )*(?:if|when|once|as soon as|the moment|wenn|falls|sobald) (?:[^,.!? ]+ )*?[NDC]\d+ /,
  /** More of what is there. */
  MORE_OF =
    / (?:add|adding|increase|enlarge|grow|top up|scale in|scale into|size up|aufstock\w*|stock\w*|vergroesser\w*|nachleg\w*|leg\w* nach|erhoeh\w*) /,
  NOT_REACHED =
    / (?:if|when|wenn|falls) (?:\S+ ){0,3}(?:doesnt|does not|dont|isnt|hasnt|havent|never|not|nicht) (?:\S+ ){0,3}(?:break|breaks|hit|reach|get to|gets to|go above|rise|climb|above|over|erreicht|schafft|steigt|knackt|ueber) /,
  TURNED =
    / (?:done|tired of|sick of|quit|stop|not|dont|nicht|kein\w*|never|nie|no longer|anymore|mehr|instead of|statt|anstatt|until|bis) /;
/**
 * What no reading may offer, whoever made it: all of what they said they keep is closed, or everything is closed where they named what they mean.
 * `named`: the places of a market's name among the words.
 */
export function never(s: Mine, said: string, wants: readonly Want[], named: (market: string) => readonly number[]): boolean {
  const t = ` ${said
      .replace(/[,.!?;]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()} `,
    lines = wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line.toLowerCase()])),
    names = new Set([...t.matchAll(/ M(\d+)(?= )/g)].map((m) => Number(m[1]))),
    held = [...s.pos.map((p) => p.market), ...s.coins.map((c) => c.market)].map((id) => named(id.toLowerCase())),
    /** What they won't do, and nothing after it that they will. */
    wont = (of: RegExp): boolean => {
      const m = of.exec(t);
      return !!m && !AFTER_ALL.test(` ${t.slice(m.index + m[0].length)} `);
    },
    [unsold, unbought, unset, capped] = [wont(NOT_SOLD), wont(NOT_BOUGHT), wont(NOT_SET), AT_MOST.test(t)],
    elsewhere = RATHER.test(said.replace(/\s+/g, ' ')),
    kept = TURNED.test(t) ? [] : [HELD_ON, HELD_ON_TOO].flatMap((x) => [...t.matchAll(x)].map((m) => Number(m[1]!.slice(1))));
  const calm = LOOKS.exec(t);
  if (calm && !has(` ${t.replace(calm[0], ' ')} `, ACTS)) return lines.length > 0;
  if (
    lines.length &&
    (wont(TALK) || FLATLY.test(t) || EVEN.test(t) || OTHERS.test(t) || PAST.test(t) || ASKS.test(t) || wont(WAS) || swapped(t))
  )
    return true;
  const bare = BARE_WHEN.exec(` ${said.replace(/\s+/g, ' ').trim()} `);
  if (
    bare &&
    lines.some((l) => !/ (?:at|stop|target|to) \S|^(?:if|tell me|cancel|flip|\?) /.test(l)) &&
    !EARNS.test(bare.input.slice(0, bare.index + 1))
  )
    return true;
  // The commas say where a condition ends.
  const paused = ` ${said.replace(/\s+/g, ' ').trim()} `,
    /** What would be done at once. */
    atOnce = (l: string): boolean => /^(?:close|flip|long|short|buy) /.test(l) && !/ (?:at|stop|target) \S| to entry/.test(l);
  if (!HURRY.test(t) && lines.length) {
    // "Close everything if I'm down 100 overall": never at once, where the condition was lost on the way.
    if (ON_CONDITION.test(paused) && lines.every(atOnce)) return true;
    // "If btc hits 52,000 sell it and buy eth": the second one waits as well.
    if (CONDITION_FIRST.test(paused) && lines.some(atOnce) && !lines.every(atOnce)) return true;
  }
  // "Take profit on all of them when I'm up 50": more than one trade is meant.
  if (
    s.pos.length > 1 &&
    EACH_OF_THEM.test(t) &&
    lines.length === 1 &&
    /^\S+ (?:stop|target) /.test(lines[0]!) &&
    !(names.size === 1 && / (?:except|ausser|but|bis auf|nur|only|just) /.test(t))
  )
    return true;
  // "Close everything if btc drops to 46k": the others would stay.
  if (
    s.pos.length > 1 &&
    names.size === 1 &&
    / (?:everything|alles|all|alle|every trade) /.test(t.replace(/ (?:all of it|it all|all of that|alles davon|all my M\d+)(?= )/g, ' ')) &&
    / (?:close|sell|dump|exit|flatten|get out|schliess\w*|verkauf\w*|zu|zumachen|dicht|raus|weg) /.test(t) &&
    / (?:if|when|once|as soon as|wenn|falls|sobald) (?:(?!close|sell)[a-z]+ ){0,3}M\d+ (?:[a-z]+ ){0,4}[ND]\d+ /.test(t) &&
    lines.length === 1 &&
    /^\S+ (?:stop|target) /.test(lines[0]!) &&
    !/ (?:all|alle) (?:of |my |mein\w* |the |die )*M\d+ /.test(t)
  )
    return true;
  // "Long btc, 100 collateral, 10x" opens a trade, and "100 margin" is no size of it.
  if (
    / (?:long|short) /.test(t) &&
    / X\d+ /.test(t) &&
    lines.some((l) => /^add \S+ margin /.test(l)) &&
    !/ (?:add|more|extra|another|mehr|nach\w*|dazu|drauf|top|put|behind|leg\w*|pack\w*|my|mein\w*) /.test(t)
  )
    return true;
  // "Cancel the gold order", and the only one that waits is for bitcoin: what they named stands in none of the lines.
  if (
    names.size &&
    lines.length &&
    lines.every((l) => /^(?:cancel|close|change|flip) |^\S+ (?:stop|target|no) /.test(l) && !/ (?:everything|all|except) ?/.test(l)) &&
    !/ (?:not|nicht|except|ausser|bis auf|but|aber|other\w*|andere\w*|instead|statt|than|als|if|when|wenn|sobald|falls|once|all|alle\w*|every\w*|for|into|fuer|so) /.test(
      t,
    ) &&
    !lines.some((l) => (l.match(/\S+-(?:perp|usdc)/g) ?? ['']).some((id) => !id || named(id).length > 0))
  )
    return true;
  // "100 in btc, 100 in eth and the rest in sol": how much that is stands nowhere.
  if (
    / (?:rest|remainder|remaining|restliche\w*|uebrige\w*|left|leftover)(?: (?:of|my|mein\w*|the|it|money|cash|geld|over))* (?:in|into|on|onto|to|auf|fuer|for) (?:the |my |den |die )?M\d+ /.test(
      t,
    ) &&
    lines.length > 1 &&
    lines.every((l) => /^(?:long|short|buy) .*\$/.test(l))
  )
    return true;
  // "Let my winners run", "lass die Gewinner laufen": none of those is closed.
  const runs =
    / (?:let|lets|lass\w*|keep|leave|hold|behalt\w*)(?: (?:all|my|the|of|any|mal|bitte|alle|meine|die))* (winn\w*|green|gewinn\w*|profitable|los\w*|red|verlier\w*|verlust\w*)(?: (?:trades?|positions?|ones|positionen))?(?: (?:just|einfach|mal|bitte|weiter|keep))* (?:run\w*|laufen|ride|open|alone|go on|going|offen|weiterlaufen|stehen|drin)(?= )/.exec(
      t,
    );
  if (runs) {
    const won = /^(?:winn|green|gewinn|profit)/.test(runs[1]!);
    if (
      s.pos.some(
        (p) =>
          p.profit !== undefined &&
          (won ? p.profit > ZERO : p.profit < ZERO) &&
          lines.some(
            (l) =>
              l.startsWith('close ') &&
              (/^close (?:\S+% of )?(?:everything|all) ?/.test(l)
                ? !(l.split(' except ')[1] ?? '').split(/[ ,]+/).includes(p.market.toLowerCase())
                : l.split(/[ ,]/).includes(p.market.toLowerCase())),
          ),
      )
    )
      return true;
  }
  // "Add 100 to sol", and sol is a short: more of that, a deposit or coins of one's own. A long would make it smaller.
  if (
    MORE_OF.test(t) &&
    !/ (?:long\w*|buy\w*|bought|kauf\w*|close|flip|turn) /.test(t) &&
    lines.some(
      (l) =>
        !(l.startsWith('buy ') && / (?:spot|coins?|wallet|bag|hodl|stack) /.test(t)) &&
        s.pos.some(
          (p) => p.dir === -1 && p.market.toLowerCase() === /^(?:long|buy) (?:exactly \S+ )?(\S+)/.exec(l)?.[1]?.replace('-usdc', '-perp'),
        ),
    )
  )
    return true;
  // "Put a short on eth as big as my long": beside it, and not instead of it.
  if (
    lines.some((l) => l.startsWith('flip ')) &&
    !/ (?:cover\w*|flip\w*|turn\w*|revers\w*|switch\w*|swap\w*|change|other way|other side|way round|dreh\w*|umdreh\w*|andersrum|andersherum|raus|close|out|zu|instead|stattdessen|statt|into) /.test(
      t,
    ) &&
    / (?:as big as|as large as|same size|so gross wie|gleich gross|hedge\w*|absicher\w*|daneben|beside|on top) /.test(t)
  )
    return true;
  // "Short everything", "long everything, 50 each": nothing is closed.
  if (lines.some((l) => l.startsWith('close ')) && ALL_NEW.test(t) && !CLOSERS.test(t.replace(/ (?:end|stop|stopp|out|off) /g, ' ')))
    return true;
  // "Drop fiddy on sol": a sum in a word that isn't known here, and nobody closes anything.
  if (lines.some((l) => l.startsWith('close ')) && !/ [NDSCX]\d+ /.test(t) && PUTS.test(t) && !CLOSERS.test(t)) return true;
  // "Close my oldest trade": when each of them was opened isn't known here.
  if (
    lines.some((l) => /^(?:close|flip) |^\S+ (?:stop|target|no) /.test(l)) &&
    !/ (?:every|each|jede\w*) (?:single )?last /.test(t) &&
    / (?:oldest|newest|latest|most recent|earliest|aelteste\w*|neu?este\w*|juengste\w*|first|last|erste\w*|letzte\w*) (?:trade|position|one|bet|trades|positions|positionen|wette)(?: (?:i|ich|that i|den ich|die ich))? /.test(
      t,
    ) &&
    !names.size
  )
    return true;
  // "Sell half at my entry": at that price, and not now.
  if (
    lines.some((l) => /^close .*, stop to entry$/.test(l)) &&
    / (?:at|bei|zum) (?:my |the |mein\w* )?(?:entry|einstieg|einstand|einstandspreis|einstiegspreis|break ?even|breakeven|cost)(?= $)/.test(
      t,
    ) &&
    !/ (?:stop|stopp|sl|stoploss|rest|protect|absicher\w*|risk) /.test(t)
  )
    return true;
  // "If sol doesn't break 65, close it" is no stop at 65.
  if (NOT_REACHED.test(t) && lines.some((l) => / (?:at|stop|target) \d|^if /.test(l))) return true;
  if (
    lines.some((l) => !/^(?:if|tell me) /.test(l)) &&
    PLANS.test(t) &&
    [...paused.matchAll(WHEN)].some((m) =>
      m[1]!
        .trim()
        .split(' ')
        .every((w) => !NO_LIFE.test(w)),
    )
  )
    return true;
  return lines.some((line) => {
    const l = line.replace(/^if .*?, /, '');
    if (
      (unsold && (l.startsWith('close ') || (/ stop /.test(l) && !/ (?:stop|stopp|sl|stoploss) /.test(t)))) ||
      (unbought && /^(?:long|short|buy) /.test(l))
    )
      return true;
    if ((unset && / (?:stop|target) /.test(l) && !/^(?:long|short|buy|close) /.test(l)) || (capped && / [\d.]+x$/.test(l))) return true;
    if (elsewhere && /^(?:long|short|buy) /.test(l)) return true;
    if (/ no (?:stop|target)(?: |$)/.test(l) && !GONE.test(t)) return true;
    if (l.startsWith('tell me') && !has(t, TOLD_ME) && PLANS.test(t)) return true;
    // "I set that order a month ago and forgot about it."
    if (
      l.startsWith('cancel ') &&
      has(t, 'forgot|forgotten|vergessen') &&
      !has(
        t,
        'cancel\\w*|stornier\\w*|storno|loesch\\w*|weg|raus|kill|delete|remove|pull|scrap|drop|bin|out|off|away|gone|nicht mehr|no longer|dont|streich\\w*|nimm|forget',
      )
    )
      return true;
    // "Good with eighteen bucks", where eighteen is what they made: the whole of it, and not eighteen of it.
    const [, sum, of] = /^close \$(\d+(?:\.\d+)?) (\S+)/.exec(l) ?? [],
      made = of ? s.pos.find((p) => p.market.toLowerCase() === of)?.profit : undefined;
    if (made !== undefined && sum && parse(sum) === (made < ZERO ? -made : made)) return true;
    // "I have my stop at 1500 and still sleep badly", "get rid of the 53k take profit": it is there, and nothing would change.
    if (
      ((!SETS.test(t) && !/^ (?:my |the |a |mein\w* |den |das |der )*(?:M\d+ )?(?:stop|stopp|sl|target|ziel|tp|take profit)s? /.test(t)) ||
        TOLD_SO.test(t) ||
        GETS_RID.test(t)) &&
      s.pos.some((p) => {
        const has0 = [p.stop && `stop ${text(p.stop.price)}`, p.target && `target ${text(p.target.price)}`].filter((x) => !!x);
        return (
          has0.some((x) => l === `${p.market.toLowerCase()} ${x}`) ||
          (has0.length === 2 && l === `${p.market.toLowerCase()} ${has0.join(' ')}`)
        );
      })
    )
      return true;
    if (/^(?:long|short|buy) \S+ \$0(?:\.| |$)/.test(l)) return true;
    if (l.startsWith('cancel ') && WAITS_ON.test(t)) return true;
    if (l.startsWith('close ') && lines.length === 1 && MORE.test(t) && !LESS.test(t)) return true;
    // "So that I have 60 of them in total": less than 60 are missing.
    const more = /^(?:long|short|buy) exactly \S+ (\S+)/.exec(l)?.[1];
    if (more && / (?:insgesamt|in total|altogether|all in all) /.test(t) && has2(held, named(more))) return true;
    if (
      more &&
      / (?:rest|remainder|remaining|others?) /.test(t) &&
      lines.filter((x) => x.replace(/ at .*$/, '') === l.replace(/ at .*$/, '')).length > 1
    )
      return true;
    if (l === 'close everything')
      return held.some((at) => at.some((n) => names.has(n))) && held.some((at) => at.every((n) => !names.has(n)));
    // "Not the one on bitcoin", and bitcoin isn't named anywhere else.
    const about = /^(?:close (?:\S+% |\$\S+ |exactly \S+ )?|cancel |flip |move )?(\S+?)(?: |$)/.exec(l)?.[1];
    if (
      about &&
      !/^(?:long|short|buy|sell|if|tell|close)$/.test(about) &&
      [...t.matchAll(NOT_THAT)].some((m) => named(about).includes(Number(m[1]!.slice(1))) && t.split(` ${m[1]!} `).length === 2)
    )
      return true;
    // "Change my btc to 48k": the stop, or the buy that waits?
    if (/^(?:(?:move \S+ order to|\S+ (?:stop|target)) [\d.]+|\S+ [\d.]+x)$/.test(l) && VAGUE.test(t)) {
      const at = /^(?:move )?(\S+)/.exec(l)![1]!.replace(/-(?:perp|usdc)$/, ''),
        is = (m: string): boolean => m.toLowerCase().replace(/-(?:perp|usdc)$/, '') === at;
      if (s.pos.some((p) => is(p.market)) && s.orders.some((o) => is(o.market) && o.price)) return true;
    }
    const id = /^close (\S+)$/.exec(l)?.[1];
    return !!id && named(id).some((n) => kept.includes(n));
  });
}

const AFTER = '(?:(?:at|bei|is|auf|of|von|zu|to|a|the|on) )*$',
  STOP = ' (?:stop|stopp|sl|stoploss|stop loss|stopploss) ',
  TARGET = ' (?:target|tp|take profit|takeprofit|ziel|kursziel) ',
  MOVES = ' (?:(?:by|to|um|auf|another|noch|nochmal|mal|about|unter|below|above|ueber|under|over|a|further|weitere|like|etwa|even) )*$',
  WORDS_BEFORE = {
    stop: new RegExp(STOP + AFTER),
    target: new RegExp(TARGET + AFTER),
    either: new RegExp(`(?:${STOP}|${TARGET})${AFTER}`),
    rises: new RegExp(` (?:rises?|climbs?|goes up|steigt|hochgeht|pumps?|rallies)${MOVES}`),
    falls: new RegExp(` (?:drops?|dumps|falls?|goes down|sinkt|faellt|dips?|tanks|crashes|runtergeht)${MOVES}`),
    /** "Only a quarter goes on": that is what stays. */
    goesOn:
      / (?:leave|leaving|keep|keeping|lass|lasse|behalte?|except|ausser|bis auf) (?:(?:about|only|just|nur|the|die|mir|a|me|with|around|roughly|etwa|ca|last|letzten|noch) )*$/,
    worth:
      / (?:its|is|now|jetzt|noch|still|was|were|only) (?:now |still |only |just |noch )?worth (?:(?:like|about|around|maybe|only|just) )*$/,
    stays:
      / (?:to|auf|leave|leaving|keep|keeping|lass|lasse|behalte|behalt|except|ausser|bis auf) (?:(?:about|only|just|nur|the|die|mir|a|another|noch|me|with|for|fuer|around|roughly|etwa|ca|last|letzten) )*$/,
    at: / (?:at|bei|limit|ab) $/,
    /** "Everything but 300 dollars into eth": they are what doesn't go in. */
    kept: / (?:(?:all|everything|alles|whole lot) (?:but|except|bis auf|ausser|apart from)|keep|keeping|behalt\w*|except|ausser|bis auf|minus) (?:(?:about|only|just|nur|the|die|mir|a|me|around|roughly|etwa|ca|letzten?) )*$/,
  },
  OUT =
    / (?:out of|from|aus|raus\w*|ab|abzieh\w*|entnehm\w*|take|pull|remove|withdraw|lower|reduce|cut|runter\w*|weg\w*|free up|back|release|trim|reduzier\w*|senk\w*|verringer\w*) /,
  IN =
    / (?:add\w*|nach\w*|more|top\w*|drauf\w*|rein\w*|dazu\w*|aufstock\w*|put|into|in|extra|mehr|boost|feed|zu|hinzu\w*|onto|increase|raise|erhoeh\w*|chuck|stick|throw|bump|beef|to|another|auf|give|pack\w*|leg\w*) /;
/**
 * A figure put to a use that the words right before it rule out: a stop where they said "target", a short that ends in a loss "if it drops", so much sold
 * where they said that it stays. `used`: each figure's place among the words, what it became, and of which wish.
 */
export function ruledOut(
  words: readonly string[],
  used: readonly { readonly act: string; readonly what: string; readonly at: number }[],
  acts: readonly string[],
  half: (at: number) => boolean = () => false,
): boolean {
  const said = ` ${words.join(' ')} `;
  if (acts.includes('addmargin') && OUT.test(said) && !IN.test(said)) return true;
  // "2 percent stop 6 percent target": the word stands behind its figure.
  const last = Math.max(...used.filter((x) => /^(?:stop|target)/.test(x.what)).map((x) => x.at)),
    behind =
      last >= 0 && / (?:stop|stopp|sl|stoploss|target|tp|takeprofit|ziel|kursziel) /.test(` ${words.slice(last + 1, last + 3).join(' ')} `);
  return used.some(({ act, what, at }) => {
    const unit = /^([A-Z])\d+$/.exec(words[at] ?? '')?.[1],
      before = ` ${words.slice(Math.max(0, at - 5), at).join(' ')} `,
      after = ` ${words.slice(at + 1, at + 4).join(' ')} `,
      opens = /^(?:long|short|buy)$/.test(act),
      [stop, target] = [what.startsWith('stop'), what.startsWith('target')];
    if (!unit || unit === 'M') return false;
    // "Out at 40 dollars down": lost, and no price.
    if (
      /^(?:stop|target|at)$/.test(what) &&
      unit === 'D' &&
      (/ (?:im|i am|i) (?:down|lose|losing) $/.test(before) || /^ (?:minus|verlust|miese|loss) /.test(after))
    )
      return true;
    // "Target 1700 or 1750": which of them isn't said.
    if ((stop || target) && (/ [NC]\d+ (?:or|oder) $/.test(before) || /^ ?(?:or|oder) [NC]\d+ /.test(after))) return true;
    if (!behind && ((stop && WORDS_BEFORE.target.test(before)) || (target && WORDS_BEFORE.stop.test(before)))) return true;
    // "Tell me when it dumps another five percent" is never a rise.
    if (/^(?:up|uppc)$/.test(what) && WORDS_BEFORE.falls.test(before)) return true;
    if (/^(?:down|downpc)$/.test(what) && WORDS_BEFORE.rises.test(before)) return true;
    if (
      what === 'part' &&
      !half(at) &&
      (WORDS_BEFORE.goesOn.test(before) || / (?:weiterlaufen|laufen lassen|behalten|drin lassen|stehen lassen|weiter laufen) /.test(after))
    )
      return true;
    if (opens && what === 'usd' && WORDS_BEFORE.worth.test(before)) return true;
    if (opens && (stop || target)) {
      // It gains where it goes the way of the trade.
      const gains = target ? (act === 'short' ? 'falls' : 'rises') : act === 'short' ? 'rises' : 'falls';
      return WORDS_BEFORE[gains === 'falls' ? 'rises' : 'falls'].test(before);
    }
    // "Between 100 and 200": which of the two isn't said.
    if (
      /^(?:usd|coins)$/.test(what) &&
      (/ (?:between|zwischen) (?:(?:like|about|around|so|etwa) )*$/.test(before) ||
        / (?:between|zwischen) (?:\S+ )?[ND]\d+ (?:and|und|to|bis|or|oder) $/.test(before))
    )
      return true;
    if (opens && /^(?:usd|coins|split|free)$/.test(what))
      return WORDS_BEFORE.kept.test(before) || WORDS_BEFORE.either.test(before) || (unit === 'N' && WORDS_BEFORE.at.test(before));
    return act.startsWith('close') && /^(?:usd|coins)$/.test(what) && WORDS_BEFORE.stays.test(before);
  });
}
/** A price that something has to get to, with the way it goes there. */
const TOWARDS =
    / (goes|gets|go|get|gehts?|fall\w*|drop\w*|dips?|sinks?|crash\w*|tanks?|slides?|dumps?|comes|rises?|climbs?|jumps?|pumps?|breaks?|crosses|trades?|moves?|hits|is|ist|steht|geht|faellt|steigt|sinkt|rutscht|klettert|springt|kommt|liegt)(?: (?:back|down|up|wieder|zurueck|even|mal|again|further|out|kurs|preis))* (above|over|ueber|past|below|under|beneath|underneath|unter|down to|up to|to|auf)(?: (?:the|die|den|around|about|like|so))* [ND](\d+)(?= )(?! (?:from|von) (?:above|below|oben|unten|over|under))/g,
  TOWARDS_DE =
    / ()(ueber|unter)(?: (?:die|den|so))* [ND](\d+)(?: (?:wieder|mal|zurueck))* (?:geht|faellt|steigt|sinkt|rutscht|klettert|springt|kommt|liegt|ist|steht)(?= )/g,
  DOWNWARDS = /^(?:fall|drop|dip|sink|crash|tank|slide|dump|faellt|rutscht)/,
  UPWARDS = /^(?:rise|climb|jump|pump|steigt|klettert|springt)/;
/** "Tell me when eth falls below 1700", and it stands at 1580: it is there already, and waiting for it to rise to that is the opposite. */
export function passed(
  said: string,
  figureAt: (n: number) => Amount | null,
  wants: readonly Want[],
  markOf: (line: string) => Amount | null,
): boolean {
  const t = ` ${said
    .replace(/[,.!?;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
  if (!/ (?:if|when|whenever|once|as soon as|the moment|wenn|falls|sobald|tell|alert|alarm|sag|bescheid|notify|ping|warn|should) /.test(t))
    return false;
  return [...t.matchAll(TOWARDS), ...t.matchAll(TOWARDS_DE)].some((m) => {
    const down = /^(?:below|under|beneath|underneath|unter|down to)$/.test(m[2]!) || (/^(?:to|auf)$/.test(m[2]!) && DOWNWARDS.test(m[1]!)),
      up = /^(?:above|over|ueber|past|up to)$/.test(m[2]!) || (/^(?:to|auf)$/.test(m[2]!) && UPWARDS.test(m[1]!)),
      v = figureAt(Number(m[3]));
    if (
      down === up ||
      !v ||
      / (?:not|nicht|never|nie|dont|doesnt|unless|until|bis|except) (?:\S+ ){0,4}$/.test(` ${t.slice(0, m.index).trim()} `)
    )
      return false;
    return wants.some((w) => {
      if (w.is === 'ask') return false;
      const line = w.line.toLowerCase(),
        to = / (?:to|at|stop|target) (\d+(?:\.\d+)?)(?= |,|$)/g,
        now = markOf(line);
      return !!now && [...line.matchAll(to)].some((x) => ((p) => (p === v || p === v * 1000n) && (down ? p > now : p < now))(parse(x[1]!)));
    });
  });
}
