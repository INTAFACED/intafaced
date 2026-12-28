/**
 * Short forms, the way people type to a machine: "BTC long: -$14 sl, +$36 tp", "SOL long margin -$250", "spot LTC 2 coins sold -> spot SUI", "DOGE short
 * flip", "bracket my hype: 63 and 85". Each is put in whole words, and the word that means something always stays.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';

export type Groups = Readonly<Record<string, string | undefined>>;
export type Way = readonly [said: RegExp, put: (g: Groups, all: string) => string];
export const way = (body: string, put: Way[1], flags = 'iu'): Way => [new RegExp(body, flags), put];
/** Each way in its turn, on what the one before it left. */
export const ways = (of: readonly Way[], sentence: string): string =>
  of.reduce((s, [said, put]) => s.replace(said, (...found) => put(found.at(-1) as Groups, found[0] as string)), sentence);

export const X = `(?<x>${NAMES})s?`,
  END = '[\\s.!]*$',
  START = '^(?:(?:hey|hi|so|ok|okay|yo|ja|yes|please|bitte|now|also|und|and|then|dann|just|can you|could you|könntest du|kannst du)[, ]+)*',
  REAL = '(?:real |actual |spot |physical |echte\\p{L}* |own )?',
  COIN = '(?:[- ](?:coins?|münzen|tokens?))?',
  KIND = '(?:long|short|trade|position|bet|wette)',
  MONEY = `(?:\\$ ?)?${NUMBER}(?: ?(?:\\$|dollars?|bucks|usdc?))?`,
  MARGIN = '(?:margin|sicherheit|collateral)';
const PER = '(?:%|percent|prozent)',
  FIG = '\\d+(?:[.,]\\d+)?',
  ARROW = '(?:->|→|=>)',
  ends = (k: string | undefined): string => (/^s/iu.test(k ?? '') ? 'stop' : 'target'),
  more = (h: string | undefined): boolean => /^(?:up|hoch|rauf|plus|\+)$/iu.test(h ?? '');

