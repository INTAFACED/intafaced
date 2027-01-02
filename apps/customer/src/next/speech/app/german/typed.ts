/**
 * What somebody types into Search in German, in the English words that Search already answers: whole questions, the names of rooms, and orders. The app has no
 * German screens, and its friends write German all the same. It decides nothing: every amount goes on as it was typed, the one reader there is reads the
 * English line (`live/say/reader.ts`), and the same review follows. Only a whole line is taken: one word that isn't known here ("nicht", "vielleicht",
 * "euro") and it stays as it was typed.
 */
type Says = string | ((...by: (string | undefined)[]) => string | null);

const COIN = String.raw`(?:(?:mein|dein|d)(?:en?|em|er|es|ie|as)? |das |die |den |dem |der )?([a-z][a-z0-9&-]{1,14})`,
  /** As it was typed: "1.000" can be one or a thousand, and who reads the English line asks. */
  N = String.raw`\$? ?(\d+(?:[.,]\d+)*k?)`,
  CASH = String.raw`(?: ?(?:\$|dollars?|usd[ct]?))`,
  TRADE = '(?:[ -]?(?:trades?|position(?:en)?|long|short|longs|shorts))?',
  ORDER = '[ -]?(?:orders?|auftrage?|limits?)',
  MY = '(?:(?:mein|d|all)(?:e|en|er|es|em|ie|as)? )?',
  NOW = '(?: (?:jetzt|sofort|bitte|mal|wieder|doch|gleich))*',
  WHEN: Readonly<Record<string, string>> = {
    heute: 'today',
    gestern: 'yesterday',
    'diese woche': 'this week',
    'letzte woche': 'last week',
  },
  TIME = `(${Object.keys(WHEN).join('|')})`,
  /** What somebody asks the meaning of, as Search explains it. */
  WORDS: Readonly<Record<string, string>> = {
    hebel: 'leverage',
    leverage: 'leverage',
    'stop loss': 'stop loss',
    stop: 'stop loss',
    stopp: 'stop loss',
    'take profit': 'take profit',
    funding: 'funding',
    spread: 'spread',
    margin: 'margin',
    liquidation: 'liquidation',
    liquidationspreis: 'liquidation',
    'limit order': 'limit order',
    'market order': 'market order',
    slippage: 'slippage',
    long: 'long',
    short: 'short',
    pnl: 'pnl',
  },
  dollars = (n: string | undefined): string => `$${n!}`,
  /** "500" alone stays 500: whether that is dollars or coins is asked. */ SUM = `${N}(${CASH})?`,
  sum = (n: string | undefined, cash: string | undefined): string => (cash ? dollars(n) : n!),
  UP = '(?:steigt|geht (?:hoch|rauf|nach oben)|wird steigen|zieht an)',
  DOWN = '(?:fallt|sinkt|geht (?:runter|nach unten)|wird fallen|sturzt ab)';

