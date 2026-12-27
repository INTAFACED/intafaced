/**
 * A second look at what is about to be offered, by the words of the sentence alone and without the rules that read it: somebody who says "short" is never
 * offered a long, and "forget it" at the end leaves nothing to confirm. Each check names a word that no line answers to.
 */
import type { Want } from '../../plug/heard';
import { parse, text, type Amount, type Mine } from './seen';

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

const AFTER = '(?:(?:at|bei|is|auf|of|von|zu|to|a|the|on) )*$',
  STOP = ' (?:stop|stopp|sl|stoploss|stop loss|stopploss) ',
  TARGET = ' (?:target|tp|take profit|takeprofit|ziel|kursziel) ',
  MOVES = ' (?:(?:by|to|um|auf|another|noch|nochmal|mal|about|unter|below|above|ueber|under|over|a|further|weitere|like|etwa|even) )*$',
  WORDS_BEFORE = {
    stop: new RegExp(STOP + AFTER),
    target: new RegExp(TARGET + AFTER),
    either: new RegExp(`(?:${STOP}|${TARGET})${AFTER}`),
    rises: new RegExp(` (?:rises?|climbs?|goes up|steigt|hochgeht|pumps?|rallies)${MOVES}`),
    falls: new RegExp(` (?:drops?|falls?|goes down|sinkt|faellt|dips?|tanks|crashes|runtergeht)${MOVES}`),
    stays:
      / (?:to|auf|leave|leaving|keep|keeping|lass|lasse|behalte|behalt|except|ausser|bis auf) (?:(?:about|only|just|nur|the|die|mir|a|another|noch|me|with|for|fuer|around|roughly|etwa|ca|last|letzten) )*$/,
    at: / (?:at|bei|limit|ab) $/,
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
): boolean {
  const said = ` ${words.join(' ')} `;
  if (acts.includes('addmargin') && OUT.test(said) && !IN.test(said)) return true;
  return used.some(({ act, what, at }) => {
    const unit = /^([A-Z])\d+$/.exec(words[at] ?? '')?.[1],
      before = ` ${words.slice(Math.max(0, at - 5), at).join(' ')} `,
      opens = /^(?:long|short|buy)$/.test(act),
      [stop, target] = [what.startsWith('stop'), what.startsWith('target')];
    if (!unit || unit === 'M') return false;
    if ((stop && WORDS_BEFORE.target.test(before)) || (target && WORDS_BEFORE.stop.test(before))) return true;
    if (opens && (stop || target)) {
      // It gains where it goes the way of the trade.
      const gains = target ? (act === 'short' ? 'falls' : 'rises') : act === 'short' ? 'rises' : 'falls';
      return WORDS_BEFORE[gains === 'falls' ? 'rises' : 'falls'].test(before);
    }
    if (opens && /^(?:usd|coins|split)$/.test(what))
      return WORDS_BEFORE.either.test(before) || (unit === 'N' && WORDS_BEFORE.at.test(before));
    return act.startsWith('close') && /^(?:usd|coins)$/.test(what) && WORDS_BEFORE.stays.test(before);
  });
}
