/**
 * Two or three wishes for one trade in one breath: "drop the Gold leverage to 4x, add $100 margin to it and wipe its stop off". Each is put in full, with its
 * own trade beside it. Every word of every one has to belong to it, or the sentence stays as it was.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';

const re = (body: string, flags = 'iu'): RegExp => patterned(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, flags),
  every = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'giu'),
  names = (sentence: string): string[] => [...sentence.matchAll(re(NAMES, 'giu'))].map((m) => m[0]),
  without = (clause: string, ...parts: readonly RegExp[]): string => parts.reduce((s, p) => s.replace(p, ' '), clause);

const FOLDS: Readonly<Record<string, string>> = { double: '2', twofold: '2', doppelt: '2', zweifach: '2', triple: '3', threefold: '3', dreifach: '3', vierfach: '4', fourfold: '4', fünffach: '5', fivefold: '5', sechsfach: '6', achtfach: '8', zehnfach: '10', tenfold: '10' }, // prettier-ignore
  SPLIT = /, (?:and |und |then |dann )?| and (?:then )?| und (?:dann )?|; /iu,
  FILL =
    /^(?:please|bitte|my|its|the|an?|it|to|of|on|at|in|by|from|for|with|mein(?:e[nmrs]?)?|de[nmrs]|die|das|ein(?:e[nmrs]?)?|ihm|ihr|dessen|auf|bei|beim|vom|von|zu|zum|zur|um|aus|an|ne[nr]?|mal|also|auch|noch|dazu|drauf|darauf|just|now|jetzt|trade|trades|position|long|short|leveraged|gehebelte[nr]?|down|up|runter|hoch|rauf|rein|over|dollars?|bucks|worth|extra|more|mir|me|back|zurück|wieder|current|running|offene[nr]?|da|so|then|dann|account|konto|when|if|falls|wenn|sobald|once|it[’']?s|es|will|wird|new|neue[nrs]?|loss)$/iu,
  DOLLARS = patterned(`\\$ ?(?<a>${NUMBER})|(?<![\\p{L}\\d])(?<b>${NUMBER}) ?(?:\\$|dollars?|bucks|usdc?)(?!\\p{L})`, 'iu'),
  MARGIN = /(?<!\p{L})(?:margin|marge|sicherheit|collateral)(?!\p{L})/iu;

interface Wish {
  readonly takes: RegExp;
  /** The wish in plain words, and what is left of the clause. */
  read(clause: string, trade: string, name: string, margin: boolean): { line: string; rest: string } | null;
}
const ALARM = 'ping|alert|alarm|alarmier\\p{L}*|bescheid|weck|notify|nudge|warn\\p{L}*',
  alert: Wish = {
    takes: patterned(`(?<!\\p{L})(?:${ALARM}|let me know|tell me|sag)(?!\\p{L})`, 'iu'),
    read(clause) {
      const name = names(clause),
        at = [...clause.matchAll(/(?<![\p{L}\d])\d[\d.,]*\d|(?<![\p{L}\d])\d/gu)].map((m) => m[0]);
      if (name.length !== 1 || at.length !== 1) return null;
      return {
        line: `tell me when ${name[0]!} reaches ${/^\d{1,3}\.\d{3}$/.test(at[0]!) ? at[0]!.replace('.', '') : at[0]!}`,
        rest: without(
          clause,
          every(`${ALARM}|let|know|tell|sag|gib|give|set|setz\\p{L}*|reach\\p{L}*|hits?|erreicht|touches|kommt|steht|ist|is|gets|mich`),
          /\d[\d.,]*\d|\d/u,
          re(NAMES),
        ),
      };
    },
  },
  lever: Wish = {
    takes: /(?<!\p{L})(?:leverage|lev|\p{L}*hebel|leveraged)(?!\p{L})/iu,
    read(clause, trade) {
      const m =
          /(?<!\p{L})(?:(?:to|auf|at) )?(?:(?<n>\d+(?:[.,]\d+)?) ?(?:x|times|[- ]?fach\p{L}*)|(?<w>double|triple|doppelt|\p{L}+(?:fold|fach))(?:e[nmrs]?)?)(?![\p{L}\d])/iu.exec(
            clause,
          ),
        n = m && (m.groups!['n'] ?? FOLDS[m.groups!['w']!.toLowerCase()]);
      return n
        ? {
            line: `set the leverage of ${trade} to ${n}x`,
            rest: without(
              clause.replace(m[0], ' '),
              every(
                'leverage|lev|\\p{L}*hebel|leveraged|drop|cut|set|setz\\p{L}*|bring|put|lower|raise|reduce|increase|drück\\p{L}*|schraub\\p{L}*|stell\\p{L}*|senk\\p{L}*|heb\\p{L}*|dreh\\p{L}*|take|change|mach|pull|crank|fahr\\p{L}*',
              ),
            ),
          }
        : null;
    },
  },
  noEnd: Wish = {
    takes:
      /(?<!\p{L})(?:remove|wipe|kill|clear|delete|scrap|drop|cancel|nimm|lösch\p{L}*|streich\p{L}*|take|weg|raus|off)(?!\p{L}).*(?<!\p{L})(?:stopp?|target|ziel)(?!\p{L})|(?<!\p{L})(?:stopp?|target|ziel)(?!\p{L}).*(?<!\p{L})(?:weg|raus|off|out|away)(?!\p{L})/iu,
    read(clause, trade) {
      if (/%|percent|prozent|(?<!\p{L})(?:at|bei) \$?\d/iu.test(clause)) return null;
      return {
        line: `remove the ${/(?<!\p{L})stopp?(?!\p{L})/iu.test(clause) ? 'stop' : 'target'} of ${trade}`,
        rest: without(
          clause,
          /(?<![\p{L}\d])\d[\d.,]*\d(?:er)?(?=[- ](?:stopp?|target|ziel))/iu,
          every(
            'stopp?|target|ziel|loss|remove|wipe|kill|clear|delete|scrap|drop|cancel|nimm|lösch\\p{L}*|streich\\p{L}*|take|weg|raus|off|out|away|completely|ganz',
          ),
        ),
      };
    },
  },
  end: Wish = {
    takes: /(?<!\p{L})(?:stopp?|target|ziel|take[- ]profit)(?!\p{L})/iu,
    read(clause, trade) {
      const bare = without(clause, every('an?|einen?|ein')),
        m = patterned(`(?<![\\p{L}\\d.,])(?<n>${NUMBER})[- ]?(?<p>%|percent|prozent)?(?![\\p{L}\\d])`, 'iu').exec(bare);
      // "Up by 2" is no price.
      if (/(?<!\p{L})(?:by|um) \d/iu.test(clause)) return null;
      if (!m || DOLLARS.test(clause) || (clause.match(/\d[\d.,]*/g) ?? []).length > 1) return null;
      if (/%|percent|prozent/iu.test(clause) && !m.groups!['p']) return null;
      const n = m.groups!['n']!.trim(),
        is = /(?<!\p{L})stopp?(?!\p{L})/iu.test(clause) ? 'stop' : 'target';
      return {
        line: m.groups!['p'] ? `put a ${n}${/\d$/.test(n) ? '%' : ' percent'} ${is} on ${trade}` : `set the ${is} of ${trade} at ${n}`,
        rest: without(
          bare.replace(m[0], ' '),
          every(
            'stopp?|target|ziel|loss|take[- ]profit|put|set|setz\\p{L}*|leg\\p{L}*|place|move|zieh\\p{L}*|pack\\p{L}*|stick|fest|add|slap|festleg\\p{L}*|gib|give|below|above|unter|über|entry|protective',
          ),
        ),
      };
    },
  },
  margin: Wish = {
    takes: DOLLARS,
    read(clause, trade, _, spoken) {
      const m = DOLLARS.exec(clause)!,
        rest = clause.replace(m[0], ' '),
        n = (m.groups!['a'] ?? m.groups!['b'])!.trim(),
        off = every('take|nimm|zieh\\p{L}*|hol\\p{L}*|pull|draw|withdraw|remove|raus|out|off|aus|zurück|back|from'),
        on = every(
          'add|leg\\p{L}*|pack\\p{L}*|top|put|boost|erhöh\\p{L}*|increase|nach|dazu|drauf|rein|onto|throw|give|gib|schieb\\p{L}*|rüber|steck\\p{L}*|raise',
        ),
        [out, into] = [off, on].map((x) => rest.match(x) !== null);
      if (out === into || !spoken) return null;
      return {
        line: out ? `remove $${n} margin from ${trade}` : `add $${n} margin to ${trade}`,
        rest: without(rest, every(MARGIN.source), off, on),
      };
    },
  },
  coins: Wish = {
    takes: /(?<!\p{L})(?:sell|unload|offload|dump|cash|verkauf\p{L}*|stoß|stoss)(?!\p{L})/iu,
    read(clause, _, name) {
      const m = re(NUMBER).exec(without(clause, every('an?|ein')));
      if (!m || !/(?<!\p{L})(?:coins?|münzen|spot|bestand)(?!\p{L})/iu.test(clause)) return null;
      return {
        line: `sell ${m[0].trim()} of my ${name} coins`,
        rest: without(
          clause.replace(m[0], ' '),
          every('sell|unload|offload|dump|cash|out|verkauf\\p{L}*|stoß|stoss|ab|coins?|münzen|spot|bestand|actual|real|echten?'),
        ),
      };
    },
  };
