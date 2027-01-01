/** A question only reads. Never send its words through the order parser, even as a speech alternative. */
import { START, soundsLikeQuestion } from './shared-words.ts';

/** "What happened overnight?" asks what was, and not whether the night ahead is safe. */
const LAST_NIGHT =
  /^(?:did )?(?:what|anything|something) (?:happen(?:ed|s)?|changed?)(?: (?:here|to my (?:trades?|positions?|account)))? (?:overnight|last night|during the night|in the night)\W*$/i;
/** "What happened while I was away?", "What did I miss?": what became of everything since they left. */
export const asksMissed = (text: string): boolean =>
  /\b(while|since|when) i (was|left|am|'?m)\b|\bdid i miss\b|^what(?: is|['’]?s) new\W*$/i.test(text.trim()) ||
  LAST_NIGHT.test(text.trim());
/** "What comes next?", "Was kommt als Nächstes?": what will happen by itself, as Home lists it. Never what a price or a coin will do. */
export const asksNext = (text: string): boolean =>
  /^(?:upcoming|comes next|what(?: (?:comes|happens|is(?: coming| happening)?)|['’`]?s(?: coming| happening)?)(?: up)? next|was (?:kommt|passiert|geschieht|ist)(?: jetzt)? als (?:n(?:ä|a\u0308|ae|a)chstes))[\s?!.]*$/i.test(
    text.trim(),
  );

/** "Should I buy btc?", "What should I buy?", "Is now a good time to sell?": nobody can say it, and that is the answer. */
export const asksAdvice = (text: string): boolean =>
  /^(?:(?:so|ok|hey|and),? )?(?:(?:what|which|when|how much)\b(?: [\w-]+){0,3} )?(?:should|shall) (?:i|we) (?:(?:still|now|just|rather|better) )*(?:buy|sell|long|short|close|hold|trade)\b|^(?:is|would) (?:it|now|this|today)\b.{0,20}\b(?:good|right|bad|best|smart|better) (?:time|moment|idea|day)?\s?to (?:buy|sell|long|short|close|trade)\b|^would you (?:still )?(?:buy|sell|long|short)\b/i.test(
    text.trim(),
  ) && !/\b(?:sleep|laptop|computer|browser|tab|app)\b/i.test(text);

/** What a week can bring or cost, as a verb or by its name. A stop loss is an order, and no result. */
const SUM = String.raw`(?:earn|make|lose|win|gain|pay|owe|cost|net|pocket|be (?:up|down|ahead|charged)|(?:end up|come out|finish) ahead|(?:end|finish|come out) (?:up|down)|break even|bring in|take home)`;
const RESULT = String.raw`(?:profits?|profitable|pnl|p&l|gains?|(?<!stop[ -])loss(?:es)?|losing|earnings?|income|winnings|results?|returns?|fees?|funding|in the (?:green|red|black))\b`;
const MAY = String.raw`(?:would|could|might|can|may|should|must)(?:n['’]t| not)?`;
/** Asking to be shown a sum is no question about what it will be. */
const SHOWN = String.raw`(?:see|check|know|view|show|look|find|read|ask|hear|tell|review|compare|download|export|(?:get|have) (?:my|the|an? (?:list|look|summary|overview|report|review|recap)))\b`;
/** Between the two may stand who and how: "might [I realistically] make". "Can I see what I made?" only asks to be shown it, and "in May did I" names a month. */
const BETWEEN = String.raw`(?:(?!(?:you|did)\b|${SHOWN}|(?<!\b(?:able|afford|expect|get|hope|likely|manage|stand|start) )to\b)[\w'’-]+ ){0,5}?`;
/** "Can I end up profitable", "might my profit be": how it turns out. "Can I set a take profit?" only names one. */
const TURNS = String.raw`(?:(?:be|become|book|end|end up|expect|finish|hit|reach|stay|turn) (?:[\w'’-]+ ){0,3}?${RESULT}|(?:i|we) (?:\w+ly |still |even )?profit\b|${RESULT} (?:still |even |possibly )?(?:be|become|come|cost|end|grow|look|reach|rise)\b)`;
/** "How much will I earn this week?": what isn't there yet, whatever else the sentence says. */
const AHEAD = new RegExp(
  [
    String.raw`\b(?:will|shall)\b(?! you\b)|\b(?:i|we|it|that)['’]ll\b|\bwon['’]t\b|\b(?:gonna|going to|about to|expect(?:ed)? to)\b`,
    String.raw`\b${MAY} ${BETWEEN}(?:${SUM}\b|${TURNS})`,
    String.raw`\b${MAY} (?!you\b)${BETWEEN}have (?:\w+ )?(?:earned|made|lost|won|paid)\b`,
    String.raw`\b${MAY} (?:i|we)['’]ve\b`,
    String.raw`\b(?:tomorrow|next (?:week|month|year)|predict\w*|forecast\w*)\b`,
    String.raw`\b(?:werden?|wirst|wird|würden?|nächste\w* (?:woche|monat|jahr))\b`,
    String.raw`\b(?:kann|könnten?|dürften?|sollten?) (?:ich|wir|mein\w*|es)\b.* (?:verdienen|gewinnen|machen|einnehmen|zahlen|bezahlen)\b`,
    String.raw`\b(?:ich|wir)\b.* (?:verdienen|gewinnen|machen|einnehmen|zahlen|bezahlen) (?:kann|könnten?|dürften?|sollten?)\b`,
  ].join('|'),
  'i',
);
/** "What is my likely profit?", "How much do I stand to make?": a guess at a sum. With "did I" or "I made" beside it, it asks for the past after all. */
const GUESS = new RegExp(
  String.raw`\b(?:likely|likelihood|probabl[ey]|probability|potential(?:ly)?|possibl[ey]|realistic(?:ally)?|(?<!\b(?:than|as) (?:\w+ )?)expect(?:ed|ing|ation)?|projected|projection|estimated?|anticipate\w*|chances?|odds|hop(?:e|ing) to|stand to|on (?:track|course|pace)|(?:able|aim(?:ing)?|need|plan(?:ning)?|trying|want|set|bound|supposed) to (?!${SHOWN})|wahrscheinlich|voraussichtlich|vermutlich)\b`,
  'i',
);
const OF_SUM = new RegExp(String.raw`\b(?:(?:${SUM}|making|earning|winning|paying|verdien\w*|gewinn\w*)\b|${RESULT})`, 'i');
const WAS =
  /\b(?:did|was|were|have i|have we|i['’]ve|(?:i|we|my [\w-]+) (?:\w+ )?(?:made|earned|lost|won|gained|paid|spent)|habe? ich|ich .*\b(?:verdient|gewonnen|verloren|gemacht|gezahlt|bezahlt))\b/i;
const evenly = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/[,;:()–—]/g, ' ')
    .replace(/\s+/g, ' ');
/** A question about what is still to come. No sum of what was made or paid answers it. "Could you tell me what I made?" asks for the past. */
export const asksAhead = (text: string): boolean => {
  const t = evenly(text);
  return AHEAD.test(t) || (GUESS.test(t) && OF_SUM.test(t) && !WAS.test(t));
};
const LEAVE = new RegExp(String.raw`\b${MAY} (?!(?:you|did)\b)`, 'i');
const TO_SEE = new RegExp(String.raw`\b${MAY} (?:\w+ ){1,3}?${SHOWN}`, 'i');
const SUPPOSED =
  /(?<!\b(?:know|me|see|say|check|ask|wonder|wondering) )\bif\b|\b(?:targets?|goals?|outlook|prospects?|(?:best|worst)[ -]case|you think)\b/i;
/** No sum of what was made or paid answers it: it asks for what comes, for what somebody may do ("Can I trade today?"), or for a case they suppose. */
export const asksNoPast = (text: string): boolean => {
  const t = evenly(text);
  return asksAhead(text) || (!WAS.test(t) && ((LEAVE.test(t) && !TO_SEE.test(t)) || SUPPOSED.test(t) || GUESS.test(t)));
};

/** A past withdrawal is a transfer record, never today's available balance. */
export const asksPastWithdrawal = (text: string): boolean =>
  /^(?:(?:how much|what|when) (?:did (?:i|we) (?:withdraw|cash out|take out)|have (?:i|we) (?:withdrawn|cashed out|taken out))|(?:show(?: me)? )?my (?:last |past |previous )?withdrawals?)(?: (?:today|yesterday|(?:this|last) (?:week|month|year)))?[?!. ]*$/i.test(
    evenly(text).trim(),
  );

/** About what may leave now, and what is held back. */
export const asksToLeave = (text: string): boolean => /\b(withdraw\w*|take .*out|cash ?out|pay ?out|held|locked in)\b/i.test(text);
const HELD =
  /^why (?:can(?:['’]?t|not| not)|am i (?:not able|unable) to|won['’]?t it let me|is it not letting me)\b.*\b(?:withdraw|take .*out|cash ?out)\b/i;
const MAY_LEAVE =
  /^(?:(?:how much|what)(?: money| cash)? can i|can i) (?:withdraw|take out|cash ?out)(?: (?:my|any|the|all my) (?:money|cash|dollars))?(?: (?:right )?now| today)?[?!. ]*$/i;
/** "Why can’t I withdraw?", "How much can I withdraw?": the account's own answer says what may leave and what is held back, so no order is read from it. */
export const asksWhatLeaves = (text: string): boolean => {
  const t = evenly(text).trim();
  return HELD.test(t) || MAY_LEAVE.test(t);
};
/** "What is my leverage?": what is used now. How to change it, or the most there is, are other questions. */
export const asksLeverage = (text: string): boolean =>
  /^(?:(?:what(?:['’]?s| is)|how (?:high|much) is|show(?: me)?) my (?:current |total |overall |real )?leverage|(?:what|how much) leverage (?:do i (?:have|use)|am i (?:using|on|at)))(?: (?:right )?now| today)?[?!. ]*$/i.test(
    evenly(text).trim(),
  );

/** "Taxes", "tax report for 2026", "download my tax file". Money that is sent or set aside for them is another wish. */
export const asksTaxes = (t: string): boolean =>
  /\btax(?:es|able)?\b/i.test(t) &&
  !/^(?:please )?(?:send|pay|move|transfer|withdraw|put|keep|set|add|buy|sell|remind|split|ask|protect)\b/i.test(t) &&
  !/\$|\b(?!20\d\d\b)\d/.test(t) &&
  // "Should I sell before the tax year ends?" asks what to do, and last year's figures are no answer to it.
  !(soundsLikeQuestion(t) && /\b(?:should i|buy|sell|short|long|close|trade|swap|convert|send|transfer|move|withdraw)\b/i.test(t));

export type Intent =
  | 'safety'
  | 'sleep'
  | 'trouble'
  | 'fees'
  | 'funding'
  | 'runway'
  | 'bills'
  | 'stops'
  | 'sold'
  | 'liquidation'
  | 'withdrawable'
  | 'transfers'
  | 'result'
  | 'orders'
  | 'balance'
  | 'unknown';
export interface Question {
  intent: Intent;
  de: boolean;
  /** Only answer with a bare yes/no for positively phrased checks. */
  direct?: boolean;
  currency?: boolean;
  /** What they should do was asked. */
  advice?: true;
  limits?: boolean;
  /** Only what lies in the trading account was asked for, and not everything they have. */
  trading?: true;
  move?: 'deposit' | 'withdraw';
  when: 'today' | 'yesterday' | 'week' | 'this week' | 'last week';
}

const GERMAN =
  /\b(muss|uberall|gesetzt|ich|meine?\w*|mir|mich|wie|wo|wer|wann|ist|sind|hat|haben|welch\w*|kann|kannst|darf|bin|was (?:hab|kost|ist|geht|bleibt|macht)|wieviel|geld\w*|gebuhr\w*|kosten|noch|schlaf\w*|sicher\w*|offen\w*|heute|gestern|konto\w*|auftr\w*|gewinn\w*|verlust\w*|zu|und|fur|den|das|der|die|alles|genug|miete|rechnung\w*)\b/;
const ACTION =
  /^(?:(?:can|could|will|would) you |please |pls |bitte |kannst du )*(?:geh(?:e)? (?:mal )?(?:long|short)|buy|sell|long|short|close|exit|reduce|cut|send|transfer|pay|withdraw|move|deposit|cancel|change|set|add|remove|open|go|swap|convert|take|kauf\w*|verkauf\w*|schliess\w*|sende?|uberweis\w*|stornier\w*|setz\w*)\b/;
const UNSUPPORTED =
  /\b(tax\w*|steuer\w*|odds|chance\w*|probab\w*|wahrschein\w*|predict\w*|forecast\w*|prognos\w*|tomorrow|next (?:month|year|week)|price target|will i (?:win|make|lose)|should i (?:buy|sell)|hack\w*|password|passwort|2fa|login|exchange rate|weather|wetter|einsteigen|finanzamt|gewinnchance)\b/;
const STOP = String.raw`(?:last |letzter? )?(?:stop\w*(?: loss\w*)?|sl|auto ?(?:sell|close|verkauf|ausstieg)\w*)`;
/** What a stop did that went off. Whether the open trades have one is another question. */
const SOLD = new RegExp(
  [
    String.raw`\b(?:did|has|have) (?:my|the|that|this) ${STOP} (?:(?:just|even|really|actually|ever) )*(?:saved?|safe|help(?:ed)?|pa(?:y|id) off)\b`,
    String.raw`\b(?:my|the|that) ${STOP} (?:saved|helped) me\b`,
    String.raw`\b(?:was|were) (?:my|the|that) ${STOP} (?:(?:a|the|really|actually) )*(?:right|worth|good|correct)\b`,
    String.raw`\bhat (?:mir |mich )?(?:mein|der|dieser) ${STOP} (?:(?:mir|mich|denn|eigentlich|wirklich|was|etwas|viel) )*(?:gespart|erspart|geholfen|gerettet|gebracht)\b`,
    String.raw`\bwar (?:mein|der) ${STOP} (?:(?:denn|eigentlich|wirklich) )*(?:richtig|gut|sinnvoll)\b`,
  ].join('|'),
);
/** "What did I earn today", "What was my result last week": only the whole line. "Earn" and "result" alone also ask about savings, a coin or a test. */
const EARNED = /^(?:(?:how much|what) did i earn|what(?: (?:is|was)|s) my result) (?:today|yesterday|this week|last week)$/;
const RULES: readonly [Intent, RegExp][] = [
  ['sold', SOLD],
  [
    'funding',
    /\b(paying|payments?|charge\w*|credits?|gutschrift|zahlung|abgebucht|gekriegt|gezahlt|bekommen)\b.*\b(holding|staying|halten|offen\w*|long und short|finanzierung)\b|\b(uber nacht|offen\w*|halten|long und short)\b.*\b(abgebucht|gezahlt|bekommen|zahlung|gekriegt)\b/,
  ],
  [
    'funding',
    /\b(funding\w*|finanzierung\w*|halte\w*kosten|haltegeb\w*|overnight (?:fees?|costs?|charges?)|holding (?:fees?|costs?|charges?)|(?:keep\w*|hold\w*).*(?:open|overnight|cost|paid)|(?:paid|cost|pay|charged).* (?:hold|keep|overnight|open)|(?:offen|halten|nacht|overnight).*(?:kost\w*|gezahlt|bezahlt|gebuhr\w*)|(?:kost\w*|gezahlt|bezahlt|gebuhr\w*).*(?:halten|offen|nacht|offenhalten))\b/,
  ],
  [
    'fees',
    /\b(?:handling my trades|order costs?|exchange costs?|handeln|traden|auftrage|kaufe|verkaufe)\b.*\b(berechnet|abgezogen|abgedruckt|bezahlt)\b|\b(?:went to|paid) (?:the )?exchange\b/,
  ],
  [
    'fees',
    /\b(fees?|commissions?|charges?|charged|trading costs?|gebuhr\w*|\w+gebuhr\w*|kommission\w*|handelskosten|transaktionskosten|spesen|provision\w*)\b/,
  ],
  ['runway', /\b(?:stretch|months? of living|savings.*take me|monatsende|ab wann.*leben\w*|reicht.*lange|aufgebraucht)\b/],
  [
    'runway',
    /\b(how (?:much )?(?:long\w*|many (?:months?|days?|weeks?))|last me|run out|live (?:on|off)|runway|wie ?lang\w*|wie ?viel\w* (?:monat\w*|tage\w*|wochen)|wann.*(?:leer|aus|alle)|reichweite|auskommen)\b/,
  ],
  [
    'bills',
    /\b(bills?|rent|payments? (?:ive )?planned|afford.*due|direct debits?|lastschrift\w*|geplante\w* zahlung\w*|living (?:money|costs?|expenses?)|expenses?|groceries|household|essentials?|miete\w*|rechnung\w*|fixkosten|lebens\w*|ausgaben|nebenkosten|haushalt\w*)\b/,
  ],
  ['stops', /\b(automatic\w* cut .*loss\w*|verlustbegrenzung|sicherheitsstopp|kurs festgelegt)\b/],
  [
    'liquidation',
    /\b(liq|liquid\w*|zwang\w*|margin call|lack of margin|least room|force me out|forced sale|kicks? me out|glattstell\w*|rauswirft|dichtmacht|wip\w* out|forced?\w* (?:out|clos\w*|sell\w*)|clos\w* (?:me |us )?out|automati\w*.*(?:clos\w*|geschloss\w*|zugemacht)|rausflieg\w*|flieg\w*.*raus)\b/,
  ],
  ['stops', /\b(stop\w*|sl|protect\w*|cover\w*|abgesichert\w*|ungesichert\w*|geschutzt\w*|ungeschutzt\w*|absicherung\w*)\b/],
  // A transfer that was already sent is never a question about today's available balance.
  [
    'transfers',
    /\b(transfers?|deposits?|sent|on (?:the|its) way|arriv\w*|stuck|in transit|landed|money to come in|cash i put in|money.*(?:pending|gone)|withdrawal.*(?:through|processing|yet)|uberweisung\w*|umbuchung\w*|einzahlung\w*|unterwegs|angekommen|uberwiesen|gesendet|\w*geschickt|ruberschieb\w*|durchgegangen|warteschleife|geld.*fest)\b/,
  ],
  [
    'withdrawable',
    /\b(withdraw\w*|cash ?out|take (?:\w+ ){0,4}out|pull (?:\w+ ){0,4}out|can leave|send back to my bank|take off the platform|move to my (?:own )?wallet|get my hands on|abheb\w*|auszahl\w*|rausnehm\w*|abzieh\w*|verfugbar\w*|girokonto|krieg\w* .*raus|wallet schicken|runterholen|mir .*uberweisen|geld.*ran)\b/,
  ],
  [
    'orders',
    /\b(orders?|unfilled|waiting|pending|filled|instructions to buy|\w*auftrag\w*|bestellung\w*|order\w*|ausgefuhrt|limits warten)\b/,
  ],
  [
    'sleep',
    /\b(sleep\w*|bed\w*|night|tonight|overnight|until breakfast|log (?:off|out)|walk away|leave (?:it|this|my|the|everything|now)|laptop|computer|step away|sign off|close (?:the |my )?(?:app|tab|browser)|schlaf\w*|pennen|bett|nacht|feierabend|ausloggen|abschalten|weggehen|zuklappen|allein lassen|ausmachen|bis morgen|morgen.*reinschau\w*|rechner bleiben|unbeaufsichtigt)\b/,
  ],
  [
    'trouble',
    /\b(which|where|worst|riskiest|biggest|problem\w*|trouble|most|welch\w*|wo|riskant\w*|gefahrlich\w*|schlimm\w*).*\b(trades?|positions?|bets?|problem\w*|trouble|risk\w*|attention|hurt\w*|worr\w*|watch|danger\w*|cut|trim|schief|gefahr\w*|sorgen|verlust\w*|handel|geschafte|shape|aufmerksamkeit)\b/,
  ],
  [
    'trouble',
    /\b(trade\w*|position\w*).*\b(problem\w*|trouble|attention|riskiest|worst|riskant\w*|gefahr\w*|sorgen|which|welchen|eye|sofort)\b|\b(attention|dringend\w*|sorgenkind|brennts|zuerst ran)\b/,
  ],
  [
    'safety',
    /\b(safe\w*|okay|ok|fine|alright|all right|all good|danger|trouble|risk\w*|risiko\w*|worr\w*|panic|concern\w*|secure|over my head|money on the line|sicher\w*|gefahr\w*|sorg\w*|bedenk\w*|alles gut|ordnung|beruhigt|aufpassen|problem\w*|kritisch|auf dem spiel|fenster gelehnt)\b/,
  ],
  [
    'result',
    /\b(pnl|p l|trading result|ahead|how did i do|profit\w*|loss\w*|losing|lose|lost|made|make|earning\w*|earned|won|gain\w*|(?<!added )up|down|red|green|doing|gewinn\w*|verlust\w*|verlor\w*|verdien\w*|gemacht|plus|minus|rot|grun|gelaufen|bilanz|kam.*trades|vorne|hinten|liefs|ergebnis\w*)\b/,
  ],
  ['result', EARNED],
  [
    'balance',
    /\b(balance|equity|trading (?:account|wallet)|how much (?:money |cash )?(?:do i have|have i got|is (?:in|on|left)|am i worth)|what am i worth|account.*worth|account value|portfolio.*worth|gesamtwert|\w*konto|kontostand|guthaben|kapital|konto\w*|wie ?viel.*(?:geld|habe?|wert|drauf))\b/,
  ],
];

/** "Is the market up today" says "up today", and is about nobody's own money. */
export const asksMarkets = (text: string): boolean =>
  /^(?:how|what|why|is|are|did)\b.*\b(?:markets?|crypto|stocks|indices|metals)\b/i.test(text.trim()) &&
  !/\b(?:i|my|me|mine|we|our)\b/i.test(text);

/** The trading account by name. Every other question about what there is means all of it. */
const TRADING = /\b(trad(?:e|es|ing)|futures|perps?|equity|handel\w*)\b/;

export function questionOf(text: string): Question | null {
  if (!text.trim() || text.length > 512 || LAST_NIGHT.test(text.trim())) return null;
  // What they keep apart, by its name on the screen, and not "am I safe".
  if (/^safe money[?.!]?$/i.test(text.trim())) return null;
  const raw = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss')
    .replace(/\b(today|yesterday)['’]s\b/g, '$1')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
  const t = raw
    .replace(
      /^(?:(?:hey|hi|um+|uh+|erm|ah+|ahm+|also|mal|kurz|bitte|so|well|okay|ok|sag mal|sag mir|tell me|can you tell me|please|actually|sorry) )+/,
      '',
    )
    .replace(/^.*\b(?:no i mean|i meant|sorry|actually|nein ich mein|ich meinte|korrektur) /, '');
  const de = GERMAN.test(raw);
  const deposit = /\b(deposits?|einzahlung\w*)\b/.test(t);
  const withdrawal = /\b(withdrawals?|auszahlung\w*)\b/.test(t);
  const q = (intent: Intent): Question => ({
    intent,
    de,
    ...((intent === 'safety' || intent === 'sleep') &&
    /^(?:am i (?:safe|ok|okay)|can i (?:sleep|go to bed|walk away)|bin ich (?:noch )?sicher|kann ich (?:beruhigt )?schlafen)(?: (?:now|right now|tonight|gehen|jetzt))?$/.test(
      t,
    )
      ? { direct: true }
      : {}),
    ...(intent === 'orders' && /\blimits?\b/.test(t) ? { limits: true } : {}),
    ...(intent === 'balance' && TRADING.test(t) ? { trading: true as const } : {}),
    ...(intent === 'transfers' && deposit !== withdrawal ? { move: deposit ? 'deposit' : ('withdraw' as const) } : {}),
    when: /\b(yesterday|gestern)\b/.test(t)
      ? 'yesterday'
      : /\b(today|heute)\b/.test(t)
        ? 'today'
        : /\b(this week|diese\w* woche)\b/.test(t)
          ? 'this week'
          : /\b(last week|letzte\w* woche)\b/.test(t)
            ? 'last week'
            : 'week',
  });
  const asking = START.test(t) || text.includes('?');
  if (/\b(euros?|eur|gbp|pounds?|rupiah|jpy|yen)\b/.test(t)) return asking ? { ...q('unknown'), currency: true } : null;
  if (/\bmorgen\b/.test(t) && !/\b(bis morgen|reinschau\w*)\b/.test(t)) return q('unknown');
  if (asksAdvice(text)) return { ...q('unknown'), advice: true };
  if (UNSUPPORTED.test(t)) return asking || de ? q('unknown') : null;
  if (
    /\b(should i|would you|will you|would it|can i|could i) (buy|sell|short|long|close|send|trade)\b/.test(t) &&
    !/\b(sleep|laptop|computer|browser|tab|app)\b/.test(t)
  )
    return q('unknown');
  if (
    /\b(?:how much|what)\b.*\b(?:can|could|might|would|do) i (?:still )?(?:lose|risk)\b|\b(?:max(?:imum)? loss|worst case|if .*stops? (?:fire|hit)|how much risk|am i risking|total risk|how much would|how much could i make)\b/.test(
      t,
    )
  )
    return null;
  // Leave negated instructions to the existing refusal, including “don't cancel all orders”.
  if (!asking && /^(?:dont|do not|never|not|nicht|niemals)\b/.test(t)) return null;
  if (ACTION.test(t) && !asking && !t.startsWith('uberweisung')) return null;
  if (/^(?:can|could|will|would) you (?:buy|sell|send|close|transfer|move|set|cancel)\b/.test(t) && !text.includes('?')) return null;
  // Keep existing shortcuts, explanations, market scenarios and time ranges with their own readers.
  if (
    // The one that lost most of those that are over, beside "best trade".
    /^(?:my |the )?worst trade(?: ever)?$/.test(t) ||
    /^(what if|was wenn|how (?:do|can) i|what (?:is|are) (?:a |an |the )?(?:stop|funding|liquidation|margin|fees?)\b|why|warum|how (?:is|are) \w+ doing)|\b(?:break even|next funding|funding rate|per day|a day|best (?:trade|day)|worst day|refused|rejected|failed|declined|alert\w*)\b/.test(
      t,
    )
  )
    return null;
  if (!asking && !/\s/.test(t)) return null;
  if (
    /\b(?:is (?:it|this|my \w+) safe to|is (?:this|my) (?:bank|wallet|account|exchange|password|device|login) secure|kann ich sicher (?:kaufen|verkaufen))\b/.test(
      t,
    )
  )
    return q('unknown');
  if (
    /^(?:my )?(?:fees?|funding|profit|pnl|balance|open orders|orders|withdrawable|today|can i withdraw)(?: paid)?(?: today| yesterday| this week| last week| (?:last )?7 days)?$/.test(
      t,
    )
  )
    return null;
  const intent = RULES.find(([, re]) => re.test(t))?.[0];
  if (!intent) return de && asking ? q('unknown') : null;
  // The screens say themselves that nobody knows it, and they say it in English.
  if ((intent === 'result' || intent === 'fees' || intent === 'funding') && asksNoPast(text)) return de ? q('unknown') : null;
  if (
    /\b(?:buy|sell|long|short|withdraw|send|close|cancel|kaufen|verkaufen|schliessen)\b/.test(t) &&
    /\b(?:should we|recommend|if i|wenn ich|soll ich|sollte ich)\b/.test(t)
  )
    return q('unknown');
  if (
    !asking &&
    !de &&
    /^(?:stop|protect|risk|funding|fees?|pnl|profit|liquidation|liq|balance|orders?)\b/.test(t) &&
    !/\b(?:my|i|me|so far)\b/.test(t)
  )
    return null;
  if (!asking && !de && /^(?:show|list|find|go to|help|edit|check|read)\b/.test(t)) return null;
  if (
    intent === 'runway' &&
    !/\b(money|cash|savings|spend\w*|costs?|expenses?|living|rent|live|stretch|get by|runway|last|mon\w*|geld|\w*geld|leben\w*|ausgabe\w*|rucklagen|alltag|haushalt\w*|polster|runden)\b/.test(
      t,
    )
  )
    return null;
  if (
    /\b(?:fees?|funding|costs?|profit|loss|gebuhr\w*|gewinn\w*)\b/.test(t) &&
    /\b(would|might|will|could|if|wenn|wurde|werde)\b/.test(t) &&
    !/\b(already|paid|received|gezahlt|bezahlt|abgezogen)\b/.test(t)
  )
    return q('unknown');
  if (
    /\b(?:fees?|funding|profit|loss)\b/.test(t) &&
    /\b(?:yesterday and today|today and yesterday|gestern und heute|heute und gestern)\b/.test(t)
  )
    return q('unknown');
  if (
    (intent === 'fees' || intent === 'funding' || intent === 'result') &&
    /\b(?:last trade|this trade|this order|last order|per trade|letzten trade|diesem trade|pro trade|withdrawal fee|deposit fee)\b/.test(t)
  )
    return null;
  if (
    !asking &&
    !de &&
    !/\b(which|current|position|my|me|i|any|all|still|please|check|safe|sleep|trouble|risk|enough|waiting|remaining|money|fees|paid)\b/.test(
      t,
    )
  )
    return null;
  if (/\b(?:month|year|since|ago|ever|all time|jahr\w*|seit|montag|monday|weekend|wochenende)\b/.test(t) && intent !== 'runway')
    return null;
  if (
    /\b(?:two|three|four|five|six|eight|nine|ten|zwei|drei|vier|funf|sechs|acht|neun|zehn) (?:days?|tage\w*|weeks?|wochen)\b/.test(t) &&
    intent !== 'runway'
  )
    return null;
  if (/\d|%/.test(t.replace(/\b7 (?:days|tage\w*)\b/, ''))) return null;
  return q(intent);
}