export const TELEGRAM: readonly Way[] = [
  // "+$60 margin SOL", "-$40 margin on BTC".
  way(
    `${START}(?<h>[-–−+]) ?(?<n>${MONEY}) (?:of )?${MARGIN} (?:on |to |from |for |bei |auf |für )?(?:my |mein\\p{L}* )?${X}(?: ${KIND})?${END}`,
    (g) => `${more(g['h']) ? 'add' : 'remove'} ${g['n']!.trim()} margin ${more(g['h']) ? 'to' : 'from'} my ${g['x']!} trade`,
  ),
  // "BTC long 10x -> 5x": from the leverage it has to another.
  way(
    `${START}${X}(?: (?<k>${KIND}))?:? \\d+ ?x ?(?:${ARROW}|to|auf) ?(?<n>\\d+) ?x${END}`,
    (g) => `set the leverage on my ${g['x']!} ${g['k'] ?? 'trade'} to ${g['n']!}x`,
  ),
  // "BTC long: trim 0.001 coins".
  way(
    `^(?<lead>(?:my |mein\\p{L}* )?(?<x>${NAMES})[- ](?<k>long|short|trade): )(?<v>trim|cut|reduce|sell|close|shave|reduzier\\p{L}*|verkauf\\p{L}*) (?<n>${NUMBER})(?: (?:coins?|units?|shares?|münzen|stück|aktien?))?(?: off)?(?= ?(?:[,;.]|$| and | und ))`,
    (g) => `${g['lead']!}${g['v']!} ${g['n']!.trim()} of my ${g['x']!} ${g['k']!}`,
  ),
  way(
    `(?<!\\p{L})(?<x>${NAMES})[- ](?<k>long|short|trade)[: ]+${MARGIN} (?<h>[-–−+]|plus|minus) ?\\$ ?(?<n>\\d[\\d.,]*\\d|\\d)`,
    (g) => `${more(g['h']) ? 'add' : 'remove'} $${g['n']!} margin ${more(g['h']) ? 'to' : 'from'} my ${g['x']!} ${g['k']!}`,
    'giu',
  ),
  // "SOL long margin -$250".
  way(
    `(?<!\\p{L})${MARGIN} (?<h>[-–−+]|plus|minus) ?\\$ ?(?<n>\\d[\\d.,]*\\d|\\d)`,
    (g) => `${more(g['h']) ? 'add' : 'remove'} $${g['n']!} margin`,
    'giu',
  ),
  way(`(?<!\\p{L})plus (?<n>${MONEY}) ${MARGIN}(?!\\p{L})`, (g) => `add ${g['n']!.trim()} margin`, 'giu'),
  // "-$14 sl, +$36 tp".
  way(
    '(?<![\\p{L}\\d])[-–−] ?\\$ ?(?<n>\\d[\\d.,]*\\d|\\d) (?:sl|stopp?(?:[- ]?loss)?)(?!\\p{L})',
    (g) => `stop at a loss of ${g['n']!} dollars`,
    'giu',
  ),
  way(
    '(?<![\\p{L}\\d])\\+ ?\\$ ?(?<n>\\d[\\d.,]*\\d|\\d) (?:tp|target|take[- ]?profit|ziel)(?!\\p{L})',
    (g) => `target at a profit of ${g['n']!} dollars`,
    'giu',
  ),
  // "25% margin stop", "plus 40 Prozent Margin als Ziel".
  way(
    `(?<![\\p{L}\\d.,])(?:[-–−+] ?|plus |minus )?(?<n>${FIG}) ?${PER} (?:margin|marge)(?:[- ]| als )(?<k>sl|stopp?(?:[- ]?loss)?|tp|target|take[- ]?profit|ziel)(?!\\p{L})`,
    (g) => `${ends(g['k'])} at ${g['n']!}% of margin`,
    'giu',
  ),
  way('(?<![\\p{L}\\d.,$])(?<p>\\d[\\d.,]*\\d|\\d) (?<k>sl|tp)(?!\\p{L}| ?\\$?\\d)', (g) => `${ends(g['k'])} ${g['p']!}`, 'giu'),
  way('(?<!\\p{L})lev(?= \\d)', () => 'leverage', 'giu'),
  // "Spot SOL 6 coins sold": the deed at the end.
  way(
    `${START}(?:spot |real |echte )${X}[: ]+(?:all )?(?<n>${NUMBER})(?: coins?)? (?:sold|verkauft)(?: now| jetzt)?(?= ?(?:${ARROW}|[.,]|$| and | und ))`,
    (g) => `sell ${g['n']!.trim()} of my ${g['x']!} coins`,
  ),
  way(
    `(?<=(?:sell|sold|verkauf|half|close|halbier)[^,;.!?]*) ?${ARROW} ?(?:(?<p>50 ?%|half|halb) (?:into|in) )?(?<r>${REAL})${X}(?<k>${COIN})${END}`,
    (g) => ` and put ${g['p'] ? 'half of ' : ''}the proceeds into ${g['r'] ?? ''}${g['x']!}${g['k'] ?? ''}`,
  ),
  way(`(?<=(?:order|buy|sell|bid|long|short)) ?${ARROW} ?(?=\\$?\\d)`, () => ' to ', 'giu'),
  // "DOGE short flip", "BTC-Long drehen auf Short, Hebel 3x": first its leverage, then the other way.
  way(
    `${START}(?<x>${NAMES})[- ](?<k>long|short)[:,]? (?:flip(?:ped)?|reversed?|drehen|umdrehen|gedreht)(?: ?(?:${ARROW} ?|auf |to |into )?(?:an? |einen )?(?<t>long|short))?(?:[,;] ?(?:(?:leverage|lev|hebel|mit|at) )?(?<l>\\d+)x(?: (?:leverage|hebel))?)?(?:[,;] ?(?:no stop|ohne stopp?|kein stopp?))?${END}`,
    (g, all) =>
      g['t']?.toLowerCase() === g['k']!.toLowerCase()
        ? all
        : `${g['l'] ? `set the leverage of my ${g['x']!} ${g['k']!} to ${g['l']}x and ` : ''}flip my ${g['x']!} ${g['k']!}`,
  ),
  // "Free up 75 dollars of margin from Nvidia", "ether trade margin down by 50".
  way(`(?<!\\p{L})free up (?=${MONEY} (?:of )?${MARGIN})`, () => 'remove ', 'giu'),
  way(
    `${START}(?:my |the |mein\\p{L}* )?${X}[- ](?:long|short|trade)[- ]${MARGIN} (?<h>down|up|runter|hoch|rauf) (?:by|um) (?:\\$ ?)?(?<n>${NUMBER})(?: ?(?:\\$|dollars?|bucks))?${END}`,
    (g) => `${more(g['h']) ? 'add' : 'remove'} ${g['n']!.trim()} dollars of margin ${more(g['h']) ? 'to' : 'from'} my ${g['x']!} trade`,
  ),
  // "Pull me out at a 30 percent margin loss".
  way(
    `(?:at|bei) (?:a |einem )?(?<n>${FIG}) ?${PER}[- ]margin[- ](?:loss|verlust)(?!\\p{L})`,
    (g) => `if I lose ${g['n']!}% of my margin`,
    'giu',
  ),
  // Bets on up and on down.
  way('(?<!\\p{L})(?:aufwärts|long|bullen)[- ]?wette(?<n>n?)(?!\\p{L})', (g) => (g['n'] ? 'Longs' : 'Long'), 'giu'),
  way('(?<!\\p{L})(?:abwärts|short|bären)[- ]?wette(?<n>n?)(?!\\p{L})', (g) => (g['n'] ? 'Shorts' : 'Short'), 'giu'),
  way('(?<!\\p{L})long[- ]?(?:seite|side)(?!\\p{L})', () => 'Longs', 'giu'),
  way('(?<!\\p{L})short[- ]?(?:seite|side)(?!\\p{L})', () => 'Shorts', 'giu'),
  // "Remove the stop and set a target at 1,450 instead": both are said, and "instead" adds nothing.
  way(
    '(?<=(?:remove|cancel|delete|take off|streich|lösch|entfern)[^.;!?]{4,60}(?:and|und) (?:set|put|setz|add|leg)[^.;!?]{4,60}) (?:instead|stattdessen)(?=[\\s.!]*$)',
    () => '',
  ),
  // "I said sell the link", "do me a favour and cancel it".
  way(
    '^(?:(?:like )?i said|ich sagte|ich hab gesagt|do me a favou?r(?: and|,|:)|tu mir (?:den|einen) gefallen(?: und|,|:)) (?=\\p{L})',
    () => '',
  ),
  // "Close Bitcoin, but not until 55 grand", "at 50 or lower".
  way(
    '(?<=(?:close|sell|schließ|verkauf)[^,.;]{4,40}),? (?:but |aber )?(?:not until|not before|erst bei|erst ab|nicht vor|not under|nicht unter) (?:it(?:[’\\x27]s| is) (?:at )?)?(?=\\$?\\d)',
    () => ' at ',
  ),
  way(
    '(?<=(?:buy|bid|kauf|long)[^.;!?]{0,60}(?:at|bei|for|für) \\$?\\d[\\d.,]*) (?:or (?:lower|less|better|below|under)|oder (?:weniger|tiefer|drunter|besser|billiger))(?!\\p{L})',
    () => '',
    'giu',
  ),
  // "Außer Solana will ich keinen Trade behalten".
  way(
    `^(?:außer|ausser|bis auf|except(?: for)?|apart from) (?<x>${NAMES}) (?:will|möchte|want) ?(?:ich |i )?(?:keinen|kein|no|to keep no) (?:trades?|positions?)(?: (?:mehr|behalten|haben|halten|open))*${END}`,
    (g) => `close everything except my ${g['x']!} trade`,
  ),
  // "Bracket my hype: 63 and 85".
  way(
    `${START}(?:bracket|klammer|box in) (?:my |mein\\p{L}* |the )?${X}(?:[- ](?<k>${KIND}))?[:,]? (?:at |between |zwischen |mit |with )?\\$?(?<a>\\d[\\d.,]*\\d|\\d) (?:and|und|&|/) \\$?(?<b>\\d[\\d.,]*\\d|\\d)${END}`,
    (g) =>
      `my ${g['x']!} ${g['k'] ?? 'trade'}: stop at ${/short/iu.test(g['k'] ?? '') ? g['b']! : g['a']!}, target at ${/short/iu.test(g['k'] ?? '') ? g['a']! : g['b']!}`,
  ),
];