const ALL = [alert, lever, noEnd, end, margin, coins];

export function wishes(sentence: string): string {
  if (/\?\s*$/.test(sentence) || sentence.length > 300) return sentence;
  const about = /^[^:]{3,60}: /u.exec(sentence)?.[0],
    lead = about && names(about).length === 1 && !/\d/.test(about) ? about : '',
    parts = sentence
      .slice(lead.length)
      .replace(/[\s.!]+$/u, '')
      .split(SPLIT)
      .map((x) => x.trim())
      .filter((x) => x.length > 0);
  if (parts.length < 2 || parts.length > 4) return sentence;
  const way = (name: string): string => {
    const m = patterned(
      `(?<![\\p{L}\\d])${name}[- ](long|short)|(?:my|mein\\p{L}*|the|de[nmr]) (?:leveraged |running )?(long|short)(?!\\p{L})`,
      'iu',
    ).exec(sentence);
    return `my ${name} ${(m?.[1] ?? m?.[2])?.toLowerCase() ?? 'trade'}`;
  };
  // "A 3 percent stop and a 15 percent target on my Nvidia long": the one trade that is named, after them all.
  const whole = names(sentence),
    last =
      whole.length === 1 && patterned(`(?<!\\p{L})(?:my|mein\\p{L}*) (?:[\\p{L}]+ )?${whole[0]!}(?!\\p{L})`, 'iu').test(parts.at(-1)!)
        ? whole[0]!
        : null;
  let name = names(lead)[0] ?? last,
    spoken = lead !== '' && MARGIN.test(sentence);
  const lines: string[] = [];
  for (const part of parts) {
    const own = names(part),
      wish = ALL.find((x) => x.takes.test(part));
    if (new Set(own.map((x) => x.toLowerCase())).size > 1 || !wish) return sentence;
    if (own.length && wish !== alert) name = own[0]!;
    if (!name && wish !== alert) return sentence;
    // "… and 90 on Gold": margin again, where margin was spoken of just before.
    spoken ||= MARGIN.test(part);
    const got = wish.read(part, name ? way(name) : '', name ?? '', spoken);
    if (!got) return sentence;
    const left = got.rest.replace(re(NAMES, 'giu'), ' ').match(/[\p{L}\d%$][\p{L}\d%$’']*/gu) ?? [];
    if (!left.every((x) => FILL.test(x))) return sentence;
    lines.push(got.line);
  }
  return lines.join(', ').replace(/, (?=[^,]*$)/u, ' and ');
}