/** The whole line, in small letters, without dots over them: "ä" stands as "a", "ß" as "ss". */
const LINES: readonly (readonly [line: string, says: Says])[] = [
  // ---- what there is
  ['(?:wie ?viel|was) (?:kann|darf) ich (?:noch )?(?:heute )?ausgeben', 'how much can i spend'],
  ['(?:wie ?viel|was) kann ich (?:abheben|auszahlen)(?: lassen)?', 'how much can i withdraw'],
  ['(?:mein )?(?:kontostand|guthaben|saldo)', 'how much do i have'],
  ['wo ist mein geld', 'where is my money'],
  // ---- trades
  [`wie (?:lauft|steht|geht)(?: es)? ${COIN}${TRADE}`, (coin) => `how is my ${coin!} trade doing`],
  ['wie (?:laufen|stehen) meine (?:trades|positionen)|(?:meine |offene )(?:trades|positionen)', 'my trades'],
  [`wie (?:lief es|war ich|bin ich gelaufen)(?: ${TIME})?`, (when) => `how did i do ${WHEN[when ?? ''] ?? 'this week'}`],
  ['(?:wo (?:sehe|finde) ich )?mein(?:en|e)? (?:gewinne?|verluste?|ergebnisse?)', 'how did i do this week'],
  ['(?:meine |offene |wartende )(?:orders|auftrage)', 'open orders'],
  // ---- markets
  [
    '(?:(?:die )?(?:heutigen?|grossten?|besten?) gewinner(?: heute)?|gewinner heute|was (?:steigt|lauft|geht)(?: heute| gerade)?(?: am meisten| gut| ab)?)',
    'top gainers',
  ],
  [
    '(?:(?:die )?(?:heutigen?|grossten?) verlierer(?: heute)?|verlierer heute|was fallt(?: heute| gerade)?(?: am meisten)?)',
    'biggest losers today',
  ],
  [
    `(?:(?:preis|kurs) (?:von|fur) |(?:wie ?viel|was) kostet |wie steht (?:der )?kurs von )(?:ein(?:e|en)? )?${COIN}`,
    (coin) => `${coin!} price`,
  ],
  [`${COIN}[ -]?(?:kurs|preis)`, (coin) => `${coin!} price`],
  [`${COIN}[ -]?aktien?|aktien? (?:von )?${COIN}`, (a, b) => `${(a ?? b)!} stock`],
  [
    `(?:was (?:ist|heisst|bedeutet)|erklar mir) (?:ein(?:e|en)? |der |die |das )?(${Object.keys(WORDS).join('|')})`,
    (w) => `what is ${WORDS[w!]!}`,
  ],
  // ---- rooms and settings
  ['hilfe|hilf mir', 'help'],
  ['(?:wie funktioniert|wie geht|was ist) (?:das|dies)(?: hier| alles)*|erklar mir (?:das|die app)', 'show me around'],
  ['(?:geld |guthaben )?(?:einzahlen|aufladen)|geld hinzufugen|wie (?:zahle ich|kann ich) (?:geld )?ein(?:zahlen)?', 'deposit'],
  [
    '(?:geld |guthaben )?(?:auszahlen|abheben)(?: lassen)?|wie (?:bekomme|kriege) ich mein geld (?:raus|zuruck)|wie (?:hebe|zahle) ich (?:geld )?(?:ab|aus)',
    'take money out',
  ],
  ['(?:mein )?passwort (?:andern|vergessen)', 'change my password'],
  ['(?:meinen )?namen? andern', 'change my name'],
  ['(?:die )?sprache(?: andern| wechseln)?(?: auf deutsch)?|(?:auf )?deutsch', 'language'],
  ['(?:was kostet (?:das|ein trade|mich das)|(?:wie hoch sind )?(?:die )?gebuhren)', 'what does a trade cost'],
  ['(?:meine )?karte (?:sperren|einfrieren|verloren)|sperr(?:e)? meine karte', 'freeze my card'],
  ['(?:meine |die )?karte(?: zeigen| anzeigen)?', 'my card'],
  ['(?:die |meine )?miete (?:be)?zahlen', 'pay my rent'],
  ['(?:support|kundenservice|kundendienst)|(?:mit )?(?:dem )?support (?:schreiben|kontaktieren)', 'write to support'],
  ['abmelden|ausloggen', 'sign out'],
  ['(?:mein )?konto (?:loschen|schliessen)', 'close my account'],
  ['(?:einen )?freund(?:e|in)? einladen', 'invite a friend'],
  ['(?:alles |schrift )?grosser(?: machen)?|mach (?:es|alles|die schrift) grosser', 'bigger'],
  ['ist das (?:echtes|richtiges) geld', 'is this real money'],
  ['steuern|steuer(?:bericht|datei)', 'tax file'],
  ['(?:die )?(?:betrage|guthaben) (?:verstecken|ausblenden)', 'hide amounts'],
  // ---- what ends or turns a trade
  [`(?:mach|schliess)e?${NOW} ${MY}halfte (?:von |vom |der |des )?${COIN}${TRADE}(?: zu)?${NOW}`, (coin) => `close half of ${coin!}`],
  [`${MY}halfte (?:von |vom )?${COIN}${TRADE} (?:zu|zumachen|schliessen|verkaufen)`, (coin) => `close half of ${coin!}`],
  [`mach${NOW} ${COIN}${TRADE}${NOW} (?:zu|dicht)`, (coin) => (coin === 'alles' ? 'close everything' : `close ${coin!}`)],
  [
    '(?:alles|alle (?:trades|positionen)) (?:verkaufen|schliessen|zumachen|zu)|raus aus allem|(?:schliess|verkauf)e? alles',
    'close everything',
  ],
  [`dreh${NOW} ${COIN}${TRADE}${NOW} um${NOW}|${COIN}${TRADE} (?:um)?drehen`, (a, b) => `flip ${(a ?? b)!}`],
  [
    `(?:(?:stornier|losch|streich|cancel)e?)${NOW} (?:alle|meine|alle meine) (?:orders|auftrage)|alle (?:orders|auftrage) (?:stornieren|loschen|streichen)`,
    'cancel all orders',
  ],
  [
    `(?:(?:stornier|losch|streich|cancel)e?)${NOW} (?:(?:die|den|meine?n?) )?(?:(?:offene|wartende)n? )?${COIN}${ORDER}${NOW}`,
    (coin) => `cancel ${coin!} orders`,
  ],
  [`${COIN}${ORDER} (?:stornieren|loschen|streichen)`, (coin) => `cancel ${coin!} orders`],
  // ---- stops
  [`(?:setz(?:e)? )?(?:(?:den|meinen) )?stopp? (?:auf|zum) (?:einstand|einstieg)`, 'stop to entry'],
  [
    `(?:setz(?:e)? )?(?:(?:den|meinen) )?stopp? (?:bei|von|fur) ${COIN} (?:auf|zum) (?:einstand|einstieg)`,
    (coin) => `${coin!} stop to entry`,
  ],
  [
    `setz(?:e)?${NOW} (?:bei|fur) ${COIN} (?:mal )?(?:ein(?:en)? )?(?:ziel|take profit) (?:bei|auf) ${N}${CASH}?`,
    (coin, n) => `${coin!} target ${n!}`,
  ],
  // ---- told when
  [
    `(?:sag(?: mir)? bescheid|gib(?: mir)? bescheid|benachrichtige mich|melde dich|weck mich|warn mich),? (?:wenn|sobald) ${COIN} (?:auf |unter |uber |bei )?${N}${CASH}? ?(?:fallt|steigt|erreicht|kommt|geht|ist|steht)?`,
    (coin, n) => `tell me when ${coin!} hits ${n!}`,
  ],
  [`(?:preis)?alarm (?:fur |bei )?${COIN} (?:bei |auf )?${N}${CASH}?`, (coin, n) => `tell me when ${coin!} hits ${n!}`],
  ['(?:setz(?:e)? )?(?:(?:den|meinen) )?hebel (?:auf |von )?(\\d{1,3}) ?(?:x|fach)?', (n) => `leverage ${n!}x`],
  // ---- a new trade
  [
    `wenn ${COIN} unter ${N}${CASH}? (?:fallt|geht|rutscht),? (?:dann )?(?:geh )?short ${SUM}`,
    (coin, at, n, cash) => `short ${coin!} below ${at!} ${sum(n, cash)}`,
  ],
  [
    `wenn ${COIN} uber ${N}${CASH}? (?:steigt|geht|springt),? (?:dann )?(?:(?:geh )?long|kaufe?) ${SUM}`,
    (coin, at, n, cash) => `buy ${coin!} above ${at!} ${sum(n, cash)}`,
  ],
  [
    `ich glaube?,? ${COIN} ${UP}[,.]? (?:mach |setz |nimm )?${N}${CASH}(?: (?:mit )?(?:hebel (\\d+)|(\\d+)x(?: hebel)?))?`,
    (coin, n, a, b) => `long ${coin!} ${dollars(n)}${(a ?? b) ? ` ${(a ?? b)!}x` : ''}`,
  ],
  [
    `ich glaube?,? ${COIN} ${DOWN}[,.]? (?:mach |setz |nimm )?${N}${CASH}(?: (?:mit )?(?:hebel (\\d+)|(\\d+)x(?: hebel)?))?`,
    (coin, n, a, b) => `short ${coin!} ${dollars(n)}${(a ?? b) ? ` ${(a ?? b)!}x` : ''}`,
  ],
  [`(?:kauf|hol)e?(?: mir)? (?:fur )?${N}${CASH} (?:von |in )?${COIN}`, (n, coin) => `buy ${dollars(n)} of ${coin!}`],
  [
    `(?:steck|investiere?|pack)e? ${N}${CASH} in ${COIN}|(?:${N}${CASH} in ${COIN} (?:stecken|investieren|anlegen))`,
    (a, b, c, d) => `buy ${dollars(a ?? c)} of ${(b ?? d)!}`,
  ],
  [`${COIN} kaufen`, (coin) => `buy ${coin!}`],
  [`${COIN} verkaufen`, (coin) => `sell ${coin!}`],
  [`${COIN} long(?: fur)? ${N}${CASH}`, (coin, n) => `${coin!} long ${dollars(n)}`],
  [`${COIN} short(?: fur)? ${N}${CASH}`, (coin, n) => `${coin!} short ${dollars(n)}`],
  // ---- people
  [`(?:schick|send|uberweis|zahl|gib)(?:e|st)? (?:an )?(@?[a-z][a-z0-9_.-]+) ${N}${CASH}`, (who, n) => `send ${dollars(n)} to ${who!}`],
  [`(?:schick|send|uberweis|zahl)(?:e|st)? ${N}${CASH} an (@?[a-z][a-z0-9_.-]+)`, (n, who) => `send ${dollars(n)} to ${who!}`],
];
/** Where a coin stands these are no name. The line stays as it was typed. */
const NO_COIN =
  /^(?:es|das|die|der|den|dem|ich|mir|mich|was|wie|wo|alle|meine?n?|halfte|geld|etwas|nichts|euro|dollar|usd|order|orders|auftrag|trade|trades|position|stop|stopp|limit|long|short|noch|bitte|nur|kein|keine|nicht|ersten|letzten|altesten|neuesten|besten|verlierer|gewinner|ganze|rest)$/;
