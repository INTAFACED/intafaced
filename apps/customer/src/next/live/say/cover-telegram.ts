/**
 * Short forms, the way people type to a machine: "BTC long: -$14 sl, +$36 tp", "SOL long margin -$250", "spot LTC 2 coins sold -> spot SUI", "DOGE short
 * flip", "bracket my hype: 63 and 85". Each is put in whole words, and the word that means something always stays.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { fits, patterned, small } from './patterns';

export type Groups = Readonly<Record<string, string | undefined>>;
/** `quick`: the same in small letters. Where that doesn't fit, nothing does. */
export type Way = readonly [said: RegExp, put: (g: Groups, all: string) => string, quick: RegExp | null];
export const way = (body: string, put: Way[1], flags = 'iu'): Way => {
  const said = new RegExp(body, flags);
  return [said, put, small(said)];
};
/** Each way in its turn, on what the one before it left. */
export const ways = (of: readonly Way[], sentence: string): string => {
  let now = sentence,
    low = now.toLowerCase();
  for (const [said, put, quick] of of) {
    if (quick && low.length === now.length && !fits(quick, low)) continue;
    now = now.replace(said, (...found) => put(found.at(-1) as Groups, found[0] as string));
    low = now.toLowerCase();
  }
  return now;
};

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
  // "…, dear", "…, Schatz": said to somebody.
  way(
    '(?<=\\p{L}{2,}),? (?:my )?(?:dear|love|darling|sweetie|honey|mate|buddy|pal|bro|dude|boss|chief|coach|schatz|liebes|alter|digga|kumpel)[\\s.!]*$',
    () => '',
  ),
  // "Beende doch bitte meinen Bitcoin-Trade": small words behind the verb.
  way(
    '(?<=(?:^|[,.:;] ?)(?:(?:bitte|ok|ja|und|dann|jetzt) )*(?:beend|schließ|schliess|verkauf|kauf|mach|hol|nimm|setz|leg|stell|zieh|streich|lösch|stornier|reduzier|halbier|dreh|zeig)(?:e|en)? )(?:(?:doch|bitte|mal|eben|kurz|einfach|schnell) )+(?=(?:mir |uns )?(?:mein|die |den |das |alle |für |ein|\\d|\\$))',
    () => '',
  ),
  way('(?<=(?:position|trade|bet) )(?:of|on) (?=(?:crude|oil)(?!\\p{L}))', () => 'in '),
  way('(?<=(?:like|want|need) to )hold (?=(?:an? )?(?:long|short) (?:position|trade))', () => 'open '),
  way(`(?<!\\p{L})both (?:of )?(?:my |the )?(?<x>${NAMES})s(?=[\\s.!]*$)`, (g) => `both my ${g['x']!} things`),
  way('(?<!\\p{L})(?:best|top|strongest) performer(?<s>s)?(?!\\p{L})', (g) => `biggest winner${g['s'] ?? ''}`),
  way('(?<!\\p{L})(?:worst|weakest) performer(?<s>s)?(?!\\p{L})', (g) => `biggest loser${g['s'] ?? ''}`),
  // "Den Rest, das freie Geld, komplett in Gold".
  way(
    '^(?:den |the )?rest, (?:das|mein|the|my) (?:freie[s]?|free) (?:geld|cash|money),? (?:komplett |ganz |all |alles )?',
    () => 'mein ganzes freies Geld ',
  ),
  // "A last lift, close …": the last of something else.
  way(
    '^(?:just )?(?:a|one|ein(?:e|en)?|noch ein(?:e|en)?) (?:last|final|letzte[rnms]?) (?!trades?|positions?|orders?|longs?|shorts?|bets?|one)\\p{L}+[,:] (?=\\p{L})',
    () => '',
  ),
  // "Close whatever is profitable": all of those, and never only one of them.
  way(
    '(?<!\\p{L})(?:whatever|everything|anything|whichever ones?|all|any)(?: (?:trades?|one|ones|positions?))?(?: (?:that|which))?(?:[’\\x27]?s| is| are)(?: (?:currently|still|now|actually))? (?:(?<w>profitable|in (?:the )?(?:profit|green|plus|black)|green|winning|making money)|(?<l>unprofitable|in (?:the )?(?:loss|red|minus)|red|losing(?: money)?|under ?water))(?!\\p{L})',
    (g) => `all my ${g['w'] ? 'winning' : 'losing'} trades`,
  ),
  way(
    `^(?:(?:please|bitte|just)[, ]+)*(?:close|exit|shut|dump) (?:my |the )?(?<k>longs|shorts) only${END}`,
    (g) => `close all my ${g['k']!}`,
  ),
  // "Nur Gold und Nvidia sollen offen bleiben, Rest zu".
  way(
    `^(?:nur|only|just) (?<a>${NAMES}(?:(?:, | und | and | & )${NAMES}){0,3}) (?:sollen?|dürfen|darf|should|can|may) (?:offen )?(?:bleiben|stay|remain)(?: open)?,? (?:und |and )?(?:(?:der |the )?rest|(?:alles|everything) (?:andere|else))(?: (?:kommt|can|soll|should))? (?:zu|weg|raus|close|closed|out|go|gets closed)${END}`,
    (g) => `close all my trades except ${g['a']!}`,
  ),
  // "Vom Ripple verkauf ich 400": of what they have.
  way(
    `^(?:vom|von (?:den|meinen|meinem)) (?<x>${NAMES})(?:[- ](?:coins?|münzen|bestand))? (?:verkauf(?:e)?|geb(?:e)?) ich (?<n>\\d[\\d.,]*\\d|\\d)(?: (?:stück|ab|her))*(?:, (?:mach das|bitte|danke))?${END}`,
    (g) => `verkaufe ${g['n']!} von meinen ${g['x']!} coins`,
  ),
  // "Hiermit widerrufe ich den Kaufauftrag über Bitcoin", "no more XRP short order", "den 30er LINK-Kauf canceln wir".
  way(
    `^(?:hiermit )?(?:widerrufe|storniere|streiche|kündige) ich (?:hiermit )?(?:den|meinen) (?:kauf|verkaufs?)?-?(?:auftrag|order) (?:über|für|auf|von|zu) (?<x>${NAMES})${END}`,
    (g) => `cancel my ${g['x']!} order`,
  ),
  way(
    `^(?:in other words,? |so,? |ok,? )*(?:no more|i don[’\\x27]?t want (?:the|that|my)|kein(?:en)?) (?<x>${NAMES})(?:[- ](?:long|short|buy|sell|kauf|verkauf))?[- ](?:order|auftrag)(?: (?:anymore|any more|mehr))?${END}`,
    (g) => `cancel my ${g['x']!} order`,
  ),
  way(
    `^(?:den|the|my|meinen) (?<p>\\d[\\d.,]*)(?:er)? (?<x>${NAMES})[- ](?:kauf|verkauf|buy|sell|bid|order|auftrag) (?:canceln|stornieren|streichen|löschen) wir${END}`,
    (g) => `cancel my ${g['x']!} order at ${g['p']!}`,
  ),
  // "Raise the leverage of my Bitcoin long": to how much is asked.
  way(
    `^(?:(?:please|bitte)[, ]+)*(?:raise|increase|lower|reduce|change|up|bump|cut|erhöh|senk|änder)(?:e|en)? (?:the |my |den |meinen )?(?:leverage|lev|hebel) (?:of|on|for|von|bei|beim|vom) (?:my |the |mein\\p{L}* |dem )?${X}(?:[- ](?<k>${KIND}))?${END}`,
    (g) => `change the leverage on my ${g['x']!} trade`,
  ),
  way(`(?<!\\p{L})(?:some|a bit of|a little)(?: more)? (?=${MARGIN}(?!\\p{L}))`, () => 'etwas ', 'giu'),
  // "Gib mir meine offenen Trades aus": to be read, and nothing is given away.
  way(
    '^(?:bitte )?(?:gib|geb|druck|spuck|liste?|zähl)(?:e|en)? (?:mir |uns )?(?:bitte |mal )*(?<x>(?:alle |meine |die |sämtliche )+[^.;!?\\d]{0,40}?(?:orders?|aufträge|trades?|positionen|coins?|münzen)) (?:aus|auf)[?.! ]*$',
    (g) => `Zeig mir ${g['x']!}`,
  ),
  // "That hype sale I had lined up, call it off", "the Tesla order can go".
  way(
    `^(?:(?:please|bitte|ok|hey)[, ]+)*(?:the|that|my|die|der|den|mein\\p{L}*) ${X}[- ](?:sale|sell|buy|purchase|bid|order|offer|auftrag|verkauf|kauf|verkaufs(?:order|auftrag)|kauf(?:order|auftrag))(?:,? (?:(?:that |which )?(?:i[’\\x27]?(?:ve|d)?|i have|i had|is|die|der) [^,;.!?\\d]{2,30}?))?,? (?:(?:call|cancel|scrap|kill|drop|forget|pull) (?:it|that)(?: off)?|(?:kann|soll|darf|can|should|may) (?:raus|weg|go|be cancelled|gestrichen werden|gelöscht werden)|(?:brauch|brauche|will) ich nicht(?: mehr)?)(?:, (?:ich|i) [^,;.!?\\d]{3,40})?${END}`,
    (g) => `cancel my ${g['x']!} order`,
  ),
  // "Lower that Tesla buy to 352": the one that waits.
  way(
    `^(?:(?:please|bitte|ok|hey)[, ]+)*(?:lower|raise|move|drop|bump|shift|lift|push|change|adjust)(?: up| down)? (?:the|that|my) ${X}[- ](?:sale|sell|buy|purchase|bid|offer)(?: up| down)? (?:to|at) (?<p>\\$?\\d[\\d.,]*\\d|\\$?\\d)${END}`,
    (g) => `move my ${g['x']!} order to ${g['p']!}`,
  ),
  // "Vom Solana-Einsatz will ich hundert Dollar wiederhaben".
  way(
    `^(?:(?:von|aus) (?:meinem|dem)|vom|aus dem) ${X}[- ]?(?:einsatz|margin|sicherheit) (?:will|möchte|hätte|brauche?) (?:ich )?(?:gern(?:e)? )?(?<n>${MONEY}) (?:wiederhaben|zurück(?:haben)?|wieder(?: haben)?|raus(?:haben)?|frei)${END}`,
    (g) => `remove ${g['n']!.trim()} margin from my ${g['x']!} trade`,
  ),
  // "Der Trade darf erst bei 58.000 schließen".
  way(
    '^(?:der|mein) (?:(?<x>[\\p{L}]+)[- ])?trade (?:darf|soll|sollte) (?:erst )?bei (?<p>\\$?\\d[\\d.,]*) (?:schließen|zu|zumachen|geschlossen werden|raus|dicht)[\\s.!]*$',
    (g) => `schließ den ${g['x'] ? `${g['x']}-` : ''}Trade bei ${g['p']!}`,
  ),
  // "Stopp für alle drei Shorts auf Einstand".
  way(
    '^(?:den |die |bitte |the )*stopp?s? (?:für|von|bei|on|of|for) (?:all(?:e|en)? |meinen? |my |the |of )*(?:(?:two|three|four|five|zwei|drei|vier|fünf|beiden?) )?(?<k>shorts|longs|trades) (?:auf|to|at|zum) (?:einstand|einstieg|entry|break ?even)[\\s.!]*$',
    (g) => `move the stops of all my ${g['k']!} to entry`,
  ),
  // "Get me completely out of my Ether", "chuck $500 straight into real Avalanche coins".
  way('(?<=get me )(?:completely|entirely|fully|totally|all the way|the hell) (?=out)', () => '', 'iu'),
  way('(?<=\\d(?: ?(?:dollars?|bucks|\\$))? )(?:straight|directly|direkt|right) (?=(?:into|in|auf) )', () => '', 'giu'),
  // "Pick up a little spot Litecoin for me": how much is asked.
  way(
    `^(?:(?:please|bitte)[, ]+)*(?:pick up|grab|get me|scoop up|snag|buy me) (?:a (?:little|bit of|tad of)|some|a few) (?<r>${REAL})${X}(?<k>${COIN})(?: (?:for me|please))*${END}`,
    (g) => `buy some ${g['r'] ?? ''}${g['x']!}${g['k'] ?? ''}`,
  ),
  // "Leave a limit buy for $70 of real Solana coins": at which price, is asked.
  way(
    `^(?:(?:please|bitte)[, ]+)*(?:leave|put|set|place|rest|post)(?: in| up)? (?:a |an )?limit buy (?:for|of) (?=(?:\\$ ?)?\\d)`,
    () => 'place a limit buy order for ',
  ),
  // "Don't let the trade cost me more than 25 dollars".
  way(
    `^(?:please )?(?:don[’\\x27]?t|do not|never) let (?:the |that |my )?(?<x>${NAMES}[- ])?(?:trade|long|short|bet|position|it) (?:cost|lose) (?:me )?(?:more than|over) (?<n>${MONEY})${END}`,
    (g) => `stop my ${g['x'] ?? ''}trade at a loss of ${g['n']!.trim()}`,
  ),
  // "Cut my Doge short if it loses $28, or ring the bell at +$68 profit".
  way(
    `(?<!\\p{L})(?:if it loses|(?:exiting|exit|getting out|closing|cutting(?: it)?|cut(?: it)?|bailing|out) at (?:[-–−]|minus) ?\\$?) ?\\$?(?<a>${FIG})(?: ?(?:\\$|dollars?|bucks))?,? (?:or|and) (?:cashing out|cash out|cash in|cashing in|ring the bell|ringing the bell|taking it|take it|taking profit|take profit|booking it|booking profit|book it|bank it|banking it) (?:at|on) (?:\\+|plus|a) ?\\$?(?<b>${FIG})(?: ?(?:\\$|dollars?|bucks))?(?: (?:of )?(?:profit|gain|up))?`,
    (g) => `, stop at a loss of ${g['a']!} dollars, target at a profit of ${g['b']!} dollars`,
  ),
  way(
    `^(?:cut|close|exit|shut) (?<m>(?:my |the )?(?:${NAMES})[- ](?:long|short|trade)) (?=, stop at a loss of \\d[\\d.,]* dollars, target at a profit of \\d)`,
    (g) => `${g['m']!}`,
  ),
  // "Mach den Gold-Short platt".
  way(
    `(?<!\\p{L})mach(?:e|en)? (?<m>(?:mein\\p{L}*|den|die|das) )(?<x>${NAMES})[- ](?<k>long|short|trade|position|wette)(?: (?:sofort|jetzt|bitte|mal|ganz|komplett|endlich|gleich))* (?:platt|dicht|kaputt|fertig)(?!\\p{L})`,
    (g) => `schließ ${g['m']!}${g['x']!}-${g['k']!}`,
  ),
  // "Nimm den Stopp bei meinem Ether-Short runter": away with it, where no price is said.
  way(
    `^(?:bitte )?(?:nimm|mach|hau|take)(?:e|en)? (?:den |the |my |meinen )?(?<w>stopp?|target|ziel) (?:bei|von|vom|beim|auf|off|from|on|an) (?:mein\\p{L}* |dem |my |the )?${X}(?:[- ](?<k>${KIND}))? (?:runter|raus|weg|ab|down|off|out|away)${END}`,
    (g) => `remove the ${ends(g['w'])} from my ${g['x']!} ${g['k'] ?? 'trade'}`,
  ),
  // "Pay for spot Near with whatever comes out".
  way(
    `(?<=(?:close|sell|exit|dump|shut|schließ|verkauf)[^;:!?]{3,80}(?:,|and|und|then|dann) )pay for (?<r>${REAL})${X}(?<k>${COIN}) with (?:whatever|what|the (?:proceeds|money|cash|payout)|it|that)(?: (?:comes|came|gets|you get) (?:out|back|in|for it))?${END}`,
    (g) => `buy ${g['r'] || 'real '}${g['x']!}${g['k'] || ' coins'} with the proceeds`,
  ),
  // "0,01 meiner echten Bitcoins verkaufen und direkt Spot-Ada holen".
  way(
    `^(?:(?:geht das|geht es|wäre es möglich|ist es möglich|könnten wir|können wir|lass uns|wollen wir)(?:, (?:dass|wenn) wir)?,? )?(?<n>${NUMBER}) (?:of my|(?:von )?meiner|von meinen) ${REAL}${X}(?<c>${COIN}) (?:verkaufen|sellen|sell|loswerden) (?:und|and) (?:(?:direkt|gleich|dann|sofort|damit|dafür) )*(?<r>(?:spot|echte|real|reale)[- ])${X.replace('?<x>', '?<y>')}(?<d>${COIN}) (?:holen|kaufen|buyen|besorgen|nehmen)[\\s.!?]*$`,
    (g) => `sell ${g['n']!.trim()} of my ${g['x']!} coins and put the proceeds into real ${g['y']!} coins`,
  ),
  // "Half meinen BTC trade und …", "…, both at the same time".
  way(
    '^(?:(?:bitte|please|just|jetzt) )*half (?=(?:my|mein\\p{L}*|the|den) (?:\\p{L}+[- ]){1,2}(?:long|short|trade|position|coins?|münzen)(?: (?:and|und) |[\\s.!,;]|$)(?!.*(?<!\\p{L})(?:sell|close|verkauf\\p{L}*|schließ\\p{L}*) (?:it|them|ihn|sie|es)(?!\\p{L})))',
    () => 'close half of ',
  ),
  way(
    '(?<=(?:and|und) [^,;]{6,80}?),? (?:gleichzeitig|zur gleichen zeit|at the same time|at once|simultaneously|in one go|auf einmal|in einem rutsch)[\\s.!]*$',
    () => '',
  ),
  way(
    `(?<![\\p{L}\\d.,$])(?<n>${NUMBER}) (?:von )?meiner (?:spot|echten|real|realen)[- ]${X}(?:[- ](?:coins?|münzen))?(?![\\p{L}\\d]|[- ](?:long|short|trade))`,
    (g) => `${g['n']!.trim()} of my ${g['x']!} coins`,
    'giu',
  ),
  // "Leg 90 Dollar Margin auf Nvidia, 90 Dollar auf Doge und …".
  way(
    `^(?:(?:please|bitte) )?(?:leg|put|add|pack|throw|stick)(?:e|en)? (?<n>${MONEY}) (?:of )?${MARGIN} (?:on ?to|to|on|into|in|auf|zu) (?:my |the |mein\\p{L}* |den )?${X}(?:[- ](?<k>${KIND}))?, (?<m>${MONEY}) (?:(?:of )?${MARGIN} )?(?:on ?to|to|on|into|in|auf|zu) (?:my |the |mein\\p{L}* |den )?(?<y>${NAMES})(?:[- ](?<l>${KIND}))?(?=,? (?:and|und) |${END})`,
    (g) =>
      `add ${g['n']!.trim()} margin to my ${g['x']!} ${g['k'] ?? 'trade'}, add ${g['m']!.trim()} margin to my ${g['y']!} ${g['l'] ?? 'trade'}`,
  ),
  // "Step one: … step two: …".
  way('(?:^|(?<=[;.,] ?))(?:step|schritt) (?:one|two|three|four|eins|zwei|drei|vier|\\d)[:,] ?', () => '', 'giu'),
  way('^(?:one after the other|one by one|einer nach dem anderen|eins nach dem anderen|der reihe nach): ', () => ''),
  // "…, can't stand it any more", "hab keinen Bock mehr drauf": why it goes.
  way(
    '(?<=(?:close|sell|cancel|bin|scrap|kill|exit|shut|dump|flat|platt|dicht|raus|weg|zu|schließ|verkauf|lösch|stornier|streich)[^;.!?]{0,60}?)(?:,|[.;] ?| ?[–—]| -) ?(?:(?:ich |i )?(?:(?:kann|can[’\\x27]?t|cannot) (?:das ding |es |ihn |sie |den |it |this |that )?(?:nicht mehr sehen|stand (?:it|the sight of it)(?: any ?more)?|look at it any ?more)|(?:hab|habe) (?:echt |wirklich )?(?:keinen bock|keine lust|genug|die nase voll)(?: mehr)?(?: (?:drauf|davon))?|not interested(?: any ?more)?|(?:i[’\\x27]ve |i have )?(?:gone (?:completely |totally )?off it|had enough(?: of it)?)|(?:i[’\\x27]m )?(?:sick|tired|done|fed up) (?:of|with) it|reicht mir|nervt(?: nur)?))[\\s.!]*$',
    () => '',
  ),
  // "Ich steuer das selbst", "I'll watch it myself".
  way(
    '(?:,|[.;] ?| ?[–—]| -) ?(?:ich (?:steuer|steuere|regel|regle|mach|mache|überwach|überwache) (?:das|es|den|ihn) (?:lieber )?selbst|i[’\\x27]ll (?:watch|manage|handle|steer|do) (?:it|this|that) myself)[\\s.!]*$',
    () => '',
  ),
  // "Take 75 margin from the Sol short and shift it to Tesla", "draw $110 margin out of Eth, draw $190 out of Sol".
  way(
    `(?<![\\p{L}\\d])(?:pull|draw|yank|get|take|withdraw|free|hol|zieh|nimm|hole|ziehe|nehme|strip|suck|skim|extract|claw)(?: back| mir)? (?<n>${MONEY}) (?:of )?${MARGIN} (?:back )?(?:out of|from|off|aus|von|vom|raus aus) (?:my |the |mein\\p{L}* |dem |der )?${X}(?:[- ](?<k>${KIND}))?(?: (?:raus|heraus|ab|zurück|back|out))? (?:and|und),? (?:then |dann )?(?:transfer|shift|move|put|add|throw|pack|steck|schieb|leg|transferier|send|stick)(?:e|en)? (?:it|es|them|die|das|sie|that|this)(?: (?:all|direkt|straight|over))? (?:on ?to|to|into|over to|in|auf|zu|zum|in den|behind) (?:my |the |mein\\p{L}* |den |dem )?(?<y>${NAMES})(?:[- ](?<l>${KIND}))?(?: (?:rüber|drauf|rein|über))?${END}`,
    (g) =>
      `remove ${g['n']!.trim()} margin from my ${g['x']!} ${g['k'] ?? 'trade'} and add ${g['n']!.trim()} margin to my ${g['y']!} ${g['l'] ?? 'trade'}`,
  ),
  way(
    `(?<![\\p{L}\\d])(?:(?:please|bitte) )?(?:pull|draw|yank|take|withdraw|free|hol|zieh|nimm|hole|ziehe|nehme|strip|suck|skim|extract|claw|schöpf)(?: back| mir)? (?<n>${MONEY}) (?:of )?${MARGIN} (?:back )?(?:out of|from|off|aus|von|vom|raus aus) (?:my |the |mein\\p{L}* |dem |der )?${X}(?:[- ](?<k>${KIND}))?(?: (?:raus|heraus|ab|zurück|back|out|zu nehmen|zu holen))?(?= ?(?:[,;.!]|$| and | und ))`,
    (g) => `remove ${g['n']!.trim()} margin from my ${g['x']!} ${g['k'] ?? 'trade'}`,
    'giu',
  ),
  way(
    `(?<=^remove [^,;]{0,20} margin from my [^,;]{2,30}, )(?:pull|draw|yank|take|withdraw|hol|zieh|nimm) (?<n>${MONEY}) (?:out of|from|aus|von) (?:my |the |mein\\p{L}* |dem )?${X}(?:[- ](?<k>${KIND}))?(?= ?(?:[,;.!]|$| and | und ))`,
    (g) => `remove ${g['n']!.trim()} margin from my ${g['x']!} ${g['k'] ?? 'trade'}`,
  ),
  way(
    `(?<=margin from my [^;]{2,60}(?:and|und|,) )(?:inject|put|add|throw|pack|steck|schieb|leg|shove|pour|move)(?:e|en)? (?<n>${MONEY}) (?:of )?${MARGIN} (?:on ?to|to|into|in|auf|zu) (?:my |the |mein\\p{L}* |den )?${X}(?:[- ](?<k>${KIND}))?${END}`,
    (g) => `add ${g['n']!.trim()} margin to my ${g['x']!} ${g['k'] ?? 'trade'}`,
  ),
  // "Halve my Eth short and halve my Hype long, both stops to breakeven": to each of them its own.
  way(
    `^(?<a>[^;!?]*?(?<![\\p{L}])(?<x>${NAMES})s?[- ](?<k>long|short|trade)) (?<j>and|und) (?<b>[^;!?]*?(?<![\\p{L}])(?<y>${NAMES})s?[- ](?<l>long|short|trade)),? (?:(?:and|und|then|dann) )?(?:(?:shift\\p{L}*|mov\\p{L}*|put\\p{L}*|set\\p{L}*|pull\\p{L}*|bring\\p{L}*|with|mit|zieh|setz|schieb|stell|leg)(?:e|en)? )?(?:both|beide[n]?) (?:of their |their |the )?stopp?s (?:to|at|auf|zum|nach) (?:the |ihren |den |their )?(?:entry|entries|break-?even|einstand|einstieg)${END}`,
    (g) => `${g['a']!} and set its stop to entry ${g['j']!} ${g['b']!} and set its stop to entry`,
  ),
  // "Cutting at -$68 or booking profit at +$185": whichever comes first, so both are there.
  way(
    `(?<!\\p{L})(?:cutting|cut|cut it|bailing|bail|out|raus|stopping|stop|stopp)(?: (?:it|out|them))? (?:at|bei) (?:[-–−]|minus) ?\\$? ?(?<a>${FIG})(?: ?(?:\\$|dollars?|bucks))? (?:or|and|oder|und) (?:booking|book|taking|take|cashing|cash in|banking|bank|gewinn|gewinne|profit|target|ziel)(?: (?:in|it|the|a|profits?|win|mitnehmen))* (?:at|bei) (?:\\+|plus) ?\\$? ?(?<b>${FIG})(?: ?(?:\\$|dollars?|bucks))?`,
    (g) => `stop at a loss of ${g['a']!} dollars, target at a profit of ${g['b']!} dollars`,
  ),
  // "If 27% of my margin goes up in smoke", "bei 25 Prozent Verlust der Margin", "the second I'm 42% up on margin".
  way(
    `(?<=(?:if|when|once|wenn|sobald|falls|the second|the moment) )(?<n>${FIG}) ?${PER} (?:(?:of|der|von|my|the|meiner) )*${MARGIN} (?:goes? up in smoke|(?:is|are|ist|sind) (?:gone|lost|weg|futsch|verbrannt|verloren)|(?:in rauch aufgeh\\p{L}*|in rauch auf\\p{L}*|weg sind|futsch sind|verloren (?:sind|gehen)|verbrannt sind)|burn(?:s|ed|t)?(?: (?:sind|ist|are|is))?(?!\\p{L})|evaporates?|vanish\\p{L}*)`,
    (g) => `I lose ${g['n']!}% of my margin`,
  ),
  way(`(?<n>${FIG}) ?${PER} (?<l>verlust|gewinn) (?:der|auf die|auf der|meiner) margin(?!\\p{L})`, (g) =>
    /v/iu.test(g['l']!.slice(0, 1)) ? `if I lose ${g['n']!}% of my margin` : `a profit of ${g['n']!}% of margin`,
  ),
  way(
    `(?:the (?:second|moment|minute)|as soon as|when|once|if) (?:i[’\\x27]?m|i am|it[’\\x27]?s|it is) (?:up (?<a>${FIG}) ?${PER}|(?<b>${FIG}) ?${PER} (?:up|ahead|in profit)) (?:on|of) (?:my |the )?${MARGIN}`,
    (g) => `at a profit of ${(g['a'] ?? g['b'])!}% of margin`,
  ),
  way('(?<=(?:\\+|plus) ?\\$ ?\\d[\\d.,]* )(?:profit|gewinn)[- ](?=target|ziel)', () => '', 'giu'),
  // "A 3% stop and 8% target on BTC, nah, bump the target to 12%": the second one counts.
  way(
    `(?<h>${FIG}) ?${PER}(?<m>[- ](?<w>stopp?|target|ziel)(?!\\p{L})[^;]*?)(?: ?[–—]| -|,|\\.) ?(?:(?:nah|nee|no|nein|wait|actually|doch|ach|warte)[, ]*)+(?:bump|raise|make|set|move|push|widen|heb|setz|mach|stell|zieh|lift)(?:e|en)? (?:the |that |das |den )?(?<w2>stopp?|target|ziel) (?:up |down |rauf |hoch )?(?:to|auf) (?<n>${FIG}) ?${PER}${END}`,
    (g, all) =>
      ends(g['w']) === ends(g['w2'])
        ? `${g['n']!}%${g['m']!}`
        : all
            .replace(
              patterned(`${FIG} ?${PER}(?=[- ]${ends(g['w2']) === 'stop' ? 'stopp?' : '(?:target|ziel)'}(?!\\p{L}))`, 'iu'),
              `${g['n']!}%`,
            )
            .replace(
              /(?: ?[–—]| -|,|\.) ?(?:(?:nah|nee|no|nein|wait|actually|doch|ach|warte)[, ]*)+(?:bump|raise|make|set|move|push|widen|heb|setz|mach|stell|zieh|lift)[^;]*$/iu,
              '',
            ),
  ),
  // "Bin the 7,600 target": away with it.
  way(
    '(?<=^|[,;] ?|(?:and|und) )bin (?=(?:(?:the|that|my|das|den|die|mein\\p{L}*) )[^,;.!?]{0,24}(?:target|ziel|stopp?|order|alert)(?!\\p{L}))',
    () => 'remove ',
    'giu',
  ),
  // "… and funnel the payout into real Doge coins", "steck jeden Cent in echte Near-Coins".
  way(
    `(?<=\\p{L}{3}[^;:!?]*?)(?:,? (?:and|und)|,) (?:then |dann )?(?:funnel|throw|roll|plow|plough|pour|sink|shove|dump|move|channel|pump|put|stick|stuff|tip|steck|schieb|kipp|pack|steckt?|investier|reinvest|invest|roll)(?:e|en)? (?:(?:the|that|all|every|each|whole|entire|its|das|den|die|jeden|alles|ganze[n]?|direkt|gleich|davon|of|it|straight) )*(?:(?:coin |trade |ganze[nr]? )?(?:payout|proceeds|money|cash|funds|cent|penny|dime|nickel|buck|groschen|pfennig|dollar|takings|geld|erlös|kohle|ertrag|sale) )?(?:(?:from that|davon|directly|direkt|straight|gleich) )*(?:into|in|auf) (?<r>${REAL})${X}(?<k>${COIN})${END}`,
    (g, all) =>
      /payout|proceeds|money|cash|funds|cent|penny|dime|nickel|buck|groschen|pfennig|dollar|takings|geld|erlös|kohle|ertrag|sale|alles|all |it /iu.test(
        all,
      ) && !/\d/.test(all)
        ? ` and put the proceeds into ${g['r'] || 'real '}${g['x']!}${g['k'] || ' coins'}`
        : all,
  ),
  // "Wipe out my waiting XRP short", "pfeif auf die Sol-Verkaufsorder".
  way(
    `(?<!\\p{L})(?:wipe out|wipe|nuke|zap|ditch|bin|pfeif auf|vergiss|kipp|schmeiß)(?: bitte| please| mal)? (?=(?:my |the |mein\\p{L}* |die |den )?(?:(?:waiting|pending|resting|wartende\\p{L}*) (?:${NAMES})|(?:${NAMES})[- ](?:waiting|pending|resting|wartende\\p{L}*|(?:sell|buy|verkaufs|kauf|limit|long|short)[- ]?(?:order|auftrag|bid))))`,
    () => 'cancel ',
    'giu',
  ),
  way('(?<=(?:stopp?|target|ziel) )(?:straight|direkt|right|gleich) (?=(?:to|auf|zum) )', () => '', 'giu'),
  way('(?<!\\p{L})(?<h>half )?a dozen (?:of )?', (g) => (g['h'] ? '6 ' : '12 '), 'giu'),
  // "Könnten Sie mir alle wartenden Orders auflisten".
  way(
    '^(?:(?:können|könnten|kannst|könntest|würdest|würden) (?:sie|du) (?:mir )?(?:bitte |mal )*)(?<x>(?:alle |meine |die |all meine |sämtliche )[^.;!?]{0,40}?(?:orders?|aufträge|trades?|positionen|coins?|münzen))(?: (?:mal |bitte |kurz )?(?:auflisten|zeigen|anzeigen|nennen|aufzählen))[?.! ]*$',
    (g) => `Zeig mir ${g['x']!.replace(/(?:aktuell|gerade|derzeit) (?:aktiven?|offenen?) (?=wartend)/iu, '')}`,
  ),
  // "Das 7.600er Ziel".
  way('(?<=\\d{3})er(?!\\p{L})', () => '', 'giu'),
  // "Fünf Aktien Strategy".
  way(
    `(?<!\\p{L})(?<n>${NUMBER}) (?<w>shares?|aktien?|stück) (?:of |von )?strategy(?!\\p{L})`,
    (g) => `${g['n']!.trim()} ${g['w']!} MicroStrategy`,
  ),
  way(
    '(?<!\\p{L})have a (?:(?:small|little|quick|cheeky) )?(?:crack|go|punt|dabble|flutter|stab) (?:at|on|with) (?=.*(?:long|short))',
    () => '',
  ),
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
    `(?<![\\p{L}\\d.,])(?:[-–−+] ?|plus |minus )?(?<n>${FIG}) ?${PER} (?:(?:of|der|von) (?:my |the |its )?)?(?:margin|marge)(?:[- ]| als )(?:profit[- ])?(?<k>sl|stopp?(?:[- ]?loss)?|tp|target|take[- ]?profit|ziel)(?!\\p{L})`,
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
  // "Take profit on my Hype long at 50% of margin": so much of it won, and no part of the trade closed.
  way(
    `(?<=(?:take profits?|book profits?|lock in profits?|cash out|gewinne? (?:beim? |bei meinem |vom |am )?[^,;.\\d]{0,24}(?:mitnehmen|sichern)?)[^,;.\\d]{0,40} )(?<a>at|bei) (?<n>${FIG}) ?${PER} (?:(?:of|on|auf|der|von) )?(?:(?:my|the|its|die|meiner) )?${MARGIN}(?!\\p{L})`,
    (g) => `${g['a']!} a profit of ${g['n']!}% of margin`,
    'giu',
  ),
  // "Das doppelte Risiko als Gewinnziel", "Ziel auf das Dreifache des Risikos".
  way(
    '(?<!\\p{L})(?:(?:als )?(?:gewinn)?ziel(?:e)?(?: (?:auf|bei|ist))? )?(?:das )?(?<n>doppelte|zweifache|dreifache|vierfache)[ns]?(?: (?:vom|des|von))? risikos?(?: als (?:gewinn)?ziel)?(?!\\p{L})',
    (g, all) =>
      /ziel/iu.test(all)
        ? `target ${/^(?:d|zw)/iu.test(g['n']!) && !/^drei/iu.test(g['n']!) ? '2' : /^drei/iu.test(g['n']!) ? '3' : '4'}R`
        : all,
    'iu',
  ),
  // "… and nothing else", "mehr nicht".
  way(
    '(?:,? (?:and|und))? (?:nothing (?:else|more)|sonst nichts|mehr (?:ist|geht) (?:da )?nicht(?: drin)?|mehr (?:muss |soll es )?nicht|that[’\\x27]?s (?:it|all)|das war[’\\x27]?s)[\\s.!]*$',
    () => '',
  ),
  // "Take half of that payout and buy spot Dogecoin".
  way(
    `(?<=\\p{L}{3}[^;:!?]*)(?:,| [–—-]|,? and| und)? (?:then |dann )?(?:take|use|nimm|nutz) (?:(?<h>half|50 ?%|die hälfte)(?: (?:of|von|vom))? )?(?:the |that |this |those |dem |den |das |die )*(?:payout|money|cash|proceeds|funds|geld|erlös)s? (?:to|and|und) (?:buy|get|grab|kauf(?:e)?|hol) (?:(?:some|me|mir) )*(?<r>${REAL})${X}(?<k>${COIN})${END}`,
    (g) => ` and put ${g['h'] ? 'half of ' : ''}the proceeds into ${g['r'] ?? ''}${g['x']!}${g['k'] ?? ''}`,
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
  // "Eine einzelne Tesla-Aktie shorten".
  way(
    `${START}(?:eine?|a|one|1) (?:(?:einzelne|einzige|single|lone) )?${X}[- ]?(?:aktie|share) (?:shorten|shorte|short)(?!\\p{L})`,
    (g) => `short one ${g['x']!} share`,
  ),
  // "Scale out of my 900 XRP coins in three equal steps: 300 at 0.90, …".
  way(
    `${START}(?:scale out of|sell|sell off|verkauf\\p{L}*|bau) (?<m>my |mein\\p{L}* )?(?:${NUMBER} )?(?<r>${REAL})${X}(?<k>${COIN}) in (?:two|three|four|zwei|drei|vier|\\d) (?:equal |even |gleichen? )?(?:steps|halves|clips|parts|tranches|chunks|lots|goes|stages|schritten|teilen|tranchen|hälften|portionen)[:,] ?(?<n>${NUMBER}) (?<a>at|bei|zu|@) `,
    (g) => `sell ${g['n']!.trim()} of my ${g['r'] ?? ''}${g['x']!}${g['k'] || ' coins'} ${g['a']!} `,
  ),
  // "Long COIN": Coinbase, by its sign.
  way('(?<=(?<!\\p{L})(?:[Ll]ong|[Ss]hort|LONG|SHORT) )COIN(?![\\p{L}s])(?=.*\\p{Ll})', () => 'Coinbase', 'gu'),
  // "Close my Tesla short, samt Stopp": it goes with the trade.
  way(
    `(?<=(?:close|shut|exit|schlie(?:ß|ss)|mach|zu|beende)[^.;!?]{4,50}),? (?:samt|mitsamt|inklusive|inkl\\.?|along with|together with|including|incl\\.?|with) (?:dem |seinem |its |the |allen? )?(?:stopp?s?|targets?|ziele?|stop and target|stopp? und ziel)${END}`,
    () => '',
  ),
  // "Set the stops that are there to the entry".
  way(
    '(?<!\\p{L})(?:set|move|put|bring|pull) (?:the |all )?stops (?:that are (?:there|set|already there)|i have|already there) (?:to|at) (?:the |their )?(?:entry|entries|break ?even)',
    () => 'move all existing stops to entry',
  ),
  // "Aus Link soll Ether werden", "use the money from 0.2 ether to buy avax".
  way(
    `${START}aus (?<m>mein\\p{L}* )?(?<n>${NUMBER} )?${X}(?<k>${COIN}) (?:soll|sollen|mach|mache|bitte) (?:bitte )?(?<y>${NAMES})(?<c>${COIN})(?: (?:werden|machen))?${END}`,
    (g) => `swap ${g['n'] ?? 'all '}of my ${g['x']!}${g['k'] ?? ''} into ${g['y']!}${g['c'] ?? ''}`,
  ),
  way(
    `${START}(?:use|take|nimm|nutz) (?:the |das )?(?:money|cash|proceeds|geld|erlös) (?:from|of|von|aus) (?<n>${NUMBER}) (?:of (?:my )?|von (?:meinem )?)?(?<r>${REAL})${X}(?<k>${COIN}) (?:to|and|und) (?:buy|get|grab|kauf) (?<y>${NAMES})(?<c>${COIN})${END}`,
    (g) => `sell ${g['n']!.trim()} of my ${g['x']!} coins and put the proceeds into ${g['y']!}${g['c'] ?? ''}`,
  ),
  way(
    `(?<=(?:close|sell|shut|dump|exit)[^,;:.!?]{4,60}) and use (?:what|whatever) (?:comes|gets) (?:out|back|in)(?: of it)? (?:for|to) (?:a |an |some )?(?:buy )?${X}(?<k>${COIN})(?: (?:buy|purchase))?${END}`,
    (g) => ` and put the proceeds into ${g['x']!}${g['k'] ?? ''}`,
  ),
  // "All longs except BTC off".
  way(
    `${START}(?<k>all|alle) (?<w>longs?|shorts?|trades?|positionen|positions?) (?:except|but|außer|bis auf|ausser) (?<m>(?:my |the |mein\\p{L}* |den )?)${X}(?: ${KIND})? (?:off|out|raus|weg|zu|dicht|closed?|shut)${END}`,
    (g) => `close all ${g['w']!} except ${g['m']!}${g['x']!}`,
  ),
  // "Take my Bitcoin trade down": closed, and nothing sold short.
  way(
    `(?<!\\p{L})(?:take|bring|nimm|hol) (?<m>(?:my |the |mein\\p{L}* |den |die |das )?)${X}[- ](?<k>long|short|trade|position) (?:down|runter|off the (?:table|board)|vom tisch)${END}`,
    (g) => `close ${g['m']!}${g['x']!} ${g['k']!}`,
  ),
  // "Pull the SOL offer at 75": the one that waits there.
  way(
    `${START}(?:pull|cancel|scrap|kill|withdraw|drop|remove|delete|bin|zieh|streich|lösch|stornier|nimm)(?:e|en)? (?:(?:my|the|that|mein\\p{L}*|die|den|das) )?${X}[- ](?:sell |buy |limit |verkaufs|kauf)*(?:offer|bid|order|angebot|gebot|auftrag)(?<p> (?:at|bei|zu) \\$?\\d[\\d.,]*)(?: (?:zurück|weg|raus|back))?${END}`,
    (g) => `cancel my ${g['x']!} order${g['p']!}`,
  ),
  // "Risiko begrenzt bei 63": where it ends.
  way(
    '(?<!\\p{L})risi(?:ko|k) (?:begrenzt|begrenzen|limitiert|capped|limited) (?:bei|at) (?=\\$?\\d[\\d.,]*[\\s.!]*$)',
    () => 'Stopp bei ',
    'iu',
  ),
  // "Doge short beenden und gleich die Gegenseite fahren, same money": turned round.
  way(
    `${START}(?:(?:close|end|shut|exit|schließ(?:e)?|beende|mach) )?(?:(?:my|the|mein\\p{L}*|den|die) )?${X}[- ](?<k>long|short)(?: (?:beenden|schließen|zu|zumachen|raus|dicht|closed?))? (?:and|und) (?:(?:then|dann|gleich|direkt|sofort|immediately|straight away) )*(?:(?:take|go|open|fahr|nimm|mach|auf) )?(?:the |die |in die )?(?:gegenseite|other side|opposite side|andere seite|gegenrichtung)(?: (?:fahren|nehmen|gehen|aufmachen|öffnen|instead|with))*(?:,? ?(?:with )?(?:the )?(?:same (?:money|size|amount)|gleiche[rs]? (?:betrag|größe|geld)|selbe[sr]? (?:geld|größe)))?${END}`,
    (g) => `flip my ${g['x']!} ${g['k']!}`,
  ),
  // "Sol-Long: 180 Dollar Margin nachlegen", "SOL long: 110 margin out".
  way(
    `${START}(?:(?:beim?|vom|am|from|on) )?(?:(?:my|mein\\p{L}*|the|den|die|dem) )?${X}[- ](?<k>long|short|trade)[:,]? (?<n>${MONEY}) (?:of )?${MARGIN} (?<v>abschöpfen|abzapfen|abzweigen|entnehmen|zurückholen|aufstocken|nachlegen|drauf|dazu|rein|drauflegen|reinlegen|in|more|mehr|on top|extra|raus|ab|weg|abziehen|rausziehen|rausholen|rausnehmen|out|off|runter)(?= ?(?:[,;.]|$| and | und ))`,
    (g) => {
      const out = /^(?:raus|ab|weg|out|off|runter|entnehm|zurück)/iu.test(g['v']!);
      return `${out ? 'remove' : 'add'} ${g['n']!.trim()} margin ${out ? 'from' : 'to'} my ${g['x']!} ${g['k']!}`;
    },
  ),
  // "BTC-Long: 0,001 Coins runter", "Mach den Ether-Short um 0,2 kleiner", "Vom Ether-Short 0,35 abzapfen".
  way(
    `${START}(?:(?:my|mein\\p{L}*|the|den|die) )?${X}[- ](?<k>long|short|trade)[:,]? (?<n>${NUMBER})(?: (?:coins?|units?|shares?|münzen|stück|aktien?))? (?:runter|weniger|weg|raus|ab|off|less|out)(?= ?(?:[,;.]|$| and | und ))`,
    (g) => `close ${g['n']!.trim()} of my ${g['x']!} ${g['k']!}`,
  ),
  way(
    `${START}(?:mach|make|mache) (?:(?:my|mein\\p{L}*|the|den|die) )?${X}[- ](?<k>long|short|trade)(?: position)? (?:(?:um|by) )?(?<n>${NUMBER})(?: (?:coins?|units?|shares?|münzen|stück|aktien?))? (?:kleiner|smaller|weniger|less)(?= ?(?:[,;.]|$| and | und ))`,
    (g) => `close ${g['n']!.trim()} of my ${g['x']!} ${g['k']!}`,
  ),
  way(
    `${START}(?:vom|von (?:meinem|dem)|from (?:my|the)|off (?:my|the)) ${X}[- ](?<k>long|short|trade) (?<n>${NUMBER})(?: (?:coins?|units?|shares?|münzen|stück|aktien?))? (?:ab\\p{L}*|weg\\p{L}*|runter\\p{L}*|kappen|schließen|verkaufen|off|away)${END}`,
    (g) => `close ${g['n']!.trim()} of my ${g['x']!} ${g['k']!}`,
  ),
  // Behind any of these, "sl 55", "Stopp 55": the stop of that same trade.
  way(
    `^(?<a>(?:(?:add|remove) ${MONEY} margin (?:to|from)|close ${NUMBER} of) my (?:${NAMES}) (?:long|short|trade))[,;] ?(?:sl|stopp?)(?: at| auf| bei| to)? (?<p>\\$?\\d[\\d.,]*)${END}`,
    (g) => `${g['a']!} and set its stop to ${g['p']!}`,
  ),
  // "XRP waiting short -> 0.97", "XRP-Short-Order auf 0,97": the one that waits, moved.
  way(
    `${START}(?:(?:my|mein\\p{L}*|the|die|den) )?(?:${X}[- ](?:(?:waiting|open|pending|wartende\\p{L}*) (?:long|short|buy|sell|order|bid)|(?:long|short|buy|sell|verkaufs|kauf|limit)[- ]?(?:order|auftrag)))(?: order)? (?:to|auf|nach|zu) (?<p>\\$?\\d[\\d.,]*\\d|\\$?\\d)(?=[\\s.!]*$|[.;,] )`,
    (g) => `move my ${g['x']!} order to ${g['p']!}`,
  ),
  // "HYPE long stop cleared", "Hype-Long Stopp gelöscht".
  way(
    `${START}(?:(?:my|mein\\p{L}*|the|den|die) )?${X}[- ](?<k>long|short|trade)[: -]+(?<s>stopp?|sl|target|tp|ziel) (?:cleared|removed|deleted|cancelled|canceled|gone|off|gelöscht|entfernt|weg|raus|gestrichen|aufgehoben)${END}`,
    (g) => `remove the ${ends(g['s'])} from my ${g['x']!} ${g['k']!}`,
  ),
  // "SPX stop at 7.240 reinlegen".
  way(
    `${START}(?:(?:my|mein\\p{L}*|the|den|die) )?${X}(?:[- ](?<k>long|short|trade))?[: -]+(?<s>stopp?|sl|target|tp|ziel) (?:at|bei|auf|to) (?<p>\\$?\\d[\\d.,]*) (?:reinlegen|rein|setzen|legen|stellen|einstellen|in|please|bitte)${END}`,
    (g) => `set the ${ends(g['s'])} of my ${g['x']!} ${g['k'] ?? 'trade'} to ${g['p']!}`,
  ),
  // "Bracket my hype: 63 and 85".
  way(
    `${START}(?:bracket|klammer|box in) (?:my |mein\\p{L}* |the )?${X}(?:[- ](?<k>${KIND}))?[:,]? (?:at |between |zwischen |mit |with )?\\$?(?<a>\\d[\\d.,]*\\d|\\d) (?:and|und|&|/) \\$?(?<b>\\d[\\d.,]*\\d|\\d)${END}`,
    (g) =>
      `my ${g['x']!} ${g['k'] ?? 'trade'}: stop at ${/short/iu.test(g['k'] ?? '') ? g['b']! : g['a']!}, target at ${/short/iu.test(g['k'] ?? '') ? g['a']! : g['b']!}`,
  ),
];