const IN_ENGLISH: Readonly<Record<string, string>> = {
  silber: 'silver',
  kupfer: 'copper',
  rohol: 'oil',
  ol: 'oil',
  platin: 'platinum',
  erdgas: 'natgas',
  weizen: 'wheat',
};
const LEAD = /^(?:(?:bitte|hey|hallo|also|ok|okay|so|kannst du|konntest du|ich (?:will|mochte|wurde gern(?:e)?)|mal),? )+/;
/** Small letters, no dots over them, no marks around: how the lines above are written. */
const folded = (text: string): string =>
  text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\b(l)oe(sch)/g, '$1o$2')
    .replace(/\b(f)ue(r)\b/g, '$1u$2')
    .replace(/\b(f)ae(llt)/g, '$1a$2')
    .replace(/[?!¿¡"„“]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '')
    .replace(LEAD, '')
    .replace(/ (?:bitte|danke)$/, '');
/** Made at the first line somebody types, and not before the first page. */
let lines: readonly (readonly [RegExp, Says, coin: boolean])[] | null = null;
/** Null: it is no whole line in German that is known here. */
export function germanInEnglish(typed: string): string | null {
  if (typed.length > 120) return null;
  const text = folded(typed);
  lines ??= LINES.map(([line, says]) => [new RegExp(`^(?:${line})$`), says, line.includes(COIN)]);
  for (const [line, says] of lines) {
    const [hit, ...by] = line.exec(text) ?? [];
    if (!hit) continue;
    if (typeof says === 'string') return says;
    if (by.some((w) => w && NO_COIN.test(w) && !(w === 'alles'))) continue;
    return says(...by.map((w) => (w && IN_ENGLISH[w]) ?? w));
  }
  return null;
}
