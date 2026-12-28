/**
 * The phrases of a trade, in English and German. Each rule takes some words out of the sentence and leaves one mark for what they say, the longest
 * phrases first, so that "get me out if it drops 3 percent" is a stop before "out", "if" or "drops" could mean something else. What is left over at
 * the end says nothing about an order, or it is a word nobody here knows, and `talk.ts` decides what that means.
 */
import { ONE as UNIT } from './seen';
import { KNOWN_WORDS, type Figure, type Taken } from './talk-words';

export type Act =
  'buy' | 'long' | 'short' | 'sell' | 'close' | 'add' | 'double' | 'flip' | 'cancel' | 'leverage' | 'margin' | 'change' | 'protect';
/** Where a stop or a target goes: the number of its figure, "entry", "none", or null where no price was said. */
export type Aim =
  | {
      readonly fig: number;
      readonly off?: true;
      /** "Up 1 %", "500 lower": from where it is now. */ readonly rel?:
        'up' | 'down' | /** Towards the price, away from it. */ 'near' | 'far';
      /** "Move it up 500", "up 48,000": where to, if it could be the price. */ readonly or?: 'price';
    }
  | 'entry'
  | 'none'
  | null;
export interface When {
  readonly coin: number | null;
  readonly fig: number;
  readonly way: 'up' | 'down' | null;
  /** The figure is how far, and not where to. */
  readonly by: boolean;
  /** "If it drops 20": it could be either. */
  readonly near?: true;
  /** "8 % in profit", "at 3 % loss": of the trade, whichever way it goes. */
  readonly made?: 'won' | 'lost';
  /** "If I'm down 30 dollars": money made or lost on the trade, and not how far the price goes. `maybe`: "if it's down 30 dollars". */
  readonly purse?: true | 'maybe';
}
export type Group =
  | 'all'
  | 'losing'
  | 'winning'
  | 'longs'
  | 'shorts'
  | 'biggest'
  | 'smallest'
  | 'worst'
  | 'best'
  | 'bare'
  | 'stock'
  | 'crypto'
  | 'metal'
  | 'commodity'
  | 'index'
  | 'currency'
  | 'coins';
export type Mark =
  /** `weak`: a word like "get" or "put", which says buy only beside an amount and a market. `gone`: "I'm out", which is everything there is. */
  | { k: 'act'; act: Act; weak?: true; way?: 'in' | 'out'; gone?: true }
  | {
      k: 'level';
      what: 'stop' | 'target';
      at: Aim;
      coin: number | null;
      all?: true;
      trail?: true;
      /** "Take profit", which is also a deed. */ take?: true;
    }
  | { k: 'when'; when: When }
  | { k: 'exit'; when?: When; at?: number }
  | { k: 'size'; fig: number; free?: true; /** One's own money, and not how large the trade is: "200 margin at 5x". */ own?: true }
  | { k: 'risk'; fig: number }
  | { k: 'lev'; fig: number | 'most' }
  | { k: 'part'; fig: number | 'all' | 'rest' | 'some' }
  /** Smaller, and not gone: it needs to be said by how much. */
  | { k: 'less' }
  | { k: 'limit'; fig: number; edge?: true; money?: true; readonly um?: true }
  | {
      k: 'which';
      others?: true;
      /** "The loser": one of them. */ one?: true;
      which: Group;
      /** "My worst long": of these only. */ also?: readonly Group[];
    }
  /** Left out. `of`: "but not my winners". `rest`: "leave the rest running". */
  | { k: 'but'; coins: readonly number[]; of?: Group; rest?: true }
  /** "Down to 20 %", "all but half": so much of it stays. */
  | { k: 'left'; fig: number }
  /** Something here can't be told, and it could change the order. */
  | { k: 'odd' }
  | { k: 'not'; coin: number }
  /** A trade that is there. `sure`: it says so itself ("my btc", "the btc trade"), and isn't only "the btc". */
  | { k: 'held'; side: 'long' | 'short' | null; coin: number | null; sure?: true }
  | { k: 'side'; side: 'long' | 'short'; coin: number | null }
  | { k: 'own' }
  /** Money that is there: "I've 7300 free". Then "20% of it" is of that. */
  | { k: 'have' }
  /** "So that it doesn't get liquidated." */
  | { k: 'safe' }
  /** Where they think it is going. The market in it may be the one meant. */
  | { k: 'talk'; coin: number | null; way?: 'up' | 'down'; /** How it moves today, and not what they expect. */ fact?: true }
  | { k: 'more' }
  | { k: 'each' }
  | { k: 'market' }
  | { k: 'orders'; all: boolean; coin: number | null; side: 'buy' | 'sell' | null; at: number | null }
  | { k: 'fix' }
  | { k: 'reset' }
  | { k: 'gone' }
  /** What is said here is no wish: a question, a story, something they don't want. `soft`: "can I …", an order if it says everything one needs. */
  | {
      k: 'idle';
      over: 'clause' | 'sentence';
      soft?: true;
      /** A question: what stood before it in the same sentence belongs to it. */ ask?: true;
      /** "Don't buy": an order, and not wanted. */ no?: true;
    }
  | { k: 'tell' }
  /** Something this app can't do, or not in one order: a time, a repeat, a trailing stop. */
  | { k: 'cant'; what: 'later' | 'repeat' | 'trail' | 'vague' | 'last' | 'range' | 'mode' | 'worth' | 'candle' }
  /** "Bring it up to 1540": what was just named, there. `at` null: it says only "up". */
  | { k: 'moveto'; fig: number | 'entry' }
  /** "… and the same again in ada." */
  | { k: 'again' }
  /** "Split 600 between …". */
  | { k: 'split' }
  /** "…, says my brother": what stood before it in this sentence is his. */
  | { k: 'said' }
  /** "That makes thirteen": a sum of what is there, said to be sure. */
  | { k: 'total'; fig: number }
  /** `now`: said to be what it costs today, and checked against that. */
  | { k: 'skip'; now?: number };

export interface Board {
  /** Figures a rule took and that no mark holds. */
  readonly eaten: Set<number>;
  text: string;
  readonly marks: Mark[];
  /** A copy of what was taken apart: a rule may add a figure that nobody said as a number. */
  readonly taken: Omit<Taken, 'figures'> & { readonly figures: Figure[] };
}
type Made = Mark | readonly Mark[] | string | null;
interface Rule {
  readonly re: RegExp;
  make(hit: string, b: Board, before: string, after: string): Made;
}

const N = '[NDC]\\d+',
  P = '[ND]\\d+',
  M = 'M\\d+',
  Z = 'Z\\d+';
const ART =
    '(?:the|a|an|my|our|this|that|these|those|some|any|its|his|mein(?:e[nmrs]?)?|unser(?:e[nmrs]?)?|den|dem|der|die|das|des|dies(?:e[nmrs]?)?|ein(?:e[nmrs]?)?|ne[nmrs]?|n|nen|nem|other|current|open|offene[nrsm]?|aktuelle[nrsm]?|existing|whole|entire|ganze[nrsm]?|komplette[nrsm]?|gesamte[nrsm]?|full|little|kleine[nrsm]?|small|big|grosse[nrsm]?|same|new|neue[nrsm]?|dreckige[nrsm]?|damn|fucking|stupid|scheiss|blöde[nrsm]?|bloede[nrsm]?)',
  NOUN =
    '(?:trades?|positions?|positionen|posis?|ones?|things?|dings?|zeugs?|stuff|bags?|holdings?|coins?|stocks?|aktien?|shares?|investments?|deals?|bets?|perps?|futures?|stake|exposure|krams?|teil|sache|plays?|tokens?|anteile?|dinger|bestand|bestaende|stueck|kurs|seite|side)',
  PREP =
    '(?:on|for|of|in|from|under|with|at|to|into|bei|beim|fuer|auf|vom|von|am|im|zum|an|unter|aus|fuers|aufs|ins|zu|against|over|behind|hinter|around|meinerseits)';
/** A market with what stands around its name: "on my open BTC long position". */
const OF = `(?:${PREP} )*(?:${ART} )*${M}(?: (?:longs?|shorts?|${NOUN}|here|itself|there|da|hier|${ART} (?:${NOUN}|longs?|shorts?)))*`;
const FILLS =
  '(?:please|pls|plz|bitte|mal|ma|mol|maybe|just|kindly|now|jetzt|gleich|direkt|direct|directly|then|dann|also|auch|einfach|simply|like|so|right|away|schnell|quickly|quick|asap|sofort|immediately|straight|instead|stattdessen|lieber|rather|actually|eigentlich|halt|doch|eben|wieder|again|back|zurueck|kurz|bissl|bisschen|bisserl|a bit|ein bisschen|nur|only|noch|yet|already|schon|there|da|hier|here|too|yeah|okay|ok|well|um|uh|uhm|er|erm|aeh|aehm|eh|hm|hmm|ja|na|naja|nu|und|and|safely|for me|fuer mich|mir|me|uns|us|mich|really|wirklich|automatically|automatisch|tight|knapp|about|around|circa|ca|roughly|ungefaehr|etwa|rund|exactly|genau|exakt|precisely|all the way|ganz|completely|komplett|vollstaendig|fully|entirely|total|for now|erstmal|fuers erste|today|heute|tonight|heut)';
const LINK = `(?:(?:at|to|by|is|balance|remainder|of|around|about|right|just|like|maybe|my|mein|meinen|meinem|say|sagen wir|auf|bei|zu|von|vom|on|for|in|an|um|steht|sits|sit|goes|go|going|should be|should|be|needs to be|comes|kommt|soll|sollte|sein|direkt|gleich|genau|so|mal|set|down|up|runter|hoch|rauf|rein|nach|then|also|the|a|an|einen|einem|den|dem|die|price|level|preis|kurs|marke|mark|bis|dann|nochmal|jetzt|now|with|mit|another|further|weitere|,|bitte|please|immediately|straight|direct|instead|it|me|out|mich|es|aus|raus|ihn|sie|them|there|hier|da|here|over|only|nur|er|der|loss|order|orders|somewhere|irgendwo|hin|exactly|as|want|i|ich|will|haette|gern|gerne|place|placed|put|setzen|setz|liegt|liegen|machen|mach|roughly|ungefaehr|etwa|knapp|circa|ca|new|neu|value|a price of|the price of|einem preis von|einem kurs von|um die|not|minus|plus|unten|oben|drauf|hits|when|if|wenn|or|both|beide|moved|move|raised|lowered|pulled|kannst|kann|du|can|you|sicherheitshalber|safe|only|percent|even|now|less|low|lower|high|higher|tight|tighter|closer|wider|enger|weiter|tiefer|hoeher|naeher|knapper|more|less|rest|remainder|remaining|haelfte|half|nauf|nuff|nuf|nunter|nunner|ziehst|zieh|ziehe|ziehen|setzt|setze|machst|stellst|stell|schieb|schiebst|hebst|legst|leg|mol) )*`;
const BELOW =
    '(?:below|under|underneath|beneath|lower|less|away|down|off|out|back|drunter|darunter|unterhalb|tiefer|runter|abstand|distance|entfernt|weg|unter|vom)',
  ABOVE =
    '(?:above|over|higher|more|drueber|darueber|oberhalb|hoeher|ueber|rauf|hoch|gain|gewinn|plus|profit|up|im plus|in profit|im gewinn)',
  THERE =
    '(?:(?:the |my |our |this |that |dem |den |der |vom |von |its |from |of |meinem |meinen |to )*(?:entry(?: price)?|einstieg(?:skurs|spreis)?|einstiegs? ?(?:kurs|preis)|einstand(?:skurs|spreis)?|price|preis|kurs|market|markt|here|hier|now|jetzt|there|current(?: price)?|aktuellen? (?:kurs|preis)|it|that|this|dem|da|entry|buy price|kaufpreis|breakeven))';
/** "Below entry", "from here", "vom Kurs". */
const FROM = `(?: (?:${BELOW}|${ABOVE})(?: ${THERE})?| (?:from|vom|von|to|zum|of) ${THERE}|(?: ${THERE}))?`;
const EVEN =
  '(?:breakeven|(?:average |avg |original )?(?:purchase|buying|opening|cost|average|avg|fill|filled|buy|bought|acquisition) (?:price|level|point|cost)|(?:what|where) i (?:bought|got|opened|entered|started)(?: (?:it|in|at|for))*|cost|kaufniveau|einstiegsniveau|einstandspreis|durchschnittspreis|entry(?: price)?|einstand(?:skurs|spreis|s)?|einstieg(?:skurs|spreis|s)?|einstiegs (?:kurs|preis)|plus minus null|null auf null|what i (?:paid|bought (?:it )?(?:at|for))|where i (?:got|came|bought|went) (?:it )?in|my buy price|kaufpreis|kaufkurs|cost(?: basis)?|zero loss|be|b e|eingangskurs)';
const STOP =
    '(?:(?:hard |tight |mental |harten? |engen |festen |knappen |kleinen |new |neuen |protective |schuetzenden )*(?:stoploss(?:es)?(?: order)?|stops?(?: orders?)?|sl|s l|sls|verlustgrenze|verlustbremse|notbremse|reissleine|safety net|auto ?sell|autoclose|absicherung|sicherheitsnetz))',
  TARGET =
    '(?:(?:profit |price |kurs |gewinn |new |neues? |first |erstes? )*(?:targets?|profit (?:orders?|takers?|exits?|taking orders?|taking|limits?|goals?|levels?|marks?)|takeprofit limits?|verkaufsziele?|zielkurse?|ziel ?preise?|zielmarken?|gewinn ?marken?|ziele?|kursziele?|gewinnziele?|takeprofits?(?: orders?)?|tps?|t p|profit take|gewinnmitnahmen?|exit target|tee pee|goal))',
  EXITS = `(?:${STOP}|${TARGET})`;
const SETS =
  '(?:(?:set|sets|put|place|add|move|raise|lower|change|bring|slide|shift|drag|pull|push|drop|take|trail|tighten|widen|loosen|adjust|update|bump|stick|reduce|increase|amend|revise|wind|crank|nudge|hike|hoist|lift|ratchet|jack|notch|walk|roll|reset|fix|pin|park|lock|enter|make|leave|korrigier|korrigiere|versetz|versetze|verleg|verlege|rueck|ruecke|platzier|platziere|fixier|fixiere|chuck|slap|throw|attach|use|have|keep|give me|want|need|setz|setze|setzen|setzt|mach|mache|machen|leg|lege|legen|zieh|ziehe|ziehen|ziehst|schieb|schiebe|verschieb|verschiebe|stell|stelle|aender|aendere|pack|packe|hau|gib|heb|hebe|senk|senke|nimm|tu|tue|reduzier|erhoeh|erhoehe|with|mit|and|und|a|an|the|my|its|einen|einem|einer|eine|ein|nen|nem|ne|n|den|dem|die|das|der|mein|meinen|meine|mir|me|also|auch|then|dann|please|bitte|mal|ma|mol|direkt|gleich|,|on|for|bei|fuer|include|incl|inklusive|plus|just|now|jetzt|noch|up|there|da|hier|in|i|ich|will|want|would|like|to|haette|gern|gerne|moechte|lets|let|can|you|could|kannst|koenntest|du|got|having) )*';

const DOWN_WORDS =
    'falls?|fall|falling|drops?|dropping|dips?|dipping|sinks?|plunges?|plummets?|tumbles?|sheds?|bleeds?|craters?|nosedives?|fades?|retreats?|corrects?|wicks? down|purzelt|plumpst|stuerzt|kracht|knickt ein|korrigiert|broeckelt|schmiert|wegbricht|tanks?|tanking|crash(?:es|ing)?|slips?|slides?|dumps?|dumping|dumpt|loses?|losing|lost|declines?|retraces?|retraced|pullback|runterdumpt|abdumpt|abkacken|absacken|faellt|fallen|falle|fiele|sinkt|sinken|droppt|dropt|droppen|dippt|dippen|rutscht|rutschen|runtergeht|heruntergeht|unterschreitet|unterbietet|runterkommt|runterfaellt|abschmiert|verliert|verlieren|crasht|abkackt|absackt|einbricht|nachgibt|abstuerzt|zurueckkommt|zurueckfaellt|below|under|beneath|underneath|down|lower|unter|unterhalb|runter|herunter|drunter|darunter|tiefer|unten|minus|south|downside|red|cheaper|billiger|guenstiger|sub|less',
  UP_WORDS =
    'rises?|rising|soars?|surges?|shoots?|shooting|flies|rockets?|moons?|recovers?|erholt|anzieht|zieht an|explodiert|abgeht|hochschiesst|hochzieht|raufzieht|fliegt|climbs?|climbing|jumps?|pumps?|pumping|pumpt|pumpen|rallies|rally|gains?|spikes?|reclaims?|reclaimed|steigt|steigen|stiege|klettert|hochgeht|raufgeht|raufkommt|springt|schiesst|knackt|durchbricht|above|over|past|up|higher|ueber|oberhalb|hoch|rauf|hoeher|oben|plus|through|north|profit|gewinn|drueber|darueber|exceeds?|tops?|surpass(?:es)?|zulegt|ueberschreitet|uebersteigt|breakout|raufpumpt|hochpumpt|zulegen|upside|beyond|durch|ausbricht|uebertrifft|ueberspringt',
  FLAT_WORDS =
    'hits?|hitting|reach(?:es|ing)?|touch(?:es|ing)?|gets?|getting|goes|go|going|comes?|coming|trades?|trading|is|are|was|be|gets?|stands?|sits?|moves?|breaks?|breaking|clears?|clearing|takes? out|cross(?:es|ing)?|breakt|breaken|crackt|cracks?|toucht|dippt|sieht|sehen|schafft|packt|anpeilt|ankratzt|bottoms?|settles?|dives?|revisits?|tickt|ticks?|streift|kratzt|schlaegt|markiert|anlaeuft|ansteuert|pops?|popping|ripping|rips?|jumps?|flushes|taps?|lands?|prints?|sees?|geht|gehen|ginge|kommt|kommen|kaeme|ist|sind|waere|steht|stehen|stuende|erreicht|erreichen|beruehrt|trifft|bricht|liegt|macht|notiert|hat|haette|has|makes?|makt|wird|landet|anfasst|antestet|testet|tests?|bounces?|closes?|schliesst|opens?|holds?|haelt|stays?|bleibt|faengt|zurueckgeht|ankommt|bringt|bringen|kosten|wert|worth|fetch(?:es)?|brings?|reclaimt|erklimmt|passiert|unterwegs|marschiert|wandert|krabbelt|tag(?:s|ged)?|hittet|kostet|costs?|its|es|er|sie|it|he|dreht|drueckt',
  SMALL_WORDS =
    'to|at|around|about|near|the|a|an|by|of|on|in|auf|bei|an|um|die|den|der|das|dem|zu|im|am|vom|like|roughly|exactly|genau|mark|marke|level|mal|mind|another|further|weitere|weiteren|nochmal|full|volle|price|preis|kurs|or|so|back|again|wieder|zurueck|even|ever|then|now|dann|really|just|should|will|would|does|soll|sollte|noch|weiter|further|more|all|way|der|circa|ca|ungefaehr|etwa|rund|knapp|say|sagen|wir|maybe|vielleicht|only|nur|erst|please|bitte|and|und|first|once|jemals|irgendwann|market|markt|doch|got|down|area|bereich|from|von|than|als|hour|day|close|daily|hourly|somewhere|irgendwo|mehr|bisschen|bissl|richtung|towards?|wirklich|tatsaechlich|heute|today|soon|its|ganze[nrsm]?|jetzt|nun|minus',
  TAIL_WORDS =
    'breakt|breaken|crackt|reisst|sieht|toucht|schafft|packt|ankratzt|raufmacht|runtermacht|bringen|bringt|kosten|reclaimed|reclaimt|raufpumpt|hochpumpt|runterdumpt|pumpen|dumpen|ueberschreitet|unterschreitet|uebersteigt|drunter ist|drueber ist|wert ist|wert sind|erklimmt|passiert|sind|knacken|erreichen|liegen|stehen|kommen|obigeht|faellt|fallen|sinkt|steigt|geht|kommt|ist|steht|liegt|erreicht|dropt|droppt|dippt|dipt|dippen|rutscht|runtergeht|runterkommt|heruntergeht|runter|hochgeht|hoch|raufgeht|rauf|hittet|hit|beruehrt|knackt|pumpt|dumpt|crasht|bricht|durchbricht|landet|abschmiert|verliert|notiert|faengt|trifft|kostet|zurueckkommt|zurueckgeht|zurueckfaellt|ausbricht|abfaellt|absackt|nachgibt|einbricht|anfasst|antestet|testet|hinfaellt|macht|hat|wird|waere|hinkommt|zulegt|schliesst|up|down|lower|higher|or|below|less|under|above|more|again|wieder|im|in|the|red|minus|plus|gewinn|profit|loss|verlust|from|here|hier|now|there|unten|oben|drunter|darunter|drueber|darueber|tiefer|hoeher|oder|vom|von|jetzt|gefallen|gestiegen|gesunken|wert|worth|mark|marke|auf|at|all|mal|sollte|fallen|steigen|sinken|gehen|on|it|bucks|entry|einstieg|kurs|preis|current|aktuellen|den|dem|meinen|my|price|area|bereich|level|first|einmal|nochmal|weiter';
const IF =
  '(?:(?:but|and|only|just|aber|und|nur|erst|then|dann|,|even|ausser|except|genau|bitte|please|like|eben|halt) )*(?:wenns|sobalds|obs|as and when|if and when|if ever|soon as|the instant|the very moment|each time|any time|anytime|on the day|by the time|let|wait for|wait till|wait until|wait til|waiting for|warte bis|warten bis|wart bis|warte auf|wart auf|warte dass|assuming|given that|in dem augenblick wo|in dem augenblick|im moment wo|im falle dass|im fall dass|fuer den fall dass|ab dem moment|ab dem zeitpunkt|dann wenn|immer wenn|if|when|whenever|once|as soon as|as soon|the moment|the second|the minute|in case|in the event|should|unless and until|wenn|falls|sobald|sollte|sowie|wann|wen|ab wenn|after|nachdem|until|til|till|bis|provided|when ever|solange bis|for when|in dem moment wo|waehrend)(?: (?:that|and when|ever|and only if|und nur wenn|dass|the|it|its|then|dann))*';
/** Who or what moves, beside the market itself: "it", "der Kurs", "die Position". */
const IT =
  '(?:it|this|that|the price|its price|prices?|the market|the coin|the stock|the trade|the position|this one|that one|the thing|things|es|er|sie|der|die|das|dies|der kurs|der preis|kurs|preis|der wert|i|ich|we|wir|im|were|its|itll|itd|theyre|they|der markt|die position|der trade|das ding|die aktie|der coin|man|the whole thing|the price of it|der ganze trade|price of|the price of|der preis von|der kurs von|der kurs vom|price for|preis fuer|shit|stuff)';
const MOVE = `(?:(?:${DOWN_WORDS}|${UP_WORDS}|${FLAT_WORDS}|${SMALL_WORDS}) )*`,
  AFTER = `(?: (?:on the way (?:up|down)|auf dem weg (?:nach oben|nach unten|hoch|runter)|${TAIL_WORDS}|per (?:coin|unit|share)|a (?:coin|share)|first|erst|at some point|irgendwann|for (?:a|the) (?:second|minute|moment)))*`;
const DOWN_RE = new RegExp(` (?:${DOWN_WORDS}) `),
  UP_RE = new RegExp(` (?:${UP_WORDS}) `);
const WHEN = `${IF} (?:(?:${IT} )*(?:${ART} )*${M}(?: (?:s|${NOUN}|kurs|preis|price|stock))* |(?:${IT} )+)?${MOVE}${N}${AFTER}`;

const EXIT = (() => {
  const it =
    '(?:it|that|this|them|everything|all|the lot|the thing|the trade|the position|the whole thing|half|es|das|die|den|der|ihn|sie|alles|den trade|die position|der trade|den long|den short|the long|the short|the whole position|all of it|the coins|die coins|das ding|das zeug|das ganze|ich|me|us|mich|uns|him|her)';
  return `(?:(?:then|and|und|dann|just|automatically|automatisch|immediately|sofort|please|bitte|soll|will|want to|wanna|i|ich|to|want|lets|also|please|let|,|so|but|aber|will ich|moechte ich|moechte|wuerde|id like to|id|you|du|kannst|can|auch|gleich|direkt|wieder|again|soll es|sollen|es|sie|er|have|is|to be|must|muss|should|sollte|wird|gehts|just|nur|falls noetig|get|got|make|sure|to) )*(?:(?:get|take|pull|bring|kick|yank|drag|let|want|throw|bail)(?: me| us| it| myself)*(?: the hell| the fuck| tf| right)? out(?: of (?:${it}|there|here))?|bail(?: me| us)?(?: out)?(?: of ${it})?|close(?: ${it})*(?: out| down| up)?(?: ${it})?|exit(?: ${it})?|sell(?: ${it})*(?: off| out| again)?|dump(?: ${it})?|cut(?: ${it}| my loss(?:es)?| the loss(?:es)?| losses)*(?: loose| out)?|cash(?: me| it)? out|end ${it}|kill ${it}|stop(?: ${it})? out|stop ${it}|(?:i|im|i am|we|were)(?: want| wanna be| want to be| wanna)? (?:out|gone)|(?:want|wanna be) out|(?:hol|nimm|zieh|bring|lass|schmeiss|kick|werf|wirf)(?:e)?(?: (?:${it}))*(?: da)? raus|raus(?: (?:damit|da|hier|aus ${it}|mit ${it}))*|rausgehen|raus gehen|geh(?:e)?(?: ich)? raus|aussteigen|steig(?:e)?(?: ich)? aus|verkauf(?:e|en|t|st|ts)?(?: (?:${it}|wieder|werden|sofort))*|(?:geschlossen|zugemacht|verkauft|beendet|rausgeschmissen|dichtgemacht)(?: werden| wird)?|(?:be |to be |get |gets |to get )?(?:sold|closed)(?: out| off)?|schliess(?:e|en|t)?(?: ${it})*|mach(?:e|en|s|st)?(?: ${it})* (?:zu|dicht)|zumachen|zu machen|dichtmachen|dicht machen|glattstellen|glatt stellen|stell(?:e|s)?(?: ${it})? glatt|beende(?:n)?(?: ${it})?|zu|weg damit|out|end it|done|take (?:it|the (?:money|profit|gains?|win)|profits?|my profits?)(?: off| and run)?|takeprofit|nimm(?: ich)? (?:den |die |meinen? )?(?:profit|gewinne?)(?: mit)?|(?:den |die )?(?:profit|gewinne?) (?:mitnehmen|nehmen|sichern|einsacken)|cash in|book it|auto ?sell|autoclose|liquidate(?: ${it})?|unwind(?: ${it})?|flatten(?: ${it})?|abstossen|loswerden|stopp(?:e)? ${it})`;
})();

const num = (hit: string, re: RegExp): number | null => {
  const m = re.exec(hit);
  return m ? Number(m[1]) : null;
};
const coinIn = (hit: string): number | null => num(hit, /M(\d+)/);
const figIn = (hit: string): number | null => num(hit, /[NDCXRFST](\d+)/);
const lastOf = (hit: string): number => Number([...hit.matchAll(/[NDCS](\d+)/g)].at(-1)![1]);
const lastFig = (hit: string): number | null => {
  const all = [...hit.matchAll(/[NDC](\d+)/g)];
  return all.length ? Number(all.at(-1)![1]) : null;
};
const markIn = (hit: string, b: Board, k: Mark['k']): Mark | null => {
  for (const [, n] of hit.matchAll(/Z(\d+)/g)) if (b.marks[Number(n)]?.k === k) return b.marks[Number(n)]!;
  return null;
};
export const wayOf = (words: string): 'up' | 'down' | null => {
  const t = ` ${words} `,
    d = DOWN_RE.test(t),
    u = UP_RE.test(t.replace(/ (?:pull|get|gets|comes|is|be) (?:up|back up) /g, ' '));
  // "Drops back over", "comes down to": the last word that says a way counts.
  if (d && u) {
    const at = (re: string): number => Math.max(-1, ...[...t.matchAll(new RegExp(` (?:${re})(?= )`, 'g'))].map((m) => m.index));
    return at('below|under|unter|beneath|unterhalb|down|runter') > at('above|over|ueber|past|oberhalb')
      ? 'down'
      : at('above|over|ueber|past|oberhalb') >= 0
        ? 'up'
        : 'down';
  }
  return d ? 'down' : u ? 'up' : null;
};
/** A bare number that can only be money: nobody has earned a price. */
const asMoney = (b: Board, fig: number): number => {
  const all = b.taken.figures as (typeof b.taken.figures)[number][],
    f = all[fig]!;
  if (f.is === 'N') all[fig] = { ...f, is: 'D' };
  return fig;
};
/** Reads what happens in words like "if btc drops below N0". */
const LOST0 =
    '(?:down|lose|loses|losing|lost|minus|loss|losses|behind|verlier\\w*|verloren|verlust\\w*|miese\\w*|hinten|in the red|in the hole|im roten|draufzahl\\w*)',
  WON0 =
    '(?:up|ahead|make|makes|making|made|win|wins|winning|won|gain|gains|gained|earn|earned|earning|profit|profits|gewinn\\w*|gewonnen|plus|vorne|verdien\\w*|gemacht|in the green|im gruenen)';
/** "Once I'm up 60 bucks", "at a 30 dollar loss": which way, and whose. */
function purseOf(words: string): { made: 'won' | 'lost'; purse: true | 'maybe' } | null {
  // "Until I'm up 50": nobody is up a price.
  const mine =
    / (?:i|im|ive|we|were|weve|ich|wir)(?: (?:am|are|have|bin|hab|habe|haben|like|about|around|at least|mindestens|so|roughly|etwa|ca|just|nur|only))* (?:up|down|made|make|ahead|earned|earn|won|win|lost|lose|gained)(?: (?:like|about|around|another|at least|mindestens|so|roughly|etwa|ca|just|nur|only))* N\d+ $/.test(
      ` ${words.trim()} `,
    ) ||
    / (?:ich|wir)(?: (?:so|etwa|ca|mindestens|nur|mit))* N\d+ (?:im plus|im minus|im gewinn|plus|minus|gewinn|verlust|verdient|gewonnen|gemacht|verloren)(?: (?:bin|habe?|mache?|sind|haben))? $/.test(
      ` ${words.trim()} `,
    );
  if (/ C\d/.test(words) || (!mine && (!/ D\d/.test(words) || / N\d/.test(words)))) return null;
  const w = ` ${words} `.replace(/ {2,}/g, ' '),
    lost = new RegExp(` ${LOST0} `).test(w),
    won = new RegExp(` ${WON0} `).test(w);
  if (
    lost === won ||
    / (?:drop\w*|fall\w*|dip\w*|sink\w*|rise\w*|climb\w*|jump\w*|faellt|steigt|sinkt|price|preis|kurs|below|above|under|over|unter|ueber|to|auf|goes|geht|unter|runter|hoch) /.test(
      w,
    )
  )
    return null;
  const made = lost ? ('lost' as const) : ('won' as const),
    me = / (?:i|im|ive|id|ill|we|were|weve|ich|wir|me|mir|my|mein\w*|bin|hab|habe|trade|position) /.test(w),
    noun = / (?:loss|losses|verlust|miese|minus|profit|profits|gewinn|plus|gain|in the red|in the green|in the hole) /.test(w);
  return { made, purse: me || noun ? true : 'maybe' };
}
function whenOf(hit: string): When | null {
  const fig = lastFig(hit);
  if (fig === null) return null;
  const own = purseOf(hit.replace(new RegExp(`(?: (?:on|in|bei|mit|with|auf))?(?: (?:the|my|den|dem|der|mein\\w*))* ?${M}`, 'g'), ' '));
  if (own) return { coin: coinIn(hit), fig, way: null, by: true, ...own };
  const words = hit.replace(new RegExp(` ?${M}`, 'g'), ' '),
    unit = /([NDC])\d+/.exec(words)?.[1],
    by =
      unit === 'C' ||
      / (?:by|um|another|further|weitere|weiteren|nochmal) (?:(?!(?:auf|bei|to|at|unter|ueber|below|above|under|over|zu) )\w+ ){0,2}[NDC]\d/.test(
        words,
      ) ||
      (new RegExp(`(?:drops?|falls?|loses?|gains?|rises?|jumps?|climbs?|down|up|verliert|dips?) [ND]\\d`).test(words) &&
        /D\d/.test(words) &&
        false);
  const near =
    !by &&
    /(?:drops?|dropped|falls?|falling|dips?|sinks?|tanks?|loses?|slips?|rises?|gains?|climbs?|jumps?|pumps?|(?:goes|gets|is|its) (?:up|down)|verliert|faellt|steigt|sinkt|rutscht|dumpt|pumpt|zulegt|(?:runter|hoch|rauf)(?:geht)?)(?: (?:like|about|around|another|etwa|so|circa|ca|maybe|even|say))* [ND]\d/.test(
      words,
    );
  const made0 = !by
    ? null
    : / (?:in profit|profit|im plus|im gewinn|gewinn|in the green|im gruenen|gain|of gains?) /.test(` ${words} `)
      ? 'won'
      : / (?:loss|verlust|im minus|in the red|im roten|miesen|im verlust) /.test(` ${words} `)
        ? 'lost'
        : null;
  return {
    coin: coinIn(hit),
    fig,
    way:
      wayOf(words.replace(/[NDC]\d+/g, ' ')) ?? (by && / (?:is|are|be|its|gets|get|comes) (?:back )?up /.test(` ${words} `) ? 'up' : null),
    by,
    ...(made0 ? { made: made0 as 'won' | 'lost' } : {}),
    ...(near ? { near: true as const } : {}),
  };
}

const level = (what: 'stop' | 'target') =>
  function (hit: string): Made {
    const coin = coinIn(hit),
      fig = lastFig(hit),
      trail = /\btrail(?:ing|t|en|er)?\b/.test(hit) && fig !== null && /C\d/.test(hit) ? ({ trail: true } as const) : {},
      all =
        / (?:both|beide[nrsm]?|each|all|alle[nrsm]?|jeweils|every|jede[nrsm]?|everything) /.test(` ${hit} `) ||
        (coin === null && / (?:stops|stopps|targets) /.test(` ${hit} `))
          ? ({ all: true } as const)
          : {};
    if (fig === null) {
      if (new RegExp(` ${EVEN}(?= |$)`).test(` ${hit}`)) return { k: 'level', what, at: 'entry', coin, ...all };
      return { k: 'level', what, at: null, coin, ...all, ...trail };
    }
    // "50 dollars below", "100 drunter": how far, and not where.
    const off =
      /[ND]\d+ (?:dollars? )?(?:below|under|away|down|lower|drunter|darunter|tiefer|above|higher|drueber|darueber|hoeher|entfernt|abstand)/.test(
        hit,
      )
        ? ({ off: true } as const)
        : {};
    const bare0 =
      /(?:^| )(?:move|raise|lower|bring|shift|slide|push|pull|drag|bump|nudge|zieh\w*|\w*schieb\w*|heb\w*|senk\w*|setz\w*|mach\w*|take|hike|lift|drop) /.test(
        hit,
      ) &&
      / (?:up|down|hoch|runter|rauf|higher|lower|hoeher|tiefer)(?: (?:another|a|an|noch|nochmal|mal|like|about|etwa|so|good))* [ND]\d+$/.test(
        hit,
      );
    const how = relOf(` ${hit} `, off.off === true || bare0);
    // "Move my stop by 1 %": up or down?
    if (
      !how &&
      !('off' in off) &&
      (/ by (?:[a-z]+ ){0,2}[NDC]\d+$/.test(hit) ||
        (/(?:^| )(?:tighten|widen|loosen) /.test(hit) && / C\d/.test(hit) && !/ (?:to|at|below|from|away|auf) /.test(hit)))
    )
      return { k: 'odd' };
    return {
      k: 'level',
      what,
      at: { fig, ...off, ...(how ? { rel: how } : {}), ...(how && bare0 ? { or: 'price' as const } : {}) },
      coin,
      ...all,
      ...trail,
    };
  };
/** "Move my stop up 1 %", "raise it by 500": from where it stands, and not from the price. */
const relOf = (hit: string, off: boolean): 'up' | 'down' | 'near' | 'far' | null => {
  const moves =
      / (?:move|raise|lower|bring|shift|slide|push|pull|drag|bump|nudge|tighten|widen|loosen|hike|lift|reduce|increase|adjust|zieh\w*|\w*schieb\w*|heb\w*|senk\w*|rueck\w*|erhoeh\w*|hochziehen|runterziehen|nachziehen|anheben) /.test(
        hit,
      ),
    by = / (?:by|um) (?:[a-z]+ ){0,2}[NDC]\d/.test(hit),
    way = / (?:raise|up|higher|hike|lift|increase|hoch|rauf|hoeher|heb\w*|erhoeh\w*|anheben|hochziehen) /.test(hit)
      ? 'up'
      : / (?:lower|down|runter|tiefer|senk\w*|reduce|runterziehen) /.test(hit)
        ? 'down'
        : by && / (?:tighten|enger) /.test(hit)
          ? 'near'
          : by && / (?:widen|loosen|weiter) /.test(hit)
            ? 'far'
            : null;
  if (
    !way ||
    !(by || off || / C\d/.test(hit)) ||
    / (?:to|at|auf|bei|zu|=) (?:(?!by |um )[a-z]+ ){0,3}[NDC]\d/.test(hit) ||
    / (?:below|under|above|over|away|unter|ueber|drunter|drueber|from|vom|entry|einstieg|entfernt|abstand) /.test(hit)
  )
    return null;
  // "Btc stop a thousand lower, please": from where it stands. "Put a stop 5 % lower": from the price.
  const lower =
    off &&
    / [ND]\d+ (?:dollars? )?(?:lower|higher|tiefer|hoeher) $/.test(hit) &&
    !/ (?:a|an|einen|nen|new|neuen|put|set|setz\w*|with|mit) (?:[a-z]+ )*(?:stop|stoploss|sl|target|ziel) /.test(hit);
  return moves || by || lower || way === 'up' ? way : null;
};

/** A figure nobody said as a number: "half", "twice the risk". */
const made = (b: Board, is: Taken['figures'][number]['is'], v: bigint): number => b.taken.figures.push({ is, v, or: [] }) - 1;
/** After "forget it": nothing more that asks for anything. */
const ENDS = (after: string): boolean =>
  !/ [MNDCXRSFZ]\d/.test(after) &&
  !/ (?:buy|sell|close|short|long|cancel|flip|put|set|move|kauf\w*|\w*kaufen|schliess\w*|zu|dicht|stop|make|mach\w*|nimm|everything|all|alles|half|haelfte|instead|get|take|add|hol\w*|dreh\w*|stornier\w*|lieber|unlisted)(?= |$)/.test(
    after,
  );
const src = (s: string): RegExp => new RegExp(`(?<= )(?:${s})(?= )`, 'g');
const rules: Rule[] = [];
const rule = (s: string, make: Rule['make'] | Made): void => {
  rules.push({ re: src(s), make: typeof make === 'function' ? make : () => make });
  // Whatever a rule knows is no name with a wrong letter in it.
  for (const w of s.match(/[a-z]{5,}/g) ?? []) KNOWN_WORDS.add(w);
};

// ---- a sentence put straight: what it leaves out, or says the German way round
const lastFigure = (before: string): string | null => [...before.matchAll(/ ([ND]\d+)(?= |$)/g)].at(-1)?.[1] ?? null;
const lastCoin = (before: string): string | null => [...before.matchAll(/ (M\d+)(?= |$)/g)].at(-1)?.[1] ?? null;
/** What a price does when it goes down, and up, however people put it. */
const SINKS =
    'drop|drops|dropping|fall|falls|falling|tank|tanks|tanking|crash|crashes|crashing|dump|dumps|dumping|plummet|plummets|plummeting|sink|sinks|sinking|tumble|tumbling|collapse|collapsing|nosedive|nosediving|dive|diving|crater|cratering|slide|sliding|bleed|bleeding|correct|implode|die|dying|fallen|faellt|gefallen|sinken|sinkt|abstuerzen|stuerzen|crashen|crasht|dumpen|einbrechen|abschmieren|absaufen|abkacken|absacken|abrutschen|rutschen|runter|runtergehen|runterkrachen|runterrauschen|runterkommen|down|lower|cheaper|billiger|tiefer|niedriger|south',
  CLIMBS =
    'geht ab|abgehen|abgeht|rise|rises|rising|climb|climbs|climbing|soar|soars|soaring|moon|moons|mooning|rip|ripping|pump|pumps|pumping|fly|flying|explode|exploding|skyrocket|skyrocketing|surge|surging|rally|rallying|rocket|rocketing|jump|jumping|pop|popping|recover|recovering|bounce|bouncing|break out|breaking out|breakout|steigen|steigt|gestiegen|hochgehen|abheben|explodieren|explodiert|durchstarten|ausbrechen|pumpen|zulegen|anziehen|hoch|rauf|raufgehen|hochschiessen|up|higher|dearer|teurer|hoeher|north';
/** "Eth keeps dropping" is how it goes today; "eth is gonna drop" is what they expect. */
const factual = (words: string, before: string): { fact?: true } =>
  / (?:is|are|s|keeps?|kept|has|has been|faellt|steigt|crasht|dumpt|pumpt|geht gerade|ist|dropping|falling|crashing|dumping|tanking|bleeding|pumping|flying|ripping|mooning|rising|climbing)(?= )/.test(
    ` ${words} `,
  ) &&
  !/ (?:gonna|going to|gunna|will|wird|about to|bound|set to|due|likely|ready|kurz davor|soon|bald|tomorrow|morgen|this week|next week|diese woche|definitely|bestimmt|sicher|probably|surely)(?= )/.test(
    ` ${words} `,
  ) &&
  !/(?:think|reckon|glaub\w*|denk\w*|believe|feel|feeling|guess|bet) $/.test(`${before} `)
    ? { fact: true }
    : {};
const startsClause = (before: string): boolean =>
  /(?:^|[,.!?]|(?: |^)(?:and|und|also|aber|but|so|then|dann|hey|bitte|please|ok|okay|well|na|ja))$/.test(before.trimEnd());
/** "Fällt der Nasdaq unter 27.500, geh short": a "wenn" nobody says. */
rule(
  '(geht|gehts|faellt|steigt|rutscht|klettert|kommt|springt|bricht|sinkt|erreicht|knackt|durchbricht|laeuft|schiesst|droppt|dropt|dippt|dipt|pumpt|dumpt|crasht|beruehrt|trifft|verliert|sackt|stuerzt|unterschreitet|ueberschreitet) ((?:(?:der|die|das|den|mein\\w*|sich) )*(?:M\\d+|er|es|sie|kurs|preis|markt))((?: [a-z]+){0,5} [NDC]\\d+(?: [a-z]+){0,3}) ,(?= [a-z])',
  (hit, _b, before) => {
    const m = /^(\S+) ((?:(?:der|die|das|den|mein\w*|sich) )*(?:M\d+|er|es|sie|kurs|preis|markt))(.*) ,$/.exec(hit)!;
    return startsClause(before) ? `wenn ${m[2]}${m[3]} ${m[1]} ,` : null;
  },
);
rule('nach oben (?:durchbricht|ausbricht|knackt|verlaesst)', 'ueberschreitet');
rule('nach unten (?:durchbricht|ausbricht|knackt|verlaesst|bricht)', 'unterschreitet');
rule(
  '(?:beim|bei einem|bei nem|on a|on the|nach dem|nach einem|after a|with a) (?:break ?down|breakdown|bruch|rutsch|einbruch|fall|drop|breakthrough|break) (?:unter|below|under|down to|auf)(?= [ND]\\d)',
  'wenn es faellt unter',
);
rule(
  '(?:beim|bei einem|bei nem|on a|on the|nach dem|nach einem|after a|with a) (?:break ?out|breakout|ausbruch|sprung|break) (?:ueber|above|over|past)(?= [ND]\\d)',
  'wenn es steigt ueber',
);
// "… and tell me if bitcoin gets down there".
rule(
  '(?:if|when|once|wenn|sobald|falls)(?: (?:the|der|die|das|den))* (?:M\\d+|it|we|er|es|price|kurs|the price|der kurs)(?: [a-z]+){1,4} (?:there|dahin|dorthin|dort)(?= |$)',
  (hit, _b, before) => {
    const at = lastFigure(before);
    return at && /(?:get|gets|go|goes|come|comes|back|drops?|falls?|kommt|geht|faellt|steigt|reach\w*) /.test(`${hit} `)
      ? `${hit.replace(/ (?:there|dahin|dorthin|dort)$/, '')} at ${at}`
      : null;
  },
);
// "I've got 500 to play with, go long nvidia with that."
rule(
  '(?:ive got|i have|i got|ich hab(?:e)?|hab(?:e)? ich)(?: [a-z]+){0,3} D\\d+(?: (?:to play with|to spend|to spare|to burn|to invest|to blow|left|free|available|spare|over|uebrig|frei|zum spielen|rumliegen|lying around|cash))*(?: [^ ]+){1,14}? (?:with (?:that|it|this|all of (?:that|it)|the money)|with(?= (?:at|for) X\\d)|damit|mit (?:dem geld|der kohle))(?= |$)',
  (hit) => {
    const m =
      /^.*? (D\d+)(?: (?:to play with|to spend|left|free|available|spare|over|uebrig|frei|zum spielen|cash))*( .*) (?:with(?: (?:that|it|this|all of (?:that|it)|the money))?|damit|mit (?:dem geld|der kohle))$/.exec(
        hit,
      );
    return m && !/D\d/.test(m[2]!) ? `${m[2]!.trim()} fuer ${m[1]}` : null;
  },
);
// "I got 80 back for the tickets. Put 50 of that into doge."
rule(
  'N\\d+ (?:of (?:that|it|this)|davon|from that|from it)(?= (?:(?:on|in|into|to|auf|fuer|for|rein|towards) )+(?:the |den |die )?M\\d)',
  (hit, b, before) => {
    const from = /^N(\d+)/.exec(hit)!;
    return / D\d+/.test(before) ? `D${made(b, 'D', b.taken.figures[Number(from[1])]!.v)}` : null;
  },
);
rule(
  '(?:i|we|ich|wir) (?:got|have|made|won|earned|found|received|saved|hab(?:e)?|bekam|krieg(?:te|e)?)(?: (?:just|only|like|about|gestern|heute))* D\\d+ (?:back|from|for|off|zurueck|von|fuer|aus)(?: (?!(?:and|und|so|then|put|buy)(?: |$))[a-z]+)*(?= [,.])',
  { k: 'have' },
);
rule(
  '(?:the|die|den|das) D\\d+ (?:was|is|are|were|goes|war|waren|ist|sind)(?: [a-z]+)* (?:for|fuer)(?: (?:the|my|a|das|die|den|mein\\w*|ne|nen))* [a-z]+(?= [,.])',
  { k: 'skip' },
);
rule(
  '(?:fuer|for) (?:morgen|tomorrow|later|spaeter|die \\w+|the \\w+|naechste woche|next week) (?:brauch(?:e)? ich|i need|i ll need|ill need)(?: [a-z]+){0,2} D\\d+(?= [,.])',
  { k: 'skip' },
);
rule(
  '(?:(?:,|but|aber|and|und|just|nur) )*(?:keep|leave|behalt(?:e|en)?|lass(?:e|en)?|hold(?: on to)?)(?: (?:ich|bitte|mir|please))* (?:the|die|den|das|my|mein\\w*)(?: (?:N\\d+|two|zwei|three|drei))? (?:other|others|anderen?|restlichen?|remaining|uebrigen?)(?: (?:N\\d+|ones?|trades?|positions?|positionen|coins?))?(?: (?:open|running|laufen|stehen|offen|as they are|in ruhe|alone|liegen|drin))*' +
    '(?= (?:[,.!?]|$|and|und|please|bitte))',
  (_h, _b, before) => (/ M\d/.test(before) ? { k: 'skip' } : null),
);
// "When it's made me 60 dollars", "wenn ich 50 dollar im plus bin": the money of the trade.
const PURSED =
  '(?:has|have|had|its|it|is|has been|hat|haben|ist|sind|am|im|i|ive|we|weve|ich|wir|er|es|sie|mir|uns|me|us|been|now|already|schon|mal|mehr|more|than|als|over|about|around|like|etwa|so|ca|ungefaehr|the|der|die|das|den|my|mein\\w*|trade|position|thing|one|that|this|long|short|total|a|on|damit|dabei|insgesamt|at least|mindestens|wieder|M\\d+)';
rule(
  `${IF} (?:${PURSED} )*(?:${LOST0}|${WON0})(?: (?:${PURSED}|by|of))* D\\d+(?: (?:on it|on this|on the trade|on that|damit|dabei|total|insgesamt|ist|bin|hat|hab|habe|liegt|or so|or more|oder so|oder mehr|up|down))*|${IF} (?:${PURSED} )*D\\d+(?: (?:im|in|in the|an|im|am|of))? (?:minus|plus|verlust|gewinn|profit|loss|verloren|verdient|gemacht|gewonnen|miese|hinten|vorne|up|down|ahead|behind|verlier\\w*|verdien\\w*)(?: (?:bin|ist|sind|hab|habe|haben|hat|mach|mache|macht|liege|liegt|steh|stehe|steht|gemacht|gehe|geht|on it|on this|on the trade|damit|dabei|habe ich|drauf|drin|wuerde|gemacht hab|gemacht habe|gemacht hat|or so|or more|oder so|oder mehr))*`,
  (hit) => {
    const w = whenOf(` ${hit} `.replace(new RegExp(`^ ${IF} `), ' '));
    return w?.purse ? { k: 'when', when: w } : null;
  },
);
// "A stop so I lose 50 bucks at most", "stop so setzen, dass ich höchstens 30 dollar verliere".
rule(
  '(?:(?:,|and|und) )*(?:so|so that|so das|damit|sodass|dass|where|wo|such that|in a way that|to make sure)(?: (?:that|dass|das))?(?: (?:i|ich|we|wir|its|my|mein\\w*|the|loss|verlust|is|ist|bei|dabei|damit|will|would|can|kann|cant|cannot|wont|dont|never|doesnt|it|es|nicht|nie))*(?: (?:lose|losing|loses|verliere|verlier))?(?: (?:only|just|no|not|nicht|nur|more|mehr|than|als|at most|at|most|max|maximal|maximum|hoechstens|about|around|like|etwa|nie|never|um die|roughly))* D\\d+(?: (?:at most|max|maximal|maximum|hoechstens|on it|tops|or less|verliere|verlier|verlust|loss|verlieren|kann|mache|habe|on this|if it goes wrong|wenns schief geht))*',
  (hit) => (/(?:los[es]|losing|verl)/.test(hit) ? { k: 'risk', fig: figIn(hit)! } : null),
);
rule('[.] [.](?: [.])*', ',');
// "Buy ten, or rather twelve, more link."
rule('([ND]\\d+) , (more|mehr|weitere)(?= M\\d)', (hit) => hit.replace(' ,', ''));
rule('(?:N\\d+) (?:more|mehr|weitere)(?= M\\d)', (hit, b, before) => {
  const n = /N(\d+)/.exec(hit)![1]!;
  // So many more of them, where it can't be a sum: "twelve more link".
  return b.taken.figures[Number(n)]!.v < 50n * 10n ** 18n && !/(?:^| )(?:for|fuer|mit|with)$/.test(before) ? `exactly N${n} more` : null;
});
// "Twenty percent of my cash should go to bitcoin", "200 wandern ins Gold".
rule(
  '(?:(?:should|shall|can|could|may|must|will|is to|are to|ought to|soll|sollen|kann|darf|muss) )?(?:go|goes|going|gehen|geht|wander\\w*|flow|flows|fliess\\w*|move|moves)(?: (?:straight|right|all|direkt|gleich))? (?:to|into|in|towards|toward|onto|ins|nach|auf)(?= (?:(?:the|my|den|das|die) )*M\\d)',
  (_h, _b, before) =>
    / (?:[DNS]\d+|C\d+|money|cash|geld|guthaben\w*|funds)(?: [^ ,.]+){0,6}$/.test(before) &&
    !/ (?:stop|target|ziel|if|when|wenn|falls)(?: |$)/.test(before.split(/ [,.] /).at(-1)!)
      ? 'put in'
      : null,
);
rule(
  '(?:im |i am |ich bin |bin |about |just |gleich |ive |fixin(?:g)? |got |have |gotta |need |muss |i )*(?:to |about to |gonna |going to |off to |have to |got to |gotta )(?:go|head|get|start|be|leave|run|clock|jump)(?: (?:back|on|to|into|in|out|off|for|the|my|a))* (?:shift|work|bed|sleep|class|school|meeting|a meeting|call|plane|train|bus|flight|gym|lunch|dinner|break|night shift|the road|home|church|surgery|theatre|court|practice|training)(?= (?:[,.!?]|so|and|now|soon|$))',
  { k: 'skip' },
);
rule('no the (M\\d+) ,(?= (?:the |my )?M\\d)', (hit, _b, before) =>
  /[MZ]\d/.test(before) || startsClause(before) ? `not ${/M\d+/.exec(hit)![0]} ,` : null,
);
rule(
  '(fuer|for|mit|with|um)(?: (?:nen|einen|n|a|an|about|around|like|etwa|ca|so|rund|ungefaehr|knapp|circa|roughly|maybe|vielleicht|grob|just|nur|mal|gut))+(?= N\\d+ (?:of |in |on |auf |von )?(?:the |den |das )?M\\d)',
  (hit) => hit.split(' ')[0]!,
);
// "Close eth and hype but keep btc."
rule(
  '(?:(?:and|und|but|aber|,) )+(?:keep|hold|leave|behalt\\w*|lass\\w*)(?: (?:the|my|den|die|das|mein\\w*))* M\\d+(?:(?: (?:and|und|&|,))? M\\d+)*(?: (?:long|short|trade|position|one))?(?: (?:open|running|run|on|as it is|as is|alone|offen|laufen|drin|stehen|in ruhe|so))*(?= (?:[.!?]|$|bitte|please))',
  (hit, _b, before) =>
    /(?:^| )(?:close|sell|dump|get rid|exit|schliess\w*|verkauf\w*|zu|raus|weg|dicht)(?= |$)/.test(before)
      ? { k: 'but', coins: [...hit.matchAll(/M(\d+)/g)].map((m) => Number(m[1])) }
      : null,
);
// "Close the losers and let the winners run."
rule(
  '(?:(?:and|und|but|aber|,) )*(?:let|leave|keep|lass\\w*|behalt\\w*|hold)(?: (?:the|my|die|den|der|meine?|all|alle))* (?:winners?|losers?|winning (?:ones|trades)|losing (?:ones|trades)|longs|shorts|gewinner\\w*|verlierer\\w*|green ones|red ones)(?: (?:run|running|ride|alone|open|be|laufen|drin|stehen|on|as they are|in ruhe|so))*',
  (hit) => {
    const of = / (?:winn|gewinn|green)/.test(hit)
      ? 'winning'
      : / (?:los|verlier|red)/.test(hit)
        ? 'losing'
        : / longs/.test(hit)
          ? 'longs'
          : 'shorts';
    return { k: 'but', coins: [], of };
  },
);
rule(
  '(M\\d+) (long|short)(?= (?:(?:bitte|mal|jetzt|ma|please|now|komplett|ganz|sofort|die|S\\d+|C\\d+|um|auf) )*(?:halbier\\w*|schliess\\w*|zumachen|zu|dicht|dichtmachen|reduzier\\w*|verkleiner\\w*|verdoppel\\w*|aufstock\\w*|raus|close|off|flip|umdreh\\w*|abstossen|aufloesen|glattstellen|beend\\w*|weg|halve|killen)(?= |$))',
  (hit, _b, before, after) =>
    /(?:^| )(?:go|geh|gehe|open|kauf|kaufe|buy|new|neuen|einen|nen|mehr|more) $/.test(`${before} `) ||
    new RegExp(` ${hit.endsWith(' long') ? 'short' : 'long'}(?= |$)`).test(after)
      ? null
      : { k: 'held', side: hit.endsWith(' long') ? 'long' : 'short', coin: coinIn(hit), sure: true },
);
rule(
  '(?:(?:every|each|jede[nrsm]?|alle)(?: (?:single|other|zwei|paar|second|zweite\\w*|N\\d+))? (?:days?|weeks?|months?|mornings?|evenings?|hours?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|paydays?|tage?|wochen?|monate?|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|morgen|stunden?|zahltag)|daily|weekly|monthly|taeglich|woechentlich|monatlich|(?:once|twice|einmal|zweimal) (?:a|per|die|pro|im|in der|am) (?:day|week|month|woche|monat|tag))',
  (_h, _b, before, after): Mark | null => {
    const near = / (?:M\d+|[NDS]\d+|dollars?|coins?|worth)(?: [a-z]+)?$/.test(before),
      next = /^ (?:, )?(?:buy|put|get|invest|kauf\w*|steck\w*|pack\w*|hol\w*|[ND]\d)/.test(after),
      all = `${before}${after}`;
    return (near || next) &&
      / [NDS]\d/.test(all) &&
      /(?:^| )(?:buy|buying|put|get|invest\w*|kauf\w*|steck\w*|pack\w*|hol\w*|add|stick|chuck|(?:be)?spar\w*|save|dca\w*|average\w*|drop|throw|move|shove|leg\w*|long|short|sell|verkauf\w*)(?= )/.test(
        `${all} `,
      )
      ? { k: 'cant', what: 'repeat' }
      : null;
  },
);
// "With a 50 dollar stop."
rule(
  '(?:(?:with|mit|and|und|,) )*(?:a|an|einem|einen|nem|nen|n) (D\\d+) (?:stop|stopp|stoploss|sl)(?= (?:[,.!?]|$|and|und|with|mit|on|bei|auf|for|fuer|target|ziel|tp|please|bitte))',
  (hit) => ({ k: 'level', what: 'stop', at: { fig: figIn(hit)!, off: true, or: 'price' }, coin: null }),
);
// "And I don't want to lose more than 20."
rule(
  '(?:(?:and|und|but|aber|,) )*(?:i |we |ich |wir )?(?:dont|do not|never|cant|cannot|can not|wont|not|will nicht|moechte nicht|darf nicht|kann nicht)(?: (?:really|ever|want|wanna|afford|like|willing|prepared|ready))*(?: to)? (?:lose|losing|risk|drop|be down|part with|lose out on)(?: any)? (?:more|over) than ([DNC]\\d+)(?: (?:of it|of that|on it|on this|on that|on the trade|in total|max|though))?(?! (?:percent|coins?))',
  (hit, b) => {
    const f = b.taken.figures[figIn(hit)!]!;
    return `, max loss ${f.is === 'N' ? `D${made(b, 'D', f.v)}` : /[DNC]\d+/.exec(hit)![0]}`;
  },
);
// "Stops: eth 1500, hype 65", "take profit eth 1700 hype 75".
rule(
  '(stops?|stopps?|targets?|ziele?|take ?profits?|tps?|sls?)(?: (?:,|for|on|at|bei|auf|fuer|are|setzen))*(?: (?:and |und |, )?M\\d+(?: (?:at|to|bei|auf|zu|,))? [NDC]\\d+){2,}',
  (hit) => {
    const what = /^(?:target|ziel|take|tp)/.test(hit) ? 'target' : 'stop';
    return [...hit.matchAll(/(M\d+)(?: (?:at|to|bei|auf|zu|,))? ([NDC]\d+)/g)].map((m) => `${m[1]} ${what} ${m[2]}`).join(' , ');
  },
);
rule(
  '(?:remove|delete|cancel|take off|drop|kill|clear|get rid of|loesch\\w*|entfern\\w*|nimm|streich\\w*)(?: (?:all|alle|every|of|the|my|mein\\w*|die|saemtliche|bitte|mal))+ (stops|targets|take ?profits|tps|sls|ziele|stopps)(?: (?:raus|weg|off|again))?',
  (hit) =>
    /(?:all|alle|every|saemtliche)(?= )/.test(hit)
      ? `no ${/(?:targets|profits|tps|ziele)/.test(hit) ? 'target' : 'stop'} on everything`
      : null,
);
rule(
  '(?:take|bring|put|crank|dial|turn|get|set|stell\\w*|dreh\\w*|setz\\w*|mach\\w*)(?: (?:it|that|this|them|es|ihn|das|den|die|leverage|hebel|mal|bitte|up|down|back|runter|rauf|hoch))* (?:to|auf|at|down to|up to) (X\\d+)(?= (?:[,.!?]|$|and|und|please|bitte|leverage|hebel))',
  (hit) => `hebel auf ${/X\d+/.exec(hit)![0]}`,
);
rule(
  '(M\\d+)(?: (?:back|down|up|runter|rauf|hoch|zurueck))? (?:to|auf) (X\\d+)(?: (?:leverage|hebel))?(?= (?:[,.!?]|$|and|und|please|bitte))',
  (hit, _b, before) =>
    /(?:^| )(?:buy|long|short|kauf\w*|in|into|on|auf|[ND]\d+|leverage|hebel|lev|bei|von|of|for|fuer) $/.test(`${before} `)
      ? null
      : `hebel bei ${/M\d+/.exec(hit)![0]} auf ${/X\d+/.exec(hit)![0]}`,
);
// "I want out of solana and into ethereum with 200."
rule(
  '((?:out of|aus|raus aus|weg von|from)(?: (?:the|my|den|dem|der|mein\\w*))* M\\d+(?: (?:long|short|trade|position|coins?))?) (?:and|und|,|and then|und dann|then|dann)+ (?:then |dann |straight |direkt |gleich |back |all )*(?:in|into|rein in|over to|over into|ins|to|nach|rueber zu|rueber in)(?= (?:(?:the|my|den|dem|das|die) )*M\\d)',
  (hit) => `${/^.*?M\d+(?: (?:long|short|trade|position|coins?))?/.exec(hit)![0]} , and buy`,
);
// "Make sure I don't lose more than 100 on btc": for what is open.
rule('(?:make sure|ensure|sorg dafuer|sorge dafuer|pass auf|stell sicher|see to it)(?: (?:that|dass))?', '');
// "I only have 30 dollars to spare, put it in doge."
rule(
  '(?:i|ich|ive|we) (?:(?:only|just|nur|still|noch|got|gerade|grad) )*(?:have|got|hab(?:e)?)(?: (?:only|just|nur|like|about|around|so|etwa|noch|gerade|grad|maybe))* D\\d+(?: (?:left|noch|hier|da|now))* (?:to spare|to spend|to burn|to invest|to blow|to play with|left|free|spare|over|uebrig|frei|rumliegen|zum spielen|lying around|zum investieren)(?: ,)?(?: so| and| und| also)?(?= (?:put|stick|chuck|throw|steck\\w*|pack\\w*|hau|setz\\w*|tu) (?:it|them|that|es|das|sie|die|all of it|alles) )',
  (hit) => `mit ${/D\d+/.exec(hit)![0]}`,
);
// "Been thinking about it the whole drive."
rule(
  '(?:the whole|all the|die ganze|den ganzen|the entire) (?:drive|ride|walk|train ride|trip|fahrt|weg|flight|flug|shift|meeting|lunch|pause)(?: (?:home|here|to work|over|nach hause|heim|lang))?',
  '',
);
// "Take the win at two R."
rule('(?:take|bank|grab|nimm) (?:the |my |den |die )?(?:win|winnings|wins|gewinn|gewinne)(?: mit)?(?= (?:at|bei) [NDCR]\\d)', 'target');
// "Both longs that are red right now."
rule(
  '(longs|shorts|trades|positions|positionen|posis) (?:die|that|which|wo|thats)(?: (?:grad|gerade|currently|right now|jetzt|are|is|ist|sind|im|in|the|noch|still|aktuell))* (rot|roten|red|minus|loss|verlust|gruen|gruenen|green|plus|profit|gewinn)(?: (?:sind|ist|stehen|liegen|haengen|right now|now|gerade|grad|jetzt))*',
  (hit) => `${/(?:rot|roten|red|minus|loss|verlust)(?= |$)/.test(hit) ? 'losing' : 'winning'} ${hit.split(' ')[0]}`,
);
const ORDERED = '(?:buy orders?|kauf ?orders?|kaufauftrag|kaufauftraege|limit orders?|limit buy|buys?|bids?|orders?|kauf|auftrag|gebot)',
  WAITS =
    '(?: (?:i|ive|ich|got|have|hab|habe|waiting|wartet|wartende|that|thats|which|is|still|sitting|there|da|noch|offen|open|pending|for|fuer|on|in|at|bei|auf|von|zu|um|the|den|die|der|vorhin|earlier|from|placed|set|resting|M\\d+|[ND]\\d+|down|unten))*',
  AWAY =
    '(?:(?:,|just|bitte|please|einfach|doch|wieder|lieber|you can|du|kannst|kannst du|can you|auch|jetzt|now) )*(?:(?:i|ich) (?:dont|do not) (?:need|want)(?: (?:it|that|the thing))?(?: (?:anymore|any more|now|after all))* ?,? ?(?:so |just )?)?(?:(?:scrap|cancel|kill|bin|drop|delete|remove|pull|ditch|forget|lose|scratch)(?: (?:it|that|about it|this|the thing))|streichen|loeschen|stornieren|canceln|cancel|wegnehmen|wegmachen|weghauen|rausnehmen|rausloeschen|zuruecknehmen|zurueckziehen|aufheben|knicken|loesch(?:e)? (?:das|die|sie|den|es|ihn)|storniere? (?:das|die|sie|den|es|ihn)|streich(?:e)? (?:das|die|sie|den|es|ihn)|vergiss (?:das|die|sie|den|es|ihn)(?: ,)?(?: loesch(?:e)? (?:das|die|sie))?|vergessen|take it (?:out|off|down)|raus damit|weg damit|weg|kann weg|kann raus|can go|has to go|muss weg|brauch ich (?:doch )?(?:nicht mehr|nicht|nimmer))(?: (?:bitte|please|now|jetzt|again|wieder|mal))*';
const cancelled = (hit: string): string => {
  const m = /M\d+/.exec(hit)?.[0],
    at = /[ND]\d+/.exec(hit)?.[0];
  return `cancel the${m ? ` ${m}` : ''} order${at ? ` at ${at}` : ''}`;
};
// ---- what is said around the wish, and what they take up again
/** One of the open trades: what "those" and "that one" can mean. */
const GROUPED =
  / (?:red|minus|loss|losers?|losing|winners?|winning|green|gewinner|verlierer|rot|roten|gruen|gruenen|plus|profit|shorts|longs)(?= )/;
const DEEDS =
  / (?:buy|sell|close|short|long|cancel|flip|put|set|do|get|go|kauf\w*|schliess\w*|verkauf\w*|mach\w*|nimm|stell\w*|dreh\w*|setz\w*|exit|dump|add|zu|dicht|raus|loesch\w*)(?= |$)/;
rule(
  '(?:(?:und|and|,|aber|but) )*(?:die|the) (?:anderen?|others?|rest)(?: (?:bitte|einfach|just|can|sollen|should|duerfen|weiter|noch|please))+ (?:laufen|stehen|offen|running|run|open|alone)(?: (?:lassen|lass|bleiben|let|stay|be))*(?= (?:[,.]|$|and|und))',
  (_h, _b, before) =>
    / (?:M|Z)\d|red|minus|loser|winner|plus|gewinner|verlierer/.test(before) ? { k: 'but', coins: [], rest: true } : null,
);
rule(
  '(?:so |damit )?(?:(?:ive|i have|i|ich|it|er|es|we|theres|there is) )?(?:(?:got|has|have|hab|habe|hat) )?(?:a )?(?:bit |little |some |etwas |bisschen |bissl )?(?:more|mehr) (?:room|breathing room|headroom|luft|puffer|spielraum|space|buffer|cushion)(?: (?:hab|habe|hat|haben|to breathe|there|krieg\\w*|bekomm\\w*))*',
  { k: 'skip' },
);
rule(
  '(?:for|over|before|uebers?|ueber das|vorm|vor dem|fuers?|fuer das|fuer den|fuer die|ueber die)(?: (?:the|the whole|long|das|den|dem|lange))* (?:weekend|wochenende|night|nacht|holidays?|feiertage|urlaub|ferien|bed|bett|trip)(?= (?:[,.]|$|and|und))',
  { k: 'skip' },
);
rule(
  '(?:if|when|once|wenn|sobald|falls) (?:i|we|ich|wir) (?:get|see|have|krieg\\w*|seh\\w*|bekomm\\w*)(?= (?:a|an|nen|einen) (?:[CND]\\d+) (?:drop|dip|fall|rise|jump|pump|dump|move|pop|slide|rally|ruecksetzer|anstieg|rutsch|sprung|absturz))',
  'if',
);
rule('(?:nein|no|nee|ne)(?: ,)? (?:nicht|not|kein) M\\d+(?: ,)? (?:ich mein(?:e|te)?|i mean|i meant|sondern|but)', (hit, b, before) => {
  const c = b.taken.coins[coinIn(hit)!]?.ms[0]?.base;
  return [...before.matchAll(/ M(\d+)/g)].some((m) => b.taken.coins[Number(m[1])]?.ms[0]?.base === c) ? 'nein ich meine' : null;
});
rule('lass(?:t)? uns(?= (?:den|die|das|mal|meinen|jetzt|meine|bitte) )', (_h, _b, _x, after) =>
  / (?:zu\w*|schliessen|verkaufen|kaufen|dicht\w*|raus\w*|setzen|legen|nehmen|machen)(?= |$)/.test(after) ? '' : null,
);
rule(
  `(${ORDERED})(?: (?:von|from))? (?:vorhin|eben|gestern|heute morgen|earlier|before|yesterday|this morning|last night|gestern abend)`,
  (hit) =>
    hit.replace(
      /(?: (?:von|from))? (?:vorhin|eben|gestern|heute morgen|earlier|before|yesterday|this morning|last night|gestern abend)$/,
      '',
    ),
);
rule('(?:die|the|meine|my) (?:offenen|open|laufenden|running) (?:positionen|trades|positions|sachen|posis) (?:alle|all)', 'alle trades');
rule(
  '(?:mach|setz|change|set|put|stell|zieh|schieb|leg|bring|move)(?: (?:mal|bitte|mir|please))* (?:bei |on |for |an |of )?my (?:M\\d+ )?order(?: (?:das|the|its|den))* (?:limit |price |preis |kurs )?(?:auf|to|at|bei) ([ND]\\d+)',
  (hit) => `move my ${/M\d+/.exec(hit)?.[0] ?? ''} order to ${/[ND]\d+/.exec(hit)![0]}`.replace('  ', ' '),
);
rule('(?:und |and )?(?:als|as)(?: (?:the|a|my|das))?(?= (?:kursziel|ziel|target|stop|stopp|tp|take|stoploss) )', (hit) =>
  /^(?:und|and)/.test(hit) ? 'and' : '',
);
rule(
  '(M\\d+) (short|long)(?: (?:komplett|ganz|jetzt|bitte|mal|sofort|wieder|completely|fully|now|please))* (?:zu|dicht|zumachen|dichtmachen|schliessen|glattstellen|beenden|aufloesen|closed|close)(?= (?:[,.]|$|und|and|bitte|please|weil))',
  (hit, _b, before) => {
    const m = /^(M\d+) (short|long)/.exec(hit)!;
    return / (?:close|schliess\w*|mach|mache|stell|stelle)(?: [a-z]+){0,3}$/.test(before) ? null : `close my ${m[1]} ${m[2]}`;
  },
);
rule(
  '(?:stell|setz|mach|dreh|change|switch|set|put|make)(?: (?:es|das|it|bitte|den hebel|the leverage|everything|mal))* (?:auf|to|at) (X\\d+)(?: (?:um|please|bitte))*',
  (hit, _b, before, after) => (before.trim() === '' && after.trim() === '' ? `leverage ${/X\d+/.exec(hit)![0]}` : null),
);
rule(
  '(?:that |the |my |den |die )?(?:order|target|stop|ziel|stopp) (?:or|oder)(?: (?:the|that|my|den|die))? (?:stop|target|order|ziel|stopp)(?: ,)? (?:i mean|ich meine?|ich mein|sorry)(?: (?:the|my|den|die))? (stop|stopp|target|order|ziel)',
  (hit) => `the ${hit.split(' ').at(-1)!}`,
);
rule(
  '(?:hey |hi |yo |so |and |und )*(?:whats|what is|what are|what does|was kostet|wie viel kostet)(?: (?:a|an|one|N\\d+|the|is|are|ein|eine|der|die|das))* (?:M\\d+)(?: (?:going for|worth|selling for|trading at|trading for|at|cost|costing|doing|looking like|price|coin|stock))*(?: (?:now|for now|right now|these days|today|at the moment|jetzt|gerade|grad|so))*(?= (?:[,.?!]|$))',
  { k: 'idle', over: 'sentence', ask: true },
);
rule(
  '(stop|stopp|stoploss|sl|target|ziel|tp|takeprofit)((?: (?!(?:and|und)(?: |$))[a-z]+){0,3}(?: M\\d+)?) (?:bei|at|auf|by|um|to) (?:minus|plus) ([NC]\\d+)',
  (hit, b) => {
    const m = /^(.*) (?:bei|at|auf|by|um|to) (?:minus|plus) ([NC])(\d+)$/.exec(hit)!,
      f = b.taken.figures[Number(m[3])]!;
    if (m[2] === 'C') return `${m[1]} at C${m[3]}`;
    return b.taken.figures.some((x) => x.is === 'C') ? `${m[1]} at C${made(b, 'C', f.v)}` : null;
  },
);
rule(
  '(?:get (?:me |us )?(?:out|rid) of|close|dump|sell|exit|kill|bin|ditch)(?: out)? (?:those|these|them)(?: (?:all|both|please|now))*(?= (?:[,.]|$))',
  (_h, _b, before) => (GROUPED.test(`${before} `) && !/ (?:close|sell|exit|dump)(?= )/.test(before) ? { k: 'act', act: 'close' } : null),
);
rule(
  '(?:geh|gehe|steig|steige|spring)((?: (?:da|mal|bitte|jetzt|dann|ich|wir|hier))*(?: (?:mit|fuer))? [NDS]\\d+(?: [a-z]+){0,2}) rein',
  (hit, _b, before) =>
    /(?:glaub\w*|denk\w*|think|mein\w*|schaetz\w*) (?:[a-z]+ ){0,3}M\d+ (?:[a-z]+ ){0,2}(?:faellt|fallen|sinkt|crasht|runter\w*|dumpt|stuerzt|abstuerzt|abschmiert)/.test(
      before,
    )
      ? `short ${hit.split(' ').slice(1, -1).join(' ')}`
      : null,
);
// "… no wait, don't", "ach egal, lass": nothing is left of it.
rule(
  '(?:(?:no|nope|nee|ne|nein|ach|oh|ah|hm|well|actually|wait|warte|moment|egal|doch|och|sorry|,|\\.) )+(?:dont|do not|dont do it|dont do that|lass|lass mal|lass es|lassen wirs|nicht|doch nicht|leave it|lets not|never mind|forget it|vergiss es|let it be|not now|jetzt nicht|besser nicht)(?: (?:please|bitte|sorry|mal|again|wieder|now|jetzt|lieber|danke|thanks|,|\\.|!))*',
  (_h, _b, before, after) => (after.trim() === '' && (/ [MNDCSXZ]\d/.test(before) || DEEDS.test(` ${before} `)) ? { k: 'gone' } : null),
);
// "Half of eth, no, all of it."
rule(
  '(?:(?:die|the|a|ein|den) )?(S\\d+|C\\d+)((?: (?:von|of|from|the|my|den|der|die|dem|mein\\w*|M\\d+|trade|position|long|short|vom))*)(?: ,)?(?: (?:ne|nee|nein|no|nope|quatsch|ach|actually|doch|sorry|wait|warte|lieber|oder|or|make it|make that|mach|,))+ (?:alles|all of it|everything|all|the whole thing|komplett|ganz|the lot|all of them)(?! (?:longs?|shorts?|trades?|positions?|positionen|except|ausser|but|of|von|my|the))(?: davon)?',
  (hit) => {
    const m = /[SC]\d+((?: (?:von|of|from|the|my|den|der|die|dem|mein\w*|M\d+|trade|position|long|short|vom))*)/.exec(hit)!;
    return `all${m[1] || ' of it'}`;
  },
);
rule('(?:by|bye|bai)(?= (?:(?:a|an|about|like|me|some) )*[NDS]\\d+ (?:(?:of|dollars?|worth|in|coins?|a|an) )*M\\d)', (_h, _b, before) =>
  /(?:^|[,.]|and|und|then|also|dann|hey|please|now|wait|mean|sorry|no) $/.test(`${before.trimStart()} `) || before.trim() === ''
    ? 'buy'
    : null,
);
// "Close the losers, actually you know what, close everything": what follows is all they want. "…, just a quarter of it": it only puts right.
rule(
  '(?:(?:ach|oh|ah|actually|no|nope|nah|nein|nee|hm|well|ok|okay|wait|warte|,|\\.) )*(?:(?:you )?know what|weisst du was|wisst ihr was|weisste was|change of plans?|planaenderung|neuer plan|new plan|plan b)(?: [,.])?',
  (_h, _b, before, after) => {
    if (
      (!/ [MNDCSXZ]\d/.test(before) && !DEEDS.test(` ${before} `)) ||
      /(?:^| )(?:and|und)$/.test(before) ||
      / (?:too|also|auch|as well)(?= |$)/.test(after)
    )
      return { k: 'skip' };
    return new RegExp(`^(?: [^ ]+){0,6}?${DEEDS.source}`).test(after) &&
      / (?:M\d+|everything|alles|all)(?= |$)/.test(after) &&
      !/^ (?:make|mach) (?:it|that|es|das|lieber|nur|only)/.test(after)
      ? { k: 'reset' }
      : { k: 'fix' };
  },
);
rule('(?:mir fallen|mir fallen schon|mir fallen gleich) (?:schon |gleich |fast )?die augen zu|(?:cant|can not|cannot) keep my eyes open', {
  k: 'skip',
});
rule(
  '(?:in|on|into|to|for|im|zum|ins|zur)(?: (?:a|an|the|den|einen|nen|ne|die|eine|my|meinen|another))* (?:call|meeting|meetings|calls|termin|termine|besprechung|konferenz|conference|interview|standup|shower|dusche|movie|film|theatre|theater|kino)(?: (?:all day|den ganzen tag|soon|gleich|now|jetzt))?',
  { k: 'skip' },
);
rule(
  'ich muss(?: (?:gleich|jetzt|dann|mal|schnell|auch|leider|sofort|eh|nun|noch))* (?:weiter|los|weg|ran|rueber|fort|heim|aufs klo)(?= (?:[,.]|$|und|also|deshalb|mach|schliess|kauf|verkauf))',
  { k: 'skip' },
);
rule(
  '(?:und |and )?(?:dann )?(?:waers?|wars?|waere|ist|wars) (?:es )?das(?: dann)?(?= (?:[,.]|$))|(?:and )?thats (?:it|all|the lot|everything)(?: (?:for now|then|thanks|for today))*(?= (?:[,.]|$))',
  { k: 'skip' },
);
rule(
  '(?<=(?:M|N|D|Z|S|C|X)\\d+(?: [a-z]+){0,3} )(?:would|wuerde|waere|waer|wird|will) (?:be |mir )?(?:good|nice|great|lovely|cool|perfect|fine|ideal|gut|super|nett|schoen|top|klasse|toll|reichen|passen|suffice|do nicely|do)(?= (?:[,.]|$))',
  '',
);
rule('(?:the |die |den |der |dem )?(?:same|gleichen?|selben?)(?= [ND]\\d)', (_h, _b, before) => (/ [MZ]\d/.test(before) ? '' : null));
rule(
  '(?:fuer |for )?(?:den |the |einen )?(?:gleichen|selben|same|identical) (?:betrag|amount|einsatz|sum)(?= (?:(?:noch ?mal|nochmal|noch|auch|again|also|too|worth|of|in|into|on|auf|von|mal|bitte|please) )*M\\d)',
  (_h, _b, before) => (/ [ND]\d/.test(before) ? { k: 'again' } : null),
);
rule(
  '(?<=(?:ab|from|above|over|ueber|at|bei) [ND]\\d+ )(?:aufwaerts|upwards?|and up|and above|and higher|nach oben|or (?:higher|above|more)|und (?:hoeher|drueber|aufwaerts))',
  '',
);
rule(
  '(?:if|wenn) (?:(?:i|ich|we) (?:can |could |kann |might )?(?:get|have|grab|buy|krieg\\w*|bekomm\\w*)|(?:i|we) can)(?: (?:it|them|one|es|ihn|sie|den|die))* (?:for|at|dafuer|dazu|fuer|zu) ?(?:that|this|das|dem)?(?: (?:price|preis|money))?(?= (?:[,.]|$))',
  (_h, _b, before) => (/ [NDZ]\d/.test(before) ? { k: 'skip' } : null),
);
rule(
  '(?:just |right |knapp |kurz )(?:under|below|above|over|unter|ueber|before|vor|drunter|drueber|darunter|darueber)(?: (?:it|that|there|dem|der))?(?= (?:[,.]|$))',
  (_h, _b, before) => (/ [NDZ]\d+$/.test(before) ? { k: 'skip' } : null),
);
rule('(?<=[ND]\\d+ )(?:even|flat|dead|glatt|sharp|rund|on the dot|on the nose|straight)(?= (?:[,.]|$|and|und|stop|target|with|mit))', '');
rule(
  '(?:sonst|ansonsten|otherwise|apart from that)(?: (?:alles|nichts|everything|nothing|bitte|bitte nichts|please))* (?:so )?(?:lassen|lass|aendern|bleibt|bleiben|belassen|stehen lassen|laufen lassen|leave|stays|the same|unchanged|leave as is)(?: (?:alles|as is|so|wies ist|wie es ist|alone))*',
  { k: 'skip' },
);
rule('was ich (?:gerade |grad |da |noch |so |aktuell |derzeit |jetzt )*(?:offen|laufen|drin|am laufen) hab(?:e)?', '');
rule(
  '(?:(?:the|die|that|das) )?[ND]\\d+ (?:ist|sind|is|are|war|waren|was|were)(?: (?:mir|me|for me|fuer mich|doch|just|a bit|bisschen|etwas|echt|really))* (?:zu|too) (?:frueh|spaet|hoch|tief|niedrig|eng|weit|nah|early|late|high|low|tight|close|far|wide)(?: (?:for me|fuer mich|mir))*(?= (?:[,.]|$))',
  (_h, _b, before) => (/ [ND]\d/.test(before) ? { k: 'skip' } : null),
);
// "Ich will da jetzt short sein", after "dreh".
rule(
  '(?:,|and|und|weil|because|cause)(?: (?:ich|i))? (?:will|want to be|wanna be|moechte|want|would like to be)(?: (?:da|jetzt|dort|now|there|dann|in it|instead|lieber))* (?:short|long)(?: (?:sein|gehen|drin|now|there|instead|on it|haben))*',
  (_h, _b, before) =>
    / (?:dreh\w*|flip\w*|turn|switch|umdrehen|wende\w*)(?= |$)/.test(before) && / M\d/.test(before) ? { k: 'skip' } : null,
);
rule(
  '(?:lass|lasst|let)(?: (?:uns|us|mal))+ (M\\d+)(?: (?:mal|jetzt|bitte|noch))* (?:drehen|umdrehen|flippen|flip)',
  (hit) => `dreh ${/M\d+/.exec(hit)![0]} um`,
);
rule(
  '(?:ich will |ich moechte |i want to |i wanna |lets )?(?:play |trade )?(M\\d+)(?: (?:jetzt|now|mal|bitte))* (?:andersrum|the other way(?: round| around)?|umgekehrt|in die andere richtung|the opposite way)(?: (?:spielen|haben|play|trade|sein|handeln|laufen))?',
  (hit) => `dreh ${/M\d+/.exec(hit)![0]} um`,
);
// "Yes, the one in bitcoin, that I let run": said once more of what is left out.
rule(
  '(?:,|and|und|bitte|please)?(?: ?(?:and|und|bitte|please))*(?: ?(?:das|den|die|der|it|that one|this one|that|keep|leave|lass|behalt|lasse))+(?: (?:one|ich|i|we|wir|will|noch|weiter|mal|erstmal|stays?|bleibt|bleiben|lass|lasse|behalt|behalte|keep|that|this|it))* (?:laufen|offen|stehen|drin|liegen|open|running|on|alone|untouched|in ruhe)(?: lassen)?(?= (?:[,.]|$))',
  (_h, _b, before) =>
    / (?:ausser|except|bis auf|but|besides|apart from|nicht|not)(?: [a-z]+){0,3} M\d+(?: (?!(?:and|und)(?: |$))[a-z]+){0,3}(?: ,)?$/.test(
      before,
    )
      ? { k: 'skip' }
      : null,
);
rule(
  '(?:den |das |the |my |and |und |, |but |aber )+(target|stop|ziel|tp|take profit|takeprofit|stopp)(?: (?:bitte|please))? (?:lass|leave|keep|behalt\\w*|bleibt|stays|lasse)(?: (?:so|as|it|is|wie|er|ist|alone|there|where|ich|i|stehen|put|the same))*(?= (?:[,.]|$))',
  (_h, _b, before) => (/ [MZ]\d/.test(before) ? { k: 'skip' } : null),
);
rule(
  '(?:, |and |und |but |aber )?(?:keep|leave|lass|behalt)(?: (?:the|my|den|das|mein|meinen))+ (?:target|stop|ziel|tp|take profit|takeprofit|stopp)(?: (?:though|as|it|is|so|wie|ist|er|es|alone|the same|same|where|untouched|there|aber))*(?= (?:[,.]|$))',
  (_h, _b, before) => (/ [MZ]\d/.test(before) && / [NDC]\d/.test(before) ? { k: 'skip' } : null),
);
// ---- in other words
rule(
  'dont (short|buy|long|sell) (M\\d+)(?: (?:just|quite))* yet ,?(?: ?(?:just|only|and|but|please))*(?= (?:wait|hold off|only|not until|when|once|if))',
  (hit) => `${hit.split(' ')[1]} ${/M\d+/.exec(hit)![0]} ,`,
);
rule(
  '(kauf|kaufe|shorte|short|verkauf|verkaufe)(?: (?:mir|den|die|das))* (M\\d+)(?: (?:bitte|jetzt))* noch nicht ,?(?= (?:warte|erst|sondern|wart))',
  (hit) => `${hit.split(' ')[0]} ${/M\d+/.exec(hit)![0]} ,`,
);
rule(
  '([NDS]\\d+) (?:of |worth of )?(M\\d+) (?:off|from|out of|von|aus|of)(?: (?:of|my|the|that|meine[mnr]?|de[mnr]))* (long|short)(?: (?:position|trade|for me|fuer mich))*',
  (hit) => {
    const m = /^(\S+) .*?(M\d+) .* (long|short)/.exec(hit)!;
    return `${m[1]} of my ${m[2]} ${m[3]}`;
  },
);
rule(
  '(?:get|take|pull|bring|hol)(?: (?:me|us|mich|mir))?(?: out)? (?:of |out )+(?:about |just |like )*([DS]\\d+)(?: worth)?(?= (?:of|from|aus|von)(?: [a-z]+){0,2} M\\d)',
  (hit) => `close ${/[DS]\d+/.exec(hit)![0]}`,
);
rule(
  '(?:close(?: out)?|sell|schliess\\w*|verkauf\\w*|dump|cut)(?: (?:my|mein\\w*|the|die|den|all))* N\\d+ (M\\d+)(?: (?:,|actually|no|wait|nein|nee|doch|aber|lieber|but|ach|just|and|und))* (?:leave|keep|lass|behalt\\w*|leaving|keeping) (N\\d+)(?: (?:of them|running|open|on|offen|laufen|stehen|drin|uebrig|there|davon|me))*',
  (hit) => `reduce ${/M\d+/.exec(hit)![0]} to ${[...hit.matchAll(/N\d+/g)].at(-1)![0]}`,
);
rule('(?:to|auf) (S\\d+)(?: the)? (?:size|groesse|of the size)(?= (?:on|of|in|bei|von))', (hit) => `to ${/S\d+/.exec(hit)![0]}`);
rule('(?:take|bring|get|cut) me down(?= to)', 'reduce');
rule(
  '(?:da |dort |ueberall |alles |everywhere |anywhere )?(?:wo|where) (?:ich|im|i am|i) (?:im|in|in the|am|making a|making|on a) (?:minus|verlust|roten|red|loss|a loss)(?: (?:bin|am|stehe|liege))?(?: (?:ueberall|everywhere))?',
  { k: 'which', which: 'losing' },
);
rule(
  '(?:da |dort |ueberall |alles |everywhere |anywhere )?(?:wo|where) (?:ich|im|i am|i) (?:im|in|in the|am|making a|making|on a) (?:plus|gewinn|gruenen|green|profit|a profit)(?: (?:bin|am|stehe|liege))?(?: (?:ueberall|everywhere))?',
  { k: 'which', which: 'winning' },
);
rule(
  '(?:how about|what about|wie waers mit|wie waere es mit|wie waere es wenn wir)(?= (?:(?:a|an|nen|einem|einen|like|maybe) )*(?:[NDF]\\d+ (?:[a-z]+ ){0,4}(?:long|short|M\\d)|(?:long|short) (?:on |auf )?M\\d+ (?:[a-z]+ ){0,3}[NDF]\\d))',
  '',
);
rule(
  '(?:lets |ill |i ll |im |i |we |and |und )*(?:aim|aiming|shoot|shooting|gun|gunning|angle|angling|looking|hoping|ziel|ziele)(?: (?:for|at|auf))(?= (?:(?:about|around|a|like|roughly|maybe) )*[NDCR]\\d)',
  (_h, _b, before) => (/ [MZDN]\d/.test(before) ? ', target' : null),
);
rule(
  '(?:sneak|slip|squeeze|pop|stick|chuck|drop|get|place|put|leave|add|set|enter|leg|setz|stell|gib|platzier|platziere)(?: (?:in|me|mir|mal|bitte|noch|up|down|auch))* (?:a|an|another|one more|nen|ein|einen|eine|noch ein|noch einen|noch eine)(?: (?:new|limit|small|little|kleine|kleines|neue|neues))* (?:bid|buy|buy order|order|kauf|kauforder|kaufauftrag|gebot|kaufgebot)(?: to buy)? (?:for|of|on|fuer|ueber|auf|von)(?= [NDS]\\d+ (?:(?:of|in|worth|von) )*M\\d+ (?:at|bei|zu|for|um|@) [ND]\\d)',
  'buy',
);
rule(
  '(?:(?:dial|crank|turn|bring|take|ramp|dreh|schraub|fahr|setz|stell|put) (?:it|that|the leverage|es|das|den hebel|ihn)(?: (?:down|up|back|runter|hoch|wieder|mal|bitte))*(?: (?:to|auf|zu))?) (X\\d+)',
  (hit) => `leverage ${/X\d+/.exec(hit)![0]}`,
);
rule(
  '^ ?(?:(?:stell|setz|mach|dreh|change|switch|set|put|make)(?: (?:es|das|it|bitte|den hebel|the leverage|everything|mal))* )(?:auf|to|at) (X\\d+)(?: (?:um|please|bitte))*(?= $)',
  (hit) => `leverage ${/X\d+/.exec(hit)![0]}`,
);
rule(
  '(?:hoechstens|maximal|max|at most|no more than|nicht mehr als|not more than|up to|bis zu) (C\\d+)(?: (?:vom|von|of|meines|des|my|the|meinem))* ?(?:konto|depot|account|kapital|balance|geld|kontos|depots|portfolio)? (?:riskieren|risiko|risk|risked|at risk|aufs spiel setzen|verlieren|lose)',
  (hit) => `risk ${/C\d+/.exec(hit)![0]}`,
);
rule(
  '(?:(?:if|when|once|wenn|falls|sobald) )(?:(?:it|the trade|this|that|es|er|der trade|das ding|die position|things?|the price|the market) )*(?:goes|moves|turns|runs|laeuft|geht|gets|dreht|swings|trades)(?: (?:about|around))? (?:against|gegen) (?:me|mich|us)(?: (?:by|um|about))* (C\\d+)|(?:wenn|falls|sobald)(?: (?:es|er|der trade|das ding|die position))* (C\\d+) gegen mich (?:laeuft|geht|dreht)',
  (hit) => `at minus ${/C\d+/.exec(hit)![0]}`,
);
rule(
  '(?:get (?:me )?out|bail|exit|close(?: it)?|sell(?: it)?|raus|steig aus|out|pull me out|get rid of it|geh raus)(?: ,)? (at minus C\\d+)',
  (hit) => `stop ${/C\d+/.exec(hit)![0]}`,
);
rule(
  '(at minus C\\d+)(?: ,)?(?: (?:then|dann|just|bitte|please|i want|ich will|will ich|let me|hol mich|mach))* (?:get (?:me )?out|bail|exit|close(?: it)?|sell(?: it)?|raus|steig aus|out|be out|zu|mach zu)',
  (hit) => `stop ${/C\d+/.exec(hit)![0]}`,
);
rule(
  '(?:und |and |, )?(?:unten |oben |dann |then |later |spaeter |down |up )+(?:at|bei|um) ([ND]\\d+)(?: (?:wieder|again|back|dann|then|ich|i|will|get|me|mich))* (?:raus|out|aussteigen|zu)(?= (?:[,.]|$|und|and))',
  (hit, _b, before) =>
    / (?:long|short|kauf\w*|buy)(?= )/.test(`${before} `) && / [ND]\d/.test(before) ? `, raus bei ${/[ND]\d+/.exec(hit)![0]}` : null,
);
rule(
  'and (?:another|noch|noch mal|a further|one more) ([NDS]\\d+)(?= (?:if|when|once|at|bei|wenn|falls|down at|unter|below)(?: |$))|und (?:noch|nochmal|noch mal|weitere) ([NDS]\\d+)(?= (?:if|when|once|at|bei|wenn|falls|unter)(?: |$))',
  (hit, _b, before) => {
    const m = [...new Set([...before.matchAll(/ (M\d+)(?= |$)/g)].map((x) => x[1]!))];
    return m.length === 1 && / (?:buy|kauf\w*|get|grab|hol)(?= )/.test(before) ? `and buy ${/[NDS]\d+/.exec(hit)![0]} ${m[0]}` : null;
  },
);
rule(
  '(?:and|und|,)(?: (?:the|die|den))? (?:other|andere|anderen|second|zweite) (S\\d+)(?: (?:of it|davon|bitte|please|then|dann))*(?= (?:at|bei|auf|when|if|wenn|once) )',
  (hit, _b, before) => {
    const m = [...new Set([...before.matchAll(/ (M\d+)(?= |$)/g)].map((x) => x[1]!))];
    return m.length === 1 && / S\d/.test(before) && / (?:sell|close|take|verkauf\w*|schliess\w*|mach)(?= )/.test(before)
      ? `, and sell ${/S\d+/.exec(hit)![0]} of my ${m[0]}`
      : null;
  },
);
rule(
  '(?:(?:die|den|the|und|and) )*(?:andere|other|anderen|zweite) S\\d+(?: (?:bitte|please|dann|then))* (?:bei|at|auf|mit) ([NDC]\\d+)(?: (?:ab))? (?:absichern|sichern|schuetzen|protected|protect|secured)|(?:sicher\\w*|protect|secure|cover)(?: (?:den|die|the|mir|bitte|dann))* (?:rest|andere S\\d+|other S\\d+|remainder|remaining S\\d+)(?: (?:bitte|dann))* (?:bei|at|auf|mit) ([NDC]\\d+)(?: ab)?',
  (hit) => `, stop bei ${/[NDC]\d+/.exec(hit)![0]}`,
);
rule(
  '(?:sicher\\w*|protect|secure|cover)(?: (?:den|die|the|mir|bitte|dann))* (?:rest|andere S\\d+|other S\\d+|remainder|remaining S\\d+)(?: (?:bitte|dann))* (?:bei|at|auf|mit)(?: (?:the|den|dem|my|meinen))* (?:einstieg|einstand|entry|breakeven|entry price)(?: ab)?',
  ', stop to breakeven',
);
rule(
  '(?:my |mein(?:e[nmr]?)? |the |der |den |dem |of |von |from |aus |vom )*(?:free|freien?|verfuegbaren?|freiem|verfuegbarem|available|spare)(?: (?:balance|guthaben|geld|cash|money|kapital|funds))(?: ,)?(?: (?:bitte|please|mal|nimm|take|nehm|use|put|pack))* ([CS]\\d+)',
  (hit) => `${/[CS]\d+/.exec(hit)![0]} of my free money`,
);
rule(
  '(?:von |of |from |aus )?(?:dem|den|das|whatever|what|all)(?: (?:was|that))?(?: (?:ich|mir|noch|is|ist|i have|ive got|ive|i got|still|da))* (?:frei|uebrig|free|left|available)(?: (?:ist|hab(?:e)?|bleibt|is))?(?: ,)? (?:nimm|take|nehm|use|put|pack)(?: (?:mal|bitte|mir|about))* ([CS]\\d+)',
  (hit) => `${/[CS]\d+/.exec(hit)![0]} of my free money`,
);
rule(
  '([CS]\\d+) of (?:whatever|what|all|everything)(?: (?:ive|i have|i|is|i ve|thats|its|still))*(?: (?:got|have))*(?: (?:is|still|left))* (?:free|left|available|spare|uninvested|lying around|sitting around)(?: (?:in|on) (?:my|the) (?:account|wallet))?',
  (hit) => `${/[CS]\d+/.exec(hit)![0]} of my free money`,
);
rule('(?:und|and) (kauf|kaufe|buy|get|hol)(?: (?:me|mir))? (?:davon|damit|with that|with it)(?= M\\d)', (hit) => hit.split(' ')[1]!);
rule(
  'von (M\\d+) (?:wuerde?|will|moechte|nehme?|haette?|brauche?|haett|wuerd|koennt|koennte) ich(?: (?:gerne?|noch|nochmal|mal|auch|bitte|gleich|dann|weitere|noch mal))* (N\\d+)(?: (?:stueck|coins))?(?: (?:nehmen|haben|kaufen|holen|bekommen))?',
  (hit) => `kauf ${/N\d+/.exec(hit)![0]} ${/M\d+/.exec(hit)![0]}`,
);
rule(
  '(?:fuer|for|zu|at) ([ND]\\d+)(?: (?:nehmen|haben|kaufen))? (?:das|pro|je|per|each|a|the|jeweils|apiece)(?: (?:stueck|piece|coin|pop|one))?(?= (?:[,.]|$|und|and|nehmen|haben|kaufen))',
  (hit, _b, before) =>
    / N\d+ (?:[a-z]+ )*M\d| M\d+ N\d| N\d+ stueck/.test(before) && !/ (?:the|a)$/.test(hit) ? `bei ${/[ND]\d+/.exec(hit)![0]}` : null,
);
rule(
  '(?:schau|schaue|schaun|sieh|see|make sure|sorg|sorge|guck|gucken|schauen)(?: (?:mal|zu|bitte|dafuer|please|,|to it))* (?:dass|that)?(?: (?:ich|i|wir|we))((?: [^ ]+){1,10}?) (?:dazu|rein|ab|noch )?(?:dazukrieg\\w*|dazubekomm\\w*|krieg\\w*|bekomm\\w*|reinkomm\\w*|kaufe?|dazukaufe?|get)(?= (?:[,.]|$))',
  (hit) => {
    const m =
      / (?:ich|i|wir|we)((?: [^ ]+){1,10}?) (?:dazukrieg\w*|dazubekomm\w*|krieg\w*|bekomm\w*|reinkomm\w*|kaufe?|dazukaufe?|get)$/.exec(hit);
    return m && /[ND]\d/.test(m[1]!) && /M\d/.test(m[1]!) ? `kauf${m[1]}` : null;
  },
);
rule(
  '(?:wuerd|wuerde|will|moechte)?(?: ?ich)? ?(?:bei|in|auf) (M\\d+)(?: (?:gerne?|dann|lieber))* erst (?:ab|bei|ueber|unter|at|um) ([ND]\\d+)(?: (?:gerne?|dann|wieder))* (?:einsteigen|reingehen|rein|kaufen|zuschlagen)',
  (hit) => `${/M\d+/.exec(hit)![0]} einstieg bei ${/[ND]\d+/.exec(hit)![0]}`,
);
rule(
  '(?:, )?(?:also |so |das heisst |dh )?(?:wenn|if|when|sobald) (?:die|er|es|sie|der|it|das ding) (?:drueber|darueber|drunter|darunter|hoeher|tiefer|above|over|below|under|ueber|unter)(?:geht|kommt|steigt|faellt)?(?: (?:geht|ist|kommt|goes|is|gets|steigt|faellt|that|it))*(?: dann| then)?',
  (_h, _b, before) => (/ (?:ab|bei|ueber|unter|at|above|below|einstieg bei) [ND]\d+(?: [a-z]+){0,3}$/.test(before) ? ',' : null),
);
rule(
  '(?:da |hier |there |dort )?(?:fehlt|fehlen|is missing|missing)(?: (?:noch|ja|mir|still))* (?:ein|a|der|the|nen|einen) (stop|stopp|target|ziel|stoploss)(?: ,)? (?:mach|setz|pack|leg|put|set|stick|make|stell)(?: (?:den|ihn|it|one|mal|bitte|da|rein|in|there|einen))* (?:bei|auf|at|to|zu)',
  (hit) => `${/stop|target|ziel/.exec(hit)![0]} at`,
);
rule(
  '(?:da |hier |there |dort )?(?:fehlt|fehlen|is missing|missing)(?: (?:noch|ja|mir|still))* (?:ein|a|der|the|nen|einen) (stop|stopp|target|ziel|stoploss)(?: ,)?|(?:stop|stopp|target|ziel) (?:fehlt|is missing)(?: noch)?(?: ,)?',
  (hit) => /stop|target|ziel/.exec(hit)![0],
);
rule(
  '(?:und |and |, )?(?:fuer|for|bei|on)(?: (?:den|the|my|meinen|short|long|trade|die|position|bei|von|on|in|vom))* (M\\d+)(?: (?:position|trade|short|long|auch|too|also|as well))* (?:eins|einen|one|nen|einer|another)(?: (?:at|bei|auf|zu))? ([ND]\\d+)|(?:und |and |, )?(?:can you |could you |kannst du |auch )?(?:put|stick|set|setz|mach|leg|pack) (?:one|einen|eins)(?: (?:on|for|bei|auf|in))+(?: (?:the|my|den|die|meinen))* (M\\d+)(?: (?:position|trade|short|long|auch|too|also|as well))* (?:at|bei|auf|zu) ([ND]\\d+)',
  (hit, b, before) => {
    const marks = [...before.matchAll(/ Z(\d+)(?= |$)/g)].map((x) => b.marks[Number(x[1])]!).filter((m) => m?.k === 'level'),
      words = [...before.matchAll(/ (stop|stopp|stoploss|sl|target|ziel|tp|takeprofit|kursziel)(?= |$)/g)].map((x) => x[1]!),
      what = marks.length
        ? (marks.at(-1) as { what: string }).what
        : words.length
          ? words.at(-1)!.startsWith('s')
            ? 'stop'
            : 'target'
          : null;
    return what ? `, and ${/M\d+/.exec(hit)![0]} ${what} at ${/[ND]\d+/.exec(hit)![0]}` : null;
  },
);
rule(
  '(M\\d+)(?: (?:still|really|also|auch|noch|just|unbedingt|defo))* (?:needs|need|braucht|wants|could use|kriegt|gets|bekommt)(?: (?:still|noch|auch|also))* (?:a|an|einen|nen|ein|its) (stop|stopp|stoploss|target|ziel)(?: ,)? (?:put|set|make|setz|mach|pack|leg|stick|say|sagen wir|slap)(?: (?:it|ihn|den|das|es|one|einen|eins|mal|bitte))* (?:at|bei|auf|zu|to)(?= [NDC]\\d)',
  (hit) => {
    const m = /(M\d+) .*?(stop|target|ziel)/.exec(hit)!;
    return `${m[1]} ${m[2]} at`;
  },
);
rule(
  '(?:kauf|kaufe|hol|get|buy)(?: (?:mir|me|noch|some))* (?:was|etwas|ein bisschen|bissl|bisschen)(?: (?:vom|von|von dem|of|the))* (M\\d+)(?: nach)?(?= .*[ND]\\d)',
  (hit) => `kauf ${/M\d+/.exec(hit)![0]}`,
);
rule(
  '(?:ach (?:komm|was|egal|doch|quatsch|geh)|na komm|oh come on|ah come on|ah screw it|screw it|ach|scheiss drauf)(?: [,.])?(?: (?:mach|nimm|lieber|doch|make it|do|sagen wir|say|gleich|ruhig))*(?= (?:(?:fuer|for|gleich) )?[ND]\\d)',
  (_h, _b, before) => (/ [ND]\d/.test(before) ? 'nein lieber' : null),
);
rule(
  '(?:buy|get|take|kauf|nimm|hol)(?: (?:them|sie|mir|me|bitte))? (?:all|alle)(?: (?:N\\d+|three|drei|two|four|of them|zusammen))?(?: (?:now|jetzt|today|please|bitte))*(?= (?:[,.]|$))',
  (_h, _b, before) => (/ (?:each|D\d+ in M\d+ und D\d+ in M\d+)(?= |$)/.test(before) ? { k: 'skip' } : null),
);
// ---- the order that waits
rule(`(?:(?:den|die|das|the|my|meine[nr]?|that|diese[nr]?|der) )(?:M\\d+ )?${ORDERED}${WAITS} ${AWAY}(?= (?:[,.]|$|and|und))`, (hit) =>
  (hit.match(/M\d+/g) ?? []).length > 1 || (hit.match(/[ND]\d+/g) ?? []).length > 1 ? null : cancelled(hit),
);
rule(
  `(?:das|the (?:one|thing)|that|die sache|the deal) (?:mit|with|at|bei)(?: (?:the|den|dem))? [ND]\\d+ (?:fuer|for|bei|on|in) M\\d+ ${AWAY}(?= (?:[,.]|$|and|und))`,
  cancelled,
);
rule(
  `(?:mach|nimm|take|get|schmeiss|hau|kill|cancel|loesch|scrap)(?: (?:mal|bitte|mir))* (?:die|den|the|my|meine) (?:M\\d+ )?(?:${ORDERED})(?: (?:weg|raus|off|out))? ,? ?(?:the one|die|den|that one) (?:at|bei|for|fuer|von) [ND]\\d+(?: ,? ?(?:not|nicht) (?:the|den|die|my) (?:trade|position|long|short))?`,
  cancelled,
);
rule(
  `(?:cancel|loesch\\w*|scrap|kill|storniere?|streich\\w*)(?: (?:the|die|den|my|M\\d+|order|orders|kauforder|bid))* ,? ?(?:not|nicht) (?:the|den|die|my) (?:trade|position|long|short)(?: itself| selbst)?(?= (?:[,.]|$))`,
  (hit) => hit.replace(/ ,? ?(?:not|nicht) .*$/, ''),
);
rule(
  `(?:forget|scratch|lose)(?: about)? (?:the|my|that) (?:M\\d+ )?(?:[ND]\\d+ )?(?:M\\d+ )?${ORDERED}(?: (?:at|for|on) (?:M\\d+|[ND]\\d+))?`,
  cancelled,
);
rule(
  `(?:(?:alle?s?|all|any|every)(?: (?:an|of|the|my|die|meine))*) (?:kauforders?|orders?|kaufauftraege|auftraege|bids|buys|buy orders)(?: (?:was|die|that|which|da|noch|is|are|ist|sind|still|there|so|thats))*(?: (?:wartet|warten|waiting|offen|open|pending|rumliegt|rumliegen))*(?: (?:ist|sind))? ${AWAY}(?= (?:[,.]|$|and|und))`,
  'cancel all orders',
);
rule(
  `(?:den|the|my|meinen?|die) (?:wartenden?|offenen?|pending|waiting|open|resting) (M\\d+) ${ORDERED}`,
  (hit) => `my ${/M\d+/.exec(hit)![0]} order`,
);
rule(
  `(?:the|dem|den|my|meinem|die|der) ${ORDERED} (?:der|die|das|that|which|thats)(?: (?:da|noch|still|is|there|gerade|grad|immer))* (?:wartet|waiting|offen ist|offen|open|pending|sitting there|sitting|drin ist|drin steht|steht)`,
  'my order',
);
rule(
  `(?:make|put|set|move|bring|change)(?: (?:it|that|the price|the limit))* (?:to |at )?([ND]\\d+) (?:on|for) (?:that|the|my) (M\\d+) ${ORDERED}`,
  (hit) => `move my ${/M\d+/.exec(hit)![0]} order to ${/[ND]\d+/.exec(hit)![0]}`,
);
rule(
  `(my M\\d+ order|(?:the|my|die|den) (?:M\\d+ )?${ORDERED})(?: (?:lieber|rather|better|doch|bitte|please|should be|soll))* (?:bei|auf|at|to|zu) ([ND]\\d+) (?:statt|instead of|anstatt|rather than|not|nicht)(?: (?:at|bei|auf))? [ND]\\d+`,
  (hit) => `move my ${/M\d+/.exec(hit)?.[0] ?? ''} order to ${/[ND]\d+/.exec(hit)![0]}`.replace('  ', ' '),
);
rule(
  '[ND]\\d+ (?:dollars? )?(?:teurer|billiger|hoeher|tiefer|higher|lower|guenstiger|dearer|cheaper)(?: ,)? (?:also|so|sprich|das heisst|meaning|thats|that is|dh|ie|namely|naemlich)(?: (?:auf|to|at|bei))? ([ND]\\d+)(?: (?:statt|instead of|anstatt|not)(?: [a-z]+)? [ND]\\d+)?(?: (?:als|as)(?: (?:the|neuer|new))* (?:kurs|preis|limit|price))?',
  (hit) => `auf ${[...hit.matchAll(/[ND]\d+/g)][1]![0]}`,
);
rule(
  `(?:you know )?(?:the|my|that|die|den) (M\\d+) (?:one|order|bid|buy|thing|kauf)(?: (?:down|up|waiting|sitting|there|unten|thats|that|is|still))* (?:at|bei|for|um) [ND]\\d+(?: ,)? (?:bring|move|make|put|take|raise|lift|lower|drop|zieh|setz|mach|bump|nudge|schieb)(?: (?:it|that|sie|den|die|ihn|up|down|a|bit|little|tad|hoch|runter|bisschen|ein))* (?:to|auf|at) ([ND]\\d+)`,
  (hit) => `move my ${/M\d+/.exec(hit)![0]} order to ${[...hit.matchAll(/[ND]\d+/g)].at(-1)![0]}`,
);
// ---- a stop that goes
rule(
  '(?:the|my|den|meinen|das|mein) (stop|stopp|stoploss|sl|target|ziel|tp|takeprofit)(?: (?:on|bei|of|for|von|vom|fuer|in|my|the|meinem|beim))+ (M\\d+)(?: ,)? (?:(?:just|bitte|please|can you|kannst du|mal) )*(?:take|nimm|mach|get|kill|remove|scrap|lose|delete|loesch|loesche|cancel|bin|drop|wirf|schmeiss)(?: (?:it|ihn|den|das|that|mal|bitte))+(?: (?:off|out|away|raus|weg|down))?(?: (?:for now|erstmal|please|bitte|again|wieder|completely|ganz))*(?= (?:[,.]|$|and|und))',
  (hit) => {
    const what = /^\S+ (s|t|z)/.exec(hit)![1] === 's' ? 'stop' : 'target';
    return `${/M\d+/.exec(hit)![0]} no ${what}`;
  },
);
rule(
  '(?:stop|stopp|stoploss)(?: (?:genau|exactly|right|just))* (?:da|dort|there|where|dorthin|dahin)(?: (?:haben|setzen|sein|liegen|hin))*(?: ,)?(?= (?:breakeven|wo ich|where i) )',
  'stop at',
);
rule(
  '(?:,|and|und)? ?(?:setz|mach|pack|leg|put|set|stick|move)(?: (?:da|den|the|bitte|please|einen|a|nen|stop|stopp|stoploss|my|meinen|mal|dann|mir|sl))+ (?:dahin|dorthin|there|hin|stop|stopp|stoploss)(?: (?:bitte|please|then|dann|hin|rein))*(?= (?:[,.]|$))',
  (hit, _b, before) =>
    / stop/.test(` ${hit}`) && / [ND]\d/.test(before) && / (?:raus|out|aussteigen|zu|close|sell)(?= )/.test(`${before} `)
      ? { k: 'skip' }
      : null,
);
// ---- more money behind a trade
rule(
  '(?:bump|raise|increase|boost|lift|pump|add|top|up|erhoeh|erhoehe|erhoehen|aufstocken|stock|heb|hebe)(?: (?:my|the|die|den|meine|der|up|mal|bitte|auf|to))*(?: (M\\d+))?(?: (?:long|short|trade|position|s))? (?:margin|marge)(?:(?: (?:on|for|bei|beim|fuer|of|von|my|the|der|die|dem|meiner|position|trade|long|short|up|to))*(?: (M\\d+)))?(?: (?:up|hoch|trade|position|long|short))*(?: (?:by|um|with|mit)) ([ND]\\d+)',
  (hit) => {
    const m = /M\d+/.exec(hit)?.[0];
    return m ? `add ${/[ND]\d+/.exec(hit)![0]} margin to ${m}` : null;
  },
);
rule(
  '(?:bei |on |for |fuer |to )?(M\\d+)(?: (?:position|trade|long|short))* (?:nimm|pack|leg|gib|tu|take|put|add|steck|schieb|throw|stick)(?: (?:noch|mal|bitte|nochmal|weitere|another|mir))* ([ND]\\d+)(?: (?:mehr|more|extra))? (?:fuer die|zur|in die|als|as|to the|for|in|auf die|to) (?:margin|marge|sicherheit|collateral)(?: (?:aus|von|from)(?: (?:dem|my|the|meinem))*(?: (?:freien|free|verfuegbaren))? (?:guthaben|balance|geld|cash|money))?',
  (hit) => `add ${/[ND]\d+/.exec(hit)![0]} margin to ${/M\d+/.exec(hit)![0]}`,
);
rule(
  '([ND]\\d+)(?: (?:bucks|more|extra|mehr))? (?:behind|into|to|onto|hinter|in|on|zu|auf)(?: (?:my|the|meinen|den|mein|dem|die))* (M\\d+)(?: (?:trade|position|long|short))? (?:as|als|for|fuer) (?:margin|marge|collateral|sicherheit|backing)',
  (hit) => `${/[ND]\d+/.exec(hit)![0]} margin to ${/M\d+/.exec(hit)![0]}`,
);
rule(
  '(?:erhoeh|erhoehe|bump|raise|increase) (?:die|the|my|meine) (?:margin|marge)(?: (?:bei|of|on|von|der|the|my|meinem|meiner|for|fuer))* (my M\\d+ (?:trade|position))(?: (?:um|by)) ([ND]\\d+)',
  (hit) => `add ${/[ND]\d+/.exec(hit)![0]} margin to ${/M\d+/.exec(hit)![0]}`,
);
// ---- being told
rule(
  '(?:(?:i|ich)(?: (?:just|also|auch|only|nur))* )?(?:want|need|would like|d like|like|moechte|will|haette gern|haett gern|brauch|brauche)(?: (?:gern|gerne|bitte))* (?:a|an|ne|eine|nen|einen|some|the) (?:notification|notice|push notification|push|heads up|alert|ping|message|nachricht|meldung|benachrichtigung|info|hinweis|alarm|warnung)(?: (?:on|to|aufs?|to) (?:my|the|mein|das)? ?(?:phone|handy|mobile|watch|uhr|screen|telefon))?(?: (?:haben|bekommen|kriegen|please|bitte))*',
  'tell me',
);
rule(
  '(?:give|gimme|send|shoot|drop|get|gib|schick|schicke|mach)(?: (?:me|mir|mal|bitte|us|also|auch))* (?:a|an|ne|eine|nen|einen) (?:notification|notice|push notification|push|benachrichtigung|mitteilung)(?: (?:on|to|aufs?) (?:my|the|mein|das)? ?(?:phone|handy|mobile|watch|uhr|telefon))?',
  'tell me',
);
rule(
  '(?:kannst|koenntest|kann|koennt|can|could)(?: (?:du|ihr|you|man))? (?:mir|me)((?: [^ ]+){1,7}?) (?:ne|eine|a|an|nen|kurz|mal) (?:nachricht|notification|message|meldung|info|push|benachrichtigung)(?: (?:schicken|senden|geben|send))?(?: (?:fuer|for|bei) (M\\d+))?(?: (?:mein|meine) ich)?',
  (hit) => {
    const at = /[NDC]\d+/.exec(hit)?.[0],
      m = /M\d+/.exec(hit)?.[0];
    if (!at || !m) return null;
    return `tell me when ${m} ${/C/.test(at) ? (/ (?:minus|down|runter|tiefer|weniger)(?= )/.test(hit) ? 'falls' : 'rises') : 'hits'} ${at}`;
  },
);
// "I've been thinking about it and I want …": they have made up their mind.
rule(
  '(?:(?:i |im |i am |ive |i have |ich |ich hab |ich habe )(?:been |was |just |lange |lang |viel |jetzt )*)(?:thinking|thought|think|nachgedacht|ueberlegt)(?: (?:about|darueber|drueber|on|over|it|this|that|a lot|hard|for a while|all day|all week|long|enough|nachgedacht|hin und her))*(?= (?:and|und|so|,|also) (?:now |jetzt |then )?(?:i |ich |lets |please |bitte |put |buy |sell |close |go |kauf|verkauf|mach|schliess))',
  { k: 'skip' },
);
rule('(?:hang|hold) on to(?= (?:(?:the|my) )*M\\d)', 'keep');
rule('(?:clear|clean|sweep) (?:out|up)(?= (?:the )?(?:rest|others|lot|remainder))', 'close');
rule(
  '(?:might|may|prob(?:ably)?|should|maybe|perhaps)(?: (?:should|ought to|as well|prob(?:ably)?|want to|just))+(?= (?:sell|close|buy|dump|short|long|cut|get|take)(?: |$))',
  (_h, _b, before) => (startsClause(before) ? { k: 'idle', over: 'sentence', ask: true } : null),
);
// "Leg mir noch zwanzig link zu."
rule(
  '(?:leg|lege|legt|legen)((?: (?:mir|mal|bitte|noch|ma|doch|ein paar|weitere|nochmal|jetzt))*) ([NDS]\\d+) (M\\d+) (?:zu|dazu|nach)(?= (?:[,.!?]|$|und|and|bitte|for|fuer))',
  (hit) => hit.replace(/^\S+.* ([NDS]\d+) (M\d+) \S+$/, 'kauf noch $1 $2'),
);
// "Die Hälfte vom Ether, ach komm, alles."
rule(
  '(?:, )?(?:ach|nee?|nein|naja|weisst du was|you know what|actually|scratch that|oh|sod it|screw it|fuck it|well|hell|komm|come on|quatsch|doch|lieber|sorry|wait|warte)(?: (?:,|ach|komm|come on|was|nein|no|doch|lieber|mach|make it|gleich|just|then|dann|sell|close|verkauf))* (?:alles|everything|all of it|all|ganz|the lot|the whole (?:thing|lot)|komplett)(?= (?:[.!?]|$))',
  (hit, _b, before) =>
    / [SCND]\d/.test(before) &&
    /(?:close|sell|verkauf|schliess|take|trim|zu|raus|weg|cut|dump|ditch)/.test(before) &&
    !/^(?:alles|all)/.test(hit)
      ? [{ k: 'fix' }, { k: 'part', fig: 'all' }]
      : null,
);
// "Auf 44, ne warte, 44 5": forty-four and a half, as it is said.
rule('(N\\d+) (?:(N\\d+)|acht|eins|one|eight)(?= (?:[,.!?]|$|bitte|please|und|and))', (hit, b, before) => {
  const [a, c] = hit.split(' ') as [string, string],
    x = b.taken.figures[Number(a.slice(1))]!,
    y = c.startsWith('N') ? b.taken.figures[Number(c.slice(1))]!.v : { acht: 8n, eight: 8n, eins: 1n, one: 1n }[c]! * 10n ** 18n;
  return x.v % 10n ** 18n === 0n &&
    x.v >= 10n ** 19n &&
    x.v < 10n ** 21n &&
    y > 0n &&
    y < 10n ** 19n &&
    y % 10n ** 18n === 0n &&
    / (?:to|auf|at|bei|stop|sl|target|ziel|tp|lieber|nein|no|nee?|warte|wait|sorry|,)$/.test(before)
    ? `N${made(b, 'N', x.v + y / 10n)}`
    : null;
});
// "Mach meine 40 link zu geld", "turn all my link into cash".
rule(
  '(?:mach\\w*|turn|convert|verwandel\\w*|verwandle|change)(?: (?:mal|bitte|all|alle|me|mir))* ((?:(?:my|the|mein\\w*|die|den|das) )*(?:[NS]\\d+ )?(?:(?:of|von) )?(?:(?:my|the|mein\\w*|die|den|das) )*M\\d+)(?: (?:coins?|position|trade|long|short))? (?:back )?(?:zu|in|into|to)(?: (?:the))? (?:geld|cash|dollars?|money|bares|kohle|bargeld|usd)',
  (hit) =>
    `verkauf ${/ ((?:(?:my|the|mein\w*|die|den|das) )*(?:[NS]\d+ )?(?:(?:of|von) )?(?:(?:my|the|mein\w*|die|den|das) )*M\d+)/.exec(hit)![1]!}`,
);
// "Aus dem Solana Short nen Long machen."
rule(
  '(?:mach\\w*|make|turn)?(?: ?(?:mal|bitte|please))* ?(?:aus|out of|from) (?:(?:the|my|dem|den|mein\\w*) )*(M\\d+) (long|short)(?: (?:position|trade))?(?: (?:bitte|mal|please|jetzt|now|doch|lieber))* (?:(?:a|an|einen?|nen|n|ne) )?(long|short)(?: (?:machen|mach|make|draus|bitte|please))*',
  (hit) => {
    const [, m, a, c] = /(M\d+) (long|short).* (long|short)/.exec(hit)!;
    return a === c ? null : `flip ${m} to ${c}`;
  },
);
// "Mach aus den 10 sol mal 7": so many stay. How many they have was taken out of the sentence before.
rule(
  '(?:mach\\w*|make)(?: (?:mal|bitte))* aus (?:(?:my|den|meinen|diesen|die|meine) )+(?:N\\d+ )?(?:of |von )?M\\d+(?: (?:coins?|long|short))?(?: (?:mal|bitte|nur|noch|lieber|doch|jetzt))* N\\d+(?: (?:draus|coins?))*',
  (hit) => {
    const [, m, n] = /(M\d+).* (N\d+)/.exec(hit)!;
    return `reduce ${m} to ${n} coins`;
  },
);
// "Take profit on sol and go long instead".
rule(
  '(?:close|exit|sell|cover|take profits? on|take the profits? on|get out of|schliess\\w*|raus aus)(?: (?:my|the|mein\\w*|den|die))* M\\d+(?: (?:long|short|trade|position))? (?:and|und|then|dann|,)(?: (?:then|dann|just|lieber))* (?:go|geh\\w*|switch to|turn|be)(?: (?:it|to|a|auf))* (?:long|short) (?:instead|stattdessen)',
  (hit) => {
    const [, m, c] = /(M\d+).* (long|short) (?:instead|stattdessen)$/.exec(hit)!;
    return `flip ${m} to ${c}`;
  },
);
// "My mate said I should short tesla", "I meant to short gold yesterday and forgot": told, and no order.
rule(
  '(?:(?:my|mein\\w*|the|der|die|a|ein\\w*) )?\\w+ (?:meinte|meint|sagte|sagt|said|says|told me|reckons|thinks|findet|raet|riet)(?: (?:to me|mir|zu mir|gestern|yesterday|neulich|immer|always))* ,? ?(?:dass |that )?(?:ich|i|we|wir)(?: (?:soll|sollte|should|ought to|must|have to|need to|muss|koennte|could))+',
  (hit, _b, before, after): Mark | null =>
    startsClause(before) && !/^(?:i|ich|we|wir) /.test(hit)
      ? { k: 'idle', over: 'sentence', ...(/^[^.!?]*[DN]\d[^.!?]*[NDC]\d/.test(after) ? { soft: true as const } : {}) }
      : null,
);
rule(
  '(?:i |ich |we )?(?:meant|wanted|was going|planned|was about|intended|wollte)(?: (?:to|eigentlich))*(?= .*(?:forgot|vergessen|never did|didnt|nie gemacht|missed it|verpasst))',
  { k: 'idle', over: 'sentence' },
);
// "And I'm wrong at 84", "I want off at 375".
rule(
  '(?:(?:,|and|und) )*(?:im|i am|ill be|id be|i|ich|bin ich|ich bin) (?:wrong|falsch|toast|dead|cooked|proven wrong|want (?:off|out)|want to (?:get off|get out|be out)|bail|quit|concede|shall concede|give up|tap out|fold|out|raus)(?: (?:if (?:it|its)(?: (?:is|hits|goes|gets))?|ich|dann))* (?:at|bei|above|below|over|under|ueber|unter|ab|to|on) (?:the )?([ND]\\d+)(?= (?:[,.!?]|$|and|und))',
  (hit, _b, before) =>
    / (?:M|Z)\d/.test(before) && /(?:wrong|falsch|toast|dead|cooked|concede|give up|quit|fold|tap out|bail)/.test(hit)
      ? `, stop at ${/[ND]\d+/.exec(hit)![0]}`
      : / (?:M|Z)\d/.test(before) && / want (?:off|to)/.test(hit)
        ? `, out at ${/[ND]\d+/.exec(hit)![0]}`
        : null,
);
// "Never mind the btc buy at 45,000."
rule(
  '(?:never ?mind|nevermind|forget|vergiss|scratch|skip)(?: (?:about|the|that|my|den|die|das|mein\\w*))+ (?:(M\\d+) )?(?:buy|order|bid|limit|kauf|kauforder|purchase|auftrag)(?! (?:M\\d|at market))',
  (hit) => `cancel the ${/M\d+/.exec(hit)?.[0] ?? ''} order`.replace('  ', ' '),
);
// "Open a long on ether with a stop at 1500": a new one, whatever is open.
rule(
  '(?:open|start|enter|oeffne|eroeffne|mach\\w*|starte)(?: (?:me|mir|mal|bitte|up))* (?:a|an|einen?|nen|n|a new|neuen|einen neuen) (long|short)(?: (?:position|trade))? (?:on|in|auf|bei|for|fuer) (?:(?:the|den|das|die) )*(M\\d+)',
  (hit) => {
    const [, side, m] = / (long|short)(?: \w+)? (?:on|in|auf|bei|for|fuer) (?:(?:the|den|das|die) )*(M\d+)$/.exec(hit)!;
    return `go ${side} on ${m}`;
  },
);
rule(
  '(?:im |i am |bin |so )*(?:scared|afraid|nervous|panicking|panicked|freaking out|worried)(?! (?:if|whether|about|to|that|of|it|dass|ob)(?: |$))(?= .*(?:close|out|sell|raus|zu|dump|exit))',
  { k: 'skip' },
);
rule(
  '(stop|sl|stopp|stoploss|ziel|target|tp) (?:ist|is|sei|soll sein|waere|would be|at|=)(?= [NDC]\\d)',
  (hit) => `${hit.split(' ')[0]} at`,
);
rule(
  '(?:do|make|go|mach|mache)(?: (?:the|das|a|genau))* (?:opposite|gegenteil|reverse|inverse)(?: (?:on|of|with|bei|von|mit|for))+ (?:(?:my|the|dem|der|mein\\w*) )*(M\\d+)',
  (hit) => `flip ${/M\d+/.exec(hit)![0]}`,
);
rule(
  '(?:ich )?(?:brauch|brauche|will|moechte|mag)(?: ich)? (?:(?:die|den|das|mein\\w*) )*(M\\d+)(?: (?:trade|long|short|position|coins?|dinger))? (?:nicht|nimmer|ned)(?: (?:mehr|laenger))*(?: ,)?(?= .*(?:verkauf|schliess|weg|raus|zu|close|sell))',
  (hit) => `${/M\d+/.exec(hit)![0]} ,`,
);
rule('(?:the|die|den|das) (?:other|another|andere[nr]?|uebrigen|restlichen|remaining)(?= [ND]\\d)', '');
/** "For half of that": of what was just said. */
rule('(?:(?:for|fuer|with|mit) )?(?:(?:the|die|der|den) )?S\\d+ (?:davon|of (?:that|it))', (hit, b, before) => {
  const from = lastFigure(before),
    s0 = b.taken.figures[Number(/S(\d+)/.exec(hit)![1])]!.v;
  // Only of an amount that opens something: "close half of it" is of the trade.
  if (
    !from ||
    !from.startsWith('D') ||
    !/(?:^| )(?:buy|long|short|kauf\w*|put|geh|go|invest|bung|stick|mach)(?= )/.test(before) ||
    /(?:close|sell|verkauf|schliess|take)/.test(before)
  )
    return null;
  return `fuer D${made(b, 'D', (b.taken.figures[Number(from.slice(1))]!.v * s0) / 10n ** 18n)}`;
});
// "100 dollars each in xrp and ada".
rule(
  '(?:(?:for|fuer|with|mit) )?(?:(?:je|jeweils|each) [DN]\\d+|[DN]\\d+ (?:je|jeweils|each))(?: (?:of|in|auf|von|worth|fuer|for|into|on))* M\\d+(?:(?: ?(?:,|and|und|&))* (?:(?:in|auf|of|on|into) )?M\\d+)+',
  (hit) => {
    const fig = /[DN]\d+/.exec(hit)![0],
      to = / (?:in|into|auf|on|worth) M\d/.test(hit) ? ' in' : '';
    return [...hit.matchAll(/M\d+/g)].map((m) => `${fig}${to} ${m[0]}`).join(' und ');
  },
);
rule('put (?:me|us) down (?:for|as|with)', 'buy');
rule('(?:beim|bei|im|in|auf|am|on) (M\\d+) (long|short)(?= (?:gehen|rein|reingehen|einsteigen|machen|sein|setzen))', (hit) =>
  hit.replace(/^\S+ (M\d+) (\S+)$/, '$2 $1'),
);
rule(
  '(?:a|an|another|einen?|nen|n|ein|noch einen|new|neuen) (M\\d+) (long|short)(?! (?:position )?(?:open|offen|thats|that|i have))',
  (hit) => hit.replace(/^.*(M\d+) (\S+)$/, '$2 $1'),
);
// "Sol short schließen", "eth long raus und direkt short rein".
rule(
  '(M\\d+) (long|short) (?:raus|zu|dicht|schliessen|closen|close|zumachen|weg)(?: (?:and|und|,|direkt|direct|directly|dann|then|gleich|stattdessen|instead|dafuer))+ (?:go |a |nen |einen )?(long|short)(?: (?:rein|gehen|auf|instead|machen))*(?! (?:[^ ]+ ){0,4}(?:[NDCSX]\\d|M\\d))',
  (hit) => {
    const [, m, a, b0] = /^(M\d+) (long|short).*? (long|short)(?: (?:rein|gehen|auf|instead|machen))*$/.exec(hit)!;
    return a === b0 ? null : `flip ${m} to ${b0}`;
  },
);
rule(
  '(M\\d+) (long|short) (?:schliessen|zumachen|closen|close|zu|dicht|raus|weg|beenden|aufloesen|glattstellen)(?= (?:[,.]|$|und|and|bitte|please|jetzt|now|dann|then))',
  (hit) => hit.replace(/^(M\d+) (\S+) \S+$/, 'schliesse my $1 $2'),
);
rule(
  '(?:(?:get|make|turn|mach|mache|go|switch|put)(?: (?:me|mir|mal|us|it|bitte|please))* )?(?:(?:a|einen?|nen) )?(long|short) (?:(?:on|in|bei|auf) )?(M\\d+) (?:instead of|statt|anstatt|anstelle von|rather than|not)(?: (?:a|the|einem?|nem))* (long|short)',
  (hit) => {
    const [, a, m, c] = /(long|short) (?:(?:on|in|bei|auf) )?(M\d+) .*(long|short)$/.exec(hit)!;
    return a === c ? null : `flip ${m} to ${a}`;
  },
);
rule(
  '(?:aus|from|out of)(?: (?:the|dem|meinem|my|that))* (long|short) (?:bei|auf|in|on|von|vom)(?: (?:the|dem|den))? (M\\d+)(?: (?:make|mach|mache|machst|wird|werde|wollen|bitte|please|mal|du|mir|wir))* (?:a|an|nen|einen|einem?|ein)? ?(long|short)(?: (?:machen|draus))*',
  (hit) => {
    const [, a, m, c] = /(long|short) (?:bei|auf|in|on|von|vom)(?: (?:the|dem|den))? (M\d+).* (long|short)/.exec(hit)!;
    return a === c ? null : `flip ${m} to ${c}`;
  },
);
// "Sell another two sol short" is short, and no way out of one.
rule(
  '(?:sell|verkauf(?:e|en)?)(?= (?:(?:me|mir|bitte|noch|a|an) )*(?:(?:another|more|extra|weitere|nochmal|noch) (?:(?:[NDS]\\d+|coins?|dollars?|worth|of|von|stueck|more|mehr) )*|[NDS]\\d+ (?:more|mehr|weitere) (?:of )?)M\\d+(?: [a-z]+)? short(?: |$))',
  'short',
);
rule(
  '(?:sell|verkauf(?:e|en)?)(?: (?:me|mir|bitte))* [NDS]\\d+(?: (?:coins?|dollars?|worth|of|von|stueck))* M\\d+ short(?! (?:position|trade))',
  { k: 'odd' },
);
rule('buy(?: me)? (N\\d+)(?: of (?:it|them|those|that))? back', (hit) => `close ${/N\d+/.exec(hit)![0]}`);
rule(
  '(?:im|i am|ich bin|bin|we are|were)(?: (?:already|currently|still|now|schon|gerade|noch|aktuell))* (long|short) (?:about |rund |etwa )?[ND]\\d+ (?:(?:of|coins?|worth|in|stueck) )*M\\d+',
  (hit, _b, before) =>
    startsClause(before) ? { k: 'held', side: / long /.test(hit) ? 'long' : 'short', coin: coinIn(hit), sure: true } : null,
);
// "To go with the forty I already own": how much there is.
rule(
  '(?:to go with|on top of|besides|next to|with|zu|neben|zusaetzlich zu|mit|passend zu)(?: (?:the|those|den|die|meinen|my))* N\\d+(?: M\\d+)? (?:(?:that|which|die) )?(?:i|ich)(?: (?:already|schon|bereits|still|noch))* (?:own|have|hold|got|hab(?:e)?|besitz(?:e)?|halte)(?: (?:already|schon))?',
  { k: 'skip' },
);
rule(
  '(?:, )?(?:das )?(?:haett|haette) ich(?: [a-z]+| T\\d+){0,6} sagen sollen|(?:, )?(?:is|thats|that is) what i (?:should have|shouldve) said(?: [a-z]+| T\\d+)*',
  { k: 'odd' },
);
rule(
  '(M\\d+)(?: (?:kurs|preis|price|stock|aktie))? (?:(?:s|is|ist|steht|liegt|notiert|sits|trades|costs|kostet|stands)(?: (?:now|jetzt|gerade|grad|currently|aktuell|right|just|only|nur|noch|schon|at|bei|auf|um|around|about|like|etwa|roughly|momentan|derzeit|sitting|trading|back|wieder))*|at) [ND]\\d+(?: (?:dollars?|now|jetzt|gerade|right now|das stueck|heute|today))*(?= (?:, (?:da|so|also|dann|then|buy|kauf\\w*|i|ich|go|geh\\w*|put|lets|time|zeit|sell|close|mach\\w*)|and ive got|and i have|and ,|und ich hab|so|und da|da geh)(?: |$))',
  (hit, _b, before) => (startsClause(before) ? { k: 'talk', coin: coinIn(hit) } : null),
);
// "Gold's going higher, I want a piece of that."
rule(
  '(?:the |der |die |das )?M\\d+(?: (?:s|is|ist|geht|gehts|will|wird|am|looks|sieht|keeps|has been|been|goes|going|headed|heading|like|its|noch|gerade|grad|definitely|bestimmt|sicher|gonna|go|zu|on the way|way|nur|only))* (?:up|down|higher|lower|hoch|runter|rauf|steigen|fallen|steigt|faellt|north|south|moon|climbing|falling|rising|dropping)(?: (?:more|weiter|noch|from here|soon|bald|today|heute|again|wieder|only))*(?= [,.] [a-z])',
  (hit, _b, before) => {
    const way = wayOf(hit);
    return startsClause(before) && way && !/^(?:if|when|wenn|falls)/.test(before)
      ? { k: 'talk', coin: coinIn(hit), way, ...factual(hit, before) }
      : null;
  },
);
// "Tesla earnings tonight": when something happens, and not when the order goes.
rule(
  '(?:earnings|zahlen|quartalszahlen|results|cpi|fomc|fed|news|meeting|conference|konferenz|decision|entscheidung)(?: (?:are|is|kommen|kommt|sind|ist|call|report|out|raus|coming|due|day))* (?:tonight|today|heute abend|heute nacht|heute|tomorrow|morgen|this week|next week|diese woche|naechste woche|later|after (?:the )?(?:close|bell)|before (?:the )?(?:open|bell)|nachboerslich)',
  { k: 'skip' },
);
// "Sold my bike, got 200 bucks": where the money is from.
rule(
  '(?:i )?(?:just |finally )?(?:sold|verkaufte) (?:my|the|our|mein\\w*|an? old) (?!M\\d|N\\d|D\\d|S\\d|longs?|shorts?|coins?|stocks?|shares?|half|rest|position|trades?|crypto|bags?|gold|aktien?|other|whole)[a-z]+(?: (?!and|for|got|und|so)[a-z]+)?(?= (?:,|and|for|got|und|so|fuer) )',
  { k: 'skip' },
);
// "Tesla's gonna tank, 400 on that": what they expect, and no order yet.
rule(
  '(?:(?:the|der|die|das) )?M\\d+(?: (?:stock|shares?|aktie|price|preis|kurs|coin))?(?: (?:s|is|are|has|will|wird|ist|geht|sieht|looks?|seems|feels?|gonna|going|gunna|goes|about|bound|set|ready|due|likely|sure|certain|has|got|to|be|for|a|an|like|its|just|really|definitely|probably|bestimmt|sicher|wohl|bald|soon|kurz|vor|davor|dabei|doch|ja|noch|only|nur|one|way|totally|absolutely|surely|clearly|im|in|den|dem|der|the|echt|voll|richtig|jetzt|now|gleich|heute|today|auch|schon|und|and|ab|weiter|wieder|again|gerade|grad|total|ordentlich|proper|properly|well|keeps|keep|kept|still|immer)){0,7} (?:' +
    `${SINKS}|${CLIMBS})(?: (?:soon|bald|hard|again|wieder|further|weiter|more|from here|big time|today|heute|tomorrow|this week|next week|diese woche|ordentlich|massively|badly|any ?time|any minute|a lot|at some point|i think|i reckon|imo|innit|i bet|mark my words|denke ich|glaub ich|finde ich|gehen|werden|now|jetzt|properly))*(?= (?:[,.!?;]|$|and i |so |also |und ich |(?:im|ich bin|ive had|get me|hol mich|nimm mich|take me|raus|close|sell|exit|bail|verkauf\\w*|schliess\\w*|mach) ))`,
  (hit, _b, before) => {
    const tail = hit.replace(/^(?:the |der |die |das )?M\d+/, ''),
      up = new RegExp(` (?:${CLIMBS})(?= |$)`).test(tail),
      down = new RegExp(` (?:${SINKS})(?= |$)`).test(tail);
    return (!startsClause(before) &&
      !/(?:^| )(?:think|reckon|glaub\w*|denk\w*|believe|feel|feeling|guess|bet|say|dass|that|finde|mein\w*|schaetz\w*|vermut\w*|fuercht\w*|hoff\w*|hope|expect|sure|sicher|wett\w*|because|weil|since|da|though|obwohl|although) $/.test(
        `${before} `,
      )) ||
      up === down ||
      / (?:not|never|nicht|kein)(?= |$)/.test(tail)
      ? null
      : { k: 'talk', coin: coinIn(hit), way: up ? 'up' : 'down', ...factual(tail, before) };
  },
);
// "The doge is long, isn't it": and what somebody else said to buy.
rule(
  ', (?:(?:so |das |that |thats what )?(?:hat|haben|meint|meinte|sagt|sagte|sagen|raet|riet|empfiehlt|said|says|told me|reckons)(?: [^ ,.]+){1,5} (?:gesagt|gemeint|geraten|empfohlen|geschrieben|erzaehlt|getippt|vorgeschlagen)|(?:so |das )?(?:sagt|sagte|meint|meinte|raet|empfiehlt|schreibt|schrieb)(?: (?:der|die|das|mein\\w*|ein\\w*|er|sie|jemand|mir|zu|immer|dauernd))*(?: \\w+){0,3}|(?:(?:my|the|a|some|this) )?(?:\\w+ ){1,3}(?:said|says|told me|keeps saying|told us|goes|reckons)(?: (?:to me|yesterday|last night|the other day|this morning|today|always|again))*)(?= (?:[.!?]|$))',
  (hit, _b, before) =>
    / (?:i|ich|we|wir|you|du) (?:said|says|told|goes)/.test(hit) ||
    !/(?:^| )(?:buy|sell|short|long|put|get|close|kauf\w*|verkauf\w*|schliess\w*|geh|nimm|hol|steck|invest\w*) /.test(before)
      ? null
      : { k: 'said' },
);
rule(
  '(?:(?:the|that|this) )?(?:one|coin|stock|thing|trade) (?:that )?(?:i|we|you|my \\w+|he|she|they) (?:was|were|had|did|told|mentioned|talked|said|saw|looked|showed)(?: [a-z]+)*',
  (hit, _b, before, after) =>
    /M\d/.test(before + after) || !/(?:^| )(?:buy|get|some of|long|short|sell|close|put|into|on)(?: |$)/.test(before)
      ? null
      : { k: 'cant', what: 'last' },
);
// "My niece just turned eighteen so buy me 18 dollars of it": there the order begins.
rule(
  '(?:so|also|deshalb|darum|therefore|drum|deswegen)(?= (?:please |just |lets |bitte |can you |could you |kannst du |go ahead and )*(?:buy|sell|close|put|get|set|short|long|cancel|kauf\\w*|verkauf\\w*|schliess\\w*|mach\\w*|setz\\w*|stell\\w*|nimm|hol|geh|cut|dump)(?: |$))',
  (hit, _b, before) => (startsClause(before) || before.trim().split(' ').length < 3 ? null : `, ${hit}`),
);
rule(
  '(?:(?:lets |please |bitte |ich will |i ))?(?:dont|do not|not|never|wont|im not|nicht)(?: (?:wanna|want to|gonna|going to|den|der|dem|die|das|the))* (?:chase|chasing|fomo(?: into| in)?|(?:M\\d+ )?hinterher ?(?:laufen|rennen|jagen))(?: (?:the|this|that|it|M\\d+|up|here|now|any ?more|pump|move|rally|down|after|oben|hier))*',
  (hit) => ({ k: 'talk', coin: coinIn(hit) }),
);
rule(
  '(?:im |i am |i |ich )?(?:looking|planning|hoping|want|wanting|id like|would like|moechte|will|plan) (?:to |ich )?(?:buy |get |sell |short |long )?(?:[^ ,.]+ ){1,5}(?:eventually|at some point|one day|someday|later on|down the line|sometime|irgendwann(?: mal)?)(?: (?:kaufen|holen|haben))?(?= (?:but|aber|[,.]))',
  (hit) => (/M\d/.test(hit) ? { k: 'talk', coin: coinIn(hit) } : null),
);
// "The btc order can stay, but close the trade."
rule(
  '(?:lass\\w*|leave|keep|let)(?: (?:the|die|den|my|mein\\w*|that|mir|bitte|please))* (?:M\\d+ )?(?:limit |buy |kauf)?(?:orders?|bid|auftrag)(?: (?:for|fuer|on|bei|von|auf|at|um) (?:the |den )?(?:M\\d+|N\\d+))*(?: (?:stehen|drin|da|alone|in|open|there|waiting|liegen|as it is|be|sit|bitte|so|ruhig))+',
  (hit) => ({ k: 'talk', coin: coinIn(hit) }),
);
rule(
  '(?:die |den |das |it |them |those )(?:brauch(?:e)?|will|moecht(?:e)?|mag) (?:ich |i )?(?:nicht|nimmer|net|ned)(?: mehr)?|(?:i |we )(?:dont|do not|no longer) (?:need|want) (?:it|that|them|this|those)(?: (?:any ?more|now|any longer))?(?= (?:[,.!]|$|so|and|und|also))',
  (_h, _b, before) =>
    /(?:^| )(?:loesch\w*|cancel\w*|storn\w*|streich\w*|weg|raus|verkauf\w*|schliess\w*|close|sell|kill|zu|scrap|bin|pull|remove|dump) /.test(
      before,
    )
      ? { k: 'skip' }
      : null,
);
rule(
  '(?:aufgeben|verkaufen|schliessen|zumachen|raus|abgeben|hergeben) (?:will|moecht\\w*|mag) ich(?: [a-z]+){0,5} (?:nicht|net|ned|nimmer)',
  { k: 'skip' },
);
rule(
  '(?:und |and |aber |but )?(?:ich |i )(?:will|mag|moechte|want|dont want|do not want)(?: (?:nicht|net|auch|ja|it to|that to|this to))*(?: ,)? (?:dass|that)?(?: ?[a-z]+){1,9}(?= (?:[,.]))',
  (hit) =>
    / (?:nicht|dont|do not|net) /.test(` ${hit} `) &&
    / (?:dass|weglaeuft|run away|slip|get away|happen|passiert|gucken|schauen|starren|stare|watch|look) ?/.test(hit) &&
    !/ (?:buy|sell|close|short|long|kauf\w*|verkauf\w*|schliess\w*|stop|ziel|target|order|trade|position|hebel|leverage) /.test(` ${hit} `)
      ? { k: 'skip' }
      : null,
);
rule(
  '(M\\d+) (S\\d+|all|ganz|komplett) (?:close|sell|schliessen|zu|verkaufen|closen|raus|weg)(?= (?:[,.]|$|and|und|please|bitte))',
  (hit) =>
    hit.replace(
      /^(M\d+) (S\d+|all|ganz|komplett) (\S+)$/,
      (_x, m: string, p: string, v: string) => `${/sell|verkauf/.test(v) ? 'sell' : 'close'} ${p.startsWith('S') ? p : 'all'} ${m}`,
    ),
);
rule('(?:a |nen |n )?(?:couple|pair)(?: of)?(?= M\\d)', (_h, b) => `N${made(b, 'N', 2n * 10n ** 18n)}`);
rule('(?:a|the|an|eine[nr]?) (?:purchase|buy|kauf) (?:of|von) (M\\d+) (?:and|und) (?:one|another|eine[nr]?) (?:of|von) (M\\d+)', (hit) =>
  [...hit.matchAll(/M\d+/g)].map((m) => m[0]).join(' and '),
);
rule(
  ', (?:also |so |dann |macht |thats |that is |which makes |makes |das (?:sind|waeren|macht) |das ist )+(?:dann |also )?(?:insgesamt|in total|zusammen|altogether|total|in summe|all together) N\\d+(?: (?:coins?|stueck|M\\d+|in total|total))*',
  (hit) => ({ k: 'total', fig: figIn(hit)! }),
);
rule(
  '(?:ich|i) (?:seh|sehe|hoer|cant|can not|kann|kanns|can)(?: (?:grad|gerade|jetzt|eh|hier|barely|hardly|not|nicht|nix|nichts|see|watch|look|read|it|the|den|das|die|auf|dem|on|at|my|mein\\w*|screen|display|bildschirm|handy|phone|chart|charts|hinschauen|hinsehen|gucken|schauen|a thing|anything|rauf|lesen))+(?= (?:[,.]|$|and|und))',
  (hit) => (/(?:seh|see|watch|look|gucken|schauen|hinsehen|read|lesen|hoer)/.test(hit) ? { k: 'skip' } : null),
);
rule('risk reward(?: ratio)?|chance risiko(?: verhaeltnis)?', '');
rule(
  '(?:gefaellt|gefallen|passt|behagt|taugt) mir (?:(?:so|gar|ueberhaupt|irgendwie|einfach|auch) )*(?:nicht|net|nimmer)(?: mehr)?|i dont like (?:it|that|this|the look of (?:it|that|this))(?: any ?more| at all)?',
  { k: 'skip' },
);
rule('(?:which |that |thats |die |das )?(?:hurts|tut weh)(?: (?:but|aber|though|a bit|schon|echt))*', { k: 'skip' });
// ---- said the everyday way
/** Words of an exit, a waiting order, leverage or margin: with one of them in it a phrase is about something else than how much of a trade. */
const OTHERS =
  / (?:stop|stops|stopp|stoploss|sl|target|targets|ziel|kursziel|tp|takeprofit|order|orders|bid|limit|auftrag|kauforder|leverage|hebel|margin|marge|sicherheit|collateral|alert|alarm|wecker)(?= |$)/;
const END = '(?= (?:[,.!?]|$|and|und|bitte|please|aber|but|dann|then|weil|because|wenn|if|sobald|when|once|falls))';
const MID = '(?: (?![,.!?](?: |$)|(?:and|und|aber|but|if|when|wenn|falls|sobald|once)(?: |$))[^ ]+)';
// "One day I'm gonna …", "I was wondering if you could …", "ich wollte fragen, ob ich … kann, und wenn ja, dann mach das".
rule(
  'T\\d+ (?:im|ill|i|we|well|were|id|ich|werd|werde|kauf|kaufe|hol|hole)(?: (?:gonna|going to|will|am gonna|am going to|want to|shall|ich|mir|get|buy))+',
  (hit, _b, before) => (startsClause(before) && /gonna|going|will|want|shall|werd|ich/.test(hit) ? { k: 'idle', over: 'sentence' } : null),
);
rule(
  '(?:(?:i|ich|we|wir|ja|hallo|hi|hello|hey|just|only|also|guten tag) )*(?:(?:was|am|im|were)(?: just)? (?:wondering|curious)|(?:wanted|want|would like|id like|was going|came)(?: just)? to ask|(?:wollte|wollt|moechte|moecht|wuerd gern|wuerde gern|wuerde gerne)(?: (?:mal|nur|kurz|dich|sie|eigentlich|bloss))* fragen)(?: ,)? (?:if|whether|ob) (?:i|you|we|ich|man|du|sie|wir)(?: (?:can|could|may|might|would)(?: (?:maybe|please|possibly|just|also))*)?(?= .*(?:kann|koennte|koennen|kannst|koenntest|can|could|kaufen|buy|sell|close|put|get|set|cancel))',
  '',
);
rule('(\\w+en) (?:kann|koennte|kannst|koennen|koenntest|koennten|darf)(?= (?:[,.?]|$|und|and))', (hit) =>
  /^(?:kaufen|verkaufen|schliessen|zumachen|setzen|legen|stornieren|loeschen|aendern|nachkaufen|holen|machen|stecken|packen) /.test(hit)
    ? hit.replace(/ \S+$/, '')
    : null,
);
rule(
  '(?:and|und|, and|, und)? ?(?:if so|wenn ja|if yes|falls ja|if thats ok|if thats okay|wenn das geht|if that works|falls das geht|wenns geht)(?: (?:,|then|dann|please|bitte|mach|mache|machst|do|das|es|it|that|go ahead|just|du))*',
  (_h, _b, before) => (/ (?:M|N|D)\d/.test(before) ? { k: 'skip' } : null),
);
rule(
  '(?:i|ich|ive|i have|hab|habe|we|wir)(?: (?:just|gerade|grad|only|eben|heute|today|hab|habe|have|ive|already|schon|gestern|yesterday|now))* (?:paid in|put in|deposited|transferred|topped up|added|loaded|sent)(?: (?!and |und |, )[a-z]+){0,2} [FDN]\\d+(?: (?:in|into my account|into it|aufs konto|to my account|on here|onto here))*|(?:ich )?(?:hab|habe)(?: (?:gerade|grad|heute|eben|mir|schon|jetzt|gestern|hier|erst|mal|aufs konto|ich))* [FDN]\\d+(?: (?:hier|aufs konto|auf mein konto))* (?:eingezahlt|ueberwiesen|aufgeladen|draufgeladen|reingetan|hochgeladen)',
  { k: 'talk', coin: null },
);
// "I just heard that palantir reports tomorrow", "ich glaub das wird gut".
rule(
  '(?:(?:ich|i|we|wir|er|he|she) )?(?:(?:hab|habe|have|just|gerade|grad|vorhin|heute|also|ja|eben|today|earlier|ive|neulich|wohl|mir) )*(?:gehoert|gelesen|mitbekommen|mitgekriegt|heard|read|hear|hoere|lese|seh|sehe|gesehen|seen|saw|noticed|gemerkt)(?: ,)? (?:that|dass|wie|how|das)(?: (?!(?:also|so|und|and|,|[.!?]|deswegen|darum|buy|kauf\\w*|sell|close|but|aber|then|dann|if|wenn)(?: |$))(?![NDCSX]\\d)[^ ]+){1,14}(?= (?:also|so|und|and|,|[.!?]|$|deswegen|darum|but|aber|then|dann))',
  (hit) => ({ k: 'talk', coin: coinIn(hit) }),
);
rule(
  '(?:(?:ich|i|and|und|also|so|ja) )*(?:glaub|glaube|denk|denke|think|reckon|feel like|hoff|hoffe|hope|finde|find|schaetz|schaetze)(?: (?:dass|that|,|ich|mal|ja))* (?:das|es|it|that|this|die|der|its|thats|theyre)(?: (?:wird|is|geht|will|be|looks|kommt|laeuft|wills|gets|going to|gonna|ist|sieht|schaut|are))*(?: (?!(?:also|so|und|and|but|aber|then|dann)(?: |$))[a-z]+){1,4}(?= (?:,|[.!?]|$|and|und|also|so|but|aber|then|dann))',
  (hit) =>
    OTHERS.test(` ${hit}`) || / (?:buy|sell|close|kauf\w*|verkauf\w*|zu|raus|out|long|short)(?= |$)/.test(hit) || wayOf(hit)
      ? null
      : { k: 'skip' },
);
rule(
  '(?:(?:and|und|,|because|weil|da|but|aber) )*(?:it|its|he|der|er|es|the price|der kurs|M\\d+)(?: (?:always|immer|just|has|hat|is|been|already|schon|halt))* (?:keeps?|kept|has been|been|prallt|bounced|bounces|bouncing|haengt|hovers?|hovering|stuck|dreht)(?: (?:bouncing|coming back|on|around|off|from|at|near|just|immer|wieder|bei|an|von|to|up|down|hovering|sitting|stuck|between|zwischen|ab|rum|about|like|so|currently|gerade|grad|now|the|den|der))+ [NDC]\\d+(?: (?:and|und) [ND]\\d+)?(?: (?:right|now|jetzt|gerade|ab|rum|all day|all morning|oder so|or so|ish|support|level|line|marke))*(?= (?:so|also|,|and|und|[.]|but|aber|then|dann))',
  (hit, _b, before) =>
    /(?:^| )(?:if|when|wenn|falls|sobald|once|stop|buy|at|target|until|bis)(?: [a-z]+){0,2} $/.test(`${before} `)
      ? null
      : { k: 'talk', coin: coinIn(hit) },
);
rule(
  '(?:then )?keeps? (?:on )?(?:going|falling|dropping|sinking|sliding|rising|climbing|running|crashing|pumping|bleeding)(?: (?:down|up|further|lower|higher|on|even))*(?= (?:to|till|until|past|below|above|under|down to|up to) [ND]\\d)',
  (hit) => (wayOf(hit) === 'down' ? 'falls' : wayOf(hit) === 'up' ? 'rises' : 'goes'),
);
// "In case it goes through", behind a stop: why it is there.
rule(
  '(?:just )?(?:in case|falls|fuer den fall dass|just in case|if|wenn|sollte|not that|damit|so)(?: (?:es|er|sie|it|its|things|das|that|doch|der|the|kurs|price|ding|thing|all|alles|mal|should|shit|hell|market|markt|noch|wieder|ganze))* (?:abstuerzt|abstuerzen|crasht|crashes|tanks|goes through|goes south|goes wrong|goes bad|goes against me|goes tits up|goes pear shaped|goes belly up|turns|turns against me|hits the fan|schief ?geht|schief laeuft|in die hose geht|nach hinten losgeht|gegen mich laeuft|gegen mich geht|kippt|dreht|falls apart|breaks loose|blows up|den bach runtergeht|den bach runter geht|baden geht|rauscht|einbricht|kracht)(?= (?:[,.!?]|$|und|and|but|aber))',
  (_h, _b, before) =>
    / (?:stop|sl|stopp|stoploss)(?: [a-z]+){0,4} [NDC]\d+(?: [a-z]+){0,3} ?$/.test(before) ||
    / [NDC]\d+ (?:stop|sl|stoploss) ?,? ?$/.test(before)
      ? { k: 'skip' }
      : null,
);
rule(
  '(?:mir|uns) (?:ist|wird|is|war|sind)(?: (?:das|es|der|die|ding))*(?: [a-z]+){0,3} zu (?:riskant|heiss|viel|stressig|hoch|unsicher|bunt|gefaehrlich|wackelig|nervig|spekulativ|wild|doof|bloed)(?: (?:mit|bei|beim|vom)(?: (?:dem|der|den|meinem|die))* (M\\d+)(?: (?:long|short|trade|position))?)?|(?:its|this is|thats|it is|this ones|this has got|its got|its getting)(?: [a-z]+){0,2} too (?:risky|much|hot|stressful|wild|scary|spicy|rich)(?: for (?:me|my liking|my taste))?(?: with (?:the )?(M\\d+))?',
  (hit) => ({ k: 'talk', coin: coinIn(hit) }),
);
rule('(?:ich )?weiss (?:ich |auch |ja |echt )*nicht|i (?:dont|do not) know|idk(?: man)?|dunno', (_h, _b, before, after) =>
  startsClause(before) &&
  !/^ (?:ob|wie|was|wann|wo|welche\w*|warum|wieso|wieviel|if|whether|what|how|when|where|which|why|who|about)(?= |$)/.test(after) &&
  / (?:M|S)\d/.test(after)
    ? { k: 'skip' }
    : null,
);
rule(
  '(?:its|it is|it|thats|that|es|das|der|er|the thing|nothing)(?: (?:is|just|geht|goes|aint|isnt|not|halt|ja|eh|really|been|s))* (?:going nowhere|doing nothing|dead money|a dud|happening(?: there)?|geht nicht weiter|bringt nichts|tut nichts|bringts nicht|bringt nix|tut sich nichts|tut sich nix|sitting there(?: forever| for ages)?|nowhere)(?: (?:forever|for ages|anyway|eh|sowieso))*',
  { k: 'skip' },
);
rule(
  '(?:, )?(?:not|nicht|kein\\w*|and not|und nicht|no)(?: (?:a|an|one|einen))? (?:cent|penny|dime|dollar|bit|rappen|pfennig)s? (?:less|more|weniger|mehr|under|lower|higher|cheaper)',
  { k: 'skip' },
);
rule(
  '(?:mm|hmm|hm|oh|ach|,)* ?(?:thats|das ist|das is|its|sind|that is)(?: (?:a|quite|ganz|schon|schoen|ja|echt|a bit|bisschen|actually|too|zu|viel))* (?:lot|viel|much|zu viel|too much|bisschen viel|happig|heftig|steep)(?= (?:,|and|und|so|also|[.]))',
  { k: 'skip' },
);
// "… , do half of that": half of what stood there.
rule(
  '(?:, |so |then |dann |also |well |actually |lieber |ach )*(?:do|make it|make that|lets do|mach|machs|machen wir|mach mal|mach lieber|nimm|take|just|only|nur|lieber|go with)(?: (?:mal|lieber|just|only|doch|nur|the))* S(\\d+)(?: (?:of|von|davon|the|that|it|dem|draus))*(?= (?:[,.!]|$|please|bitte|instead|stattdessen))',
  (hit, b, before) => {
    const fig = lastFigure(before),
      k = Number(/S(\d+)/.exec(hit)![1]);
    if (
      !fig ||
      OTHERS.test(` ${before.split(/ [.!?] /).at(-1)!}`) ||
      / (?:close|sell|dump|verkauf\w*|schliess\w*|raus|zu|trim|reduz\w*|cut|out)(?= |$)/.test(` ${before}`) ||
      !/ M\d/.test(before)
    )
      return null;
    const of = b.taken.figures[Number(fig.slice(1))]!,
      v = (of.v * b.taken.figures[k]!.v) / 10n ** 18n;
    return v > 0n ? `, nein ${fig[0]}${made(b, fig[0] as 'N' | 'D', v)}` : null;
  },
);
// "Close my btc, no, leave the btc, close the hype."
rule(
  '(?:close|sell|dump|cut|drop|exit|schliess\\w*|verkauf\\w*|mach|raus aus|out of|get out of|buy|kauf\\w*|long|short|cancel)(?: (?:my|the|den|die|das|mein\\w*|mal|bitte|all|of))* (M\\d+)(?: (?:zu|dicht|raus|weg|trade|long|short|out|position))*(?: ,)? (?:(?:no|nein|nee|ne|wait|actually|ach|oh|sorry|warte|halt|,|hang on|hold on|moment|doch) )+(?:leave|keep|lass|lasse|behalt|behalte)(?: (?:the|my|den|die|das|mein\\w*|mal))* (M\\d+)(?: (?:alone|open|running|be|laufen|offen|drin|stehen|trade|long|short|lieber|doch))*(?: (?:,|and|und|but|aber|instead))+',
  (hit, b) => {
    const [x, y] = [...hit.matchAll(/M(\d+)/g)].map((m) => b.taken.coins[Number(m[1])]!.ms[0]?.base);
    return x && x === y ? { k: 'skip' } : null;
  },
);
// ---- in
rule(
  '(?:(?:id|i|ich|wed|we|let|lemme|lets) )?(?:(?:would|want|wanna|like|will|please|can|you|me|moechte|bitte) )*(?:to )?(?:(?:be |get )?in on|get me in on|cut me in on|deal me in on|let me in on|count me in on|count me in for|sign me up for|put me down for|put me in for|put me in|set me up with|load me up with|fill me up with|fix me up with|line me up|mark me down for|stick me in|chuck me in|get me into|kit me out with|go in on|have me some|want a piece of|want a bit of|get a piece of|give me a piece of)(?= (?:[^ ,.]+ ){0,4}[MNDS]\\d)',
  'buy',
);
rule(
  '(?:jump|hop|dive|leap|pile|wade|plunge|climb|step|scoot|nip)(?: (?:back|straight|right|me))* (?:in|on|aboard|into)(?: (?:it|with|for|there|on))*',
  (_h, _b, before, after) =>
    / [NDSM]\d/.test(`${before}${after}`) && !/(?:^| )(?:if|when|once|wenn|it|they|people|to|he|she) $/.test(`${before} `) ? 'buy' : null,
);
rule(
  '(?:(?:have|having|take|taking|fancy|lets have|gimme|do) )(?:a |another |nen )?(?:(?:cheeky|little|small|quick|wee|tiny|big) )*(?:flutter|dabble|stab|crack|pop|go|shot|swing|dabble|nibble|bite)(?: (?:at|on|with|in|of|for))(?= (?:[^ ,.]+ ){0,3}[MNDS]\\d)',
  'buy',
);
rule(
  '(?:schnapp|krall|angel|sicher|greif|fisch|organisier)\\w*(?: (?:dir|mal|bitte|ma|ich))* (?:mir|uns)(?= (?:[^ ,.]+ ){0,5}[NDSM]\\d)|(?:und |, )?her mit(?= (?:[^ ,.]+ ){0,3}[NDSM]\\d)',
  'kauf',
);
rule(
  '(?:steig|steige|steigen|steigst|geh|gehe|spring|springe|huepf|kauf|kaufe|klink|klinke)((?: (?:ich|mich|mir|wir|du|mal|bitte|dann|da|auch|lieber|gleich|sofort|jetzt|noch|gerne?|direkt))*)((?: (?:mit|bei|fuer|um|zu|in|auf|den|dem|der|die|M\\d+|[NDS]\\d+|dollar|dollars|etwa|so|rund|noch|gleich|bitte|mal|da|auch|wieder)){1,7}) (?:ein|mit ein|rein)' +
    END,
  (hit) =>
    / [NDSM]\d/.test(hit)
      ? `kauf${/^\S+((?: (?:mit|bei|fuer|um|zu|in|auf|den|dem|der|die|M\d+|[NDS]\d+|dollar|dollars|etwa|so|rund|noch|gleich|bitte|mal|da|auch|wieder|ich|mich|mir|wir|du|dann|lieber|sofort|jetzt|gerne?|direkt))+) (?:ein|mit ein|rein)$/.exec(hit)?.[1] ?? ''}`.replace(
          / mit ein$/,
          '',
        )
      : null,
);
rule(
  '(?:hol|hole|hols|kauf|kaufe|buy|get|grab|gib|goenn|goenne|besorg|besorge|gimme|give|need|want|brauch|brauche|nehm|nehme|will|schnapp|take)(?: (?:mir|mal|me|bitte|ma|noch|please|uns|also|auch|jetzt|just|you|i|ich|gern|gerne))* (?:nen|einen|n|a|ein|ne|another|eine)(?: (?:weiteren?|extra|more|noch))? S\\d+(?: (?:a|of a|an|of an|von einem|ein))? M\\d+(?! (?:trade|position|long|short|zu|raus|weg|verkaufen))',
  (hit, b) => {
    const s = b.taken.figures[Number(/S(\d+)/.exec(hit)![1])]!.v;
    return s > 0n && s < 10n ** 18n ? `buy N${made(b, 'N', s)} ${/M\d+/.exec(hit)![0]}` : null;
  },
);
// "Bin bullish auf coinbase, 150 rein."
rule(
  '(?:(?:ich|i|we) )?(?:(?:bin|im|am|are|feeling|fuehl mich|feel|bleib|bleibe|remain|sind|got a|have a|hab n|hab ein) )?(?:(?:super|mega|sehr|very|really|pretty|voll|total|so|echt|ziemlich|quite|kinda|still|immer noch|noch|a bit|bisschen|weiterhin|gut|good|gutes|schlechtes|bad|langfristig|long term) )*(bullish|bearish|optimistisch|pessimistisch|positive|skeptisch|skeptical|gefuehl|feeling|hot|confident|nervous)(?: (?:on|about|auf|bei|fuer|fuers|over|mit))(?: (?:the|den|die|das|dem|der))* (M\\d+)(?= (?:[,.]|so|also|and|und|$|rn|right now|today|heute|gerade|now|jetzt))',
  (hit) => {
    const way = /bullish|optimist|positive|gute?s? gefuehl|good feeling|hot|confident/.test(hit)
      ? 'up'
      : /bearish|pessimist|skept|schlechtes|bad/.test(hit)
        ? 'down'
        : null;
    return { k: 'talk', coin: coinIn(hit), ...(way ? { way: way as 'up' | 'down' } : {}) };
  },
);
rule(
  '(?:(?:and|und|,|dann|then) )*(?:ich bin dabei|bin ich dabei|bin dabei|bin i dabei|im in|i am in|count me in|ich bin drin|bin ich drin|schlag ich zu|schlage ich zu|greif ich zu|greife ich zu|hol ich mir welche|nehm ich welche|nehm ich|nehm ich mit|kauf ich|kaufe ich|ill bite|im a buyer|im buying|im interested|bin ich kaeufer|bin ich interessiert)' +
    '(?= (?:[,.!]|$|with|mit|fuer|for))',
  (_h, _b, before) =>
    / M\d+(?: [a-z]+){0,4} (?:unter|ueber|bei|at|under|below|auf|to|hits|for|fuer|above|over)(?: [a-z]+){0,2} [ND]\d+(?: [a-z]+){0,2}$/.test(
      before,
    )
      ? 'buy'
      : null,
);
// "Near at 2 dollars, get me 50 of them": coins.
rule('(N\\d+) (?:of (?:them|those|these)|davon|stueck davon)', (hit, _b, before) => {
  const coin = lastCoin(before);
  return coin &&
    / (?:at|bei|@|zu|for|fuer) [ND]\d+/.test(before) &&
    /(?:^| )(?:get|buy|kauf\w*|hol|gib|give|grab|nimm|want|have)(?: (?:me|mir))?(?: [a-z]+)? $/.test(`${before} `)
    ? `exactly ${/N\d+/.exec(hit)![0]} ${coin}`
    : null;
});
// ---- how much of a trade goes, how much stays
rule(
  '(?:(?:,|but|aber|and|und|well|just|only|nur|or|naja|na|then|dann|ich|i|will|want to|lets|ach) )*(?:keep|leave|hold on to|hang on to|hold|behalt|behalte|behalten|lass|lasse)(?: (?:me|mir|only|just|nur|noch|about|ich|a|ein|the|im|in|drin|open|mal|bitte|aber|nen|eine?|say|etwa|over))* ([SCND]\\d+)(?: (?:of (?:it|them|that|those|my)|davon|coins?|stueck|worth|dollars?|in|on|open|running|laufen|laufe|drin|offen|there|stehen|liegen|uebrig|behalten|back|von|M\\d+|percent))*' +
    END,
  (hit, _b, before) =>
    /(?:^| )(?:close|sell|dump|get rid of|rid|verkauf\w*|schliess\w*|raus|zu|weg|ditch|cut|out|offload|bin|scrap|liquid\w*|exit|flog|trim|reduz\w*)(?: |$)/.test(
      before,
    ) &&
    !OTHERS.test(` ${hit}`) &&
    !/ [,.] .*(?:buy|kauf|long|short) /.test(before)
      ? { k: 'left', fig: Number(/[SCND](\d+)/.exec(hit)![1]) }
      : null,
);
rule(
  '(?:(?:nur|only|just|noch|bloss) )+([SCN]\\d+)(?: (?:stueck|coins?|davon|of them|of it))? (?:behalten|keep|kept|ueberlassen|uebrig lassen|halten|drinlassen|drin lassen|laufen lassen)(?: ,)?(?: (?:and|und|,|the|der|den|die|rest|restliche\\w*|andere\\w*|others?))+ (?:weg|raus|zu|verkaufen|verkauf|sell|close|can go|gone|out|kann weg|kann raus|abstossen|schliessen|loswerden|go)',
  (hit, b) =>
    `Z${b.marks.push({ k: 'act', act: 'close' }) - 1} Z${b.marks.push({ k: 'left', fig: Number(/[SCN](\d+)/.exec(hit)![1]) }) - 1}`,
);
rule(
  '(?:(?:and|und|,|the|der|den|die) )*(?:rest|others?|restliche\\w*) (?:weg|raus|zu|verkaufen|verkauf|can go|gone|out|kann weg|kann raus|abstossen|loswerden)' +
    END,
  (_h, b) => (b.marks.some((m) => m.k === 'left') ? { k: 'skip' } : null),
);
rule(
  '(?:schraub|schraube|dampf|dampfe|dreh|drehe|fahr|fahre|speck|stutz|stutze|kuerz|kuerze|schrumpf|schrumpfe|scale|scal|skalier|skaliere|zwick|knabber|nimm|nehm|zieh|hol|bau|baue|reduzier|reduziere|specke)(' +
    MID +
    '{1,8}) (?:runter|ab|zurueck|ein|raus|out|off|down|kleiner|zusammen)' +
    END,
  (hit, _b, _before) =>
    OTHERS.test(` ${hit}`) || !/ [MZ]\d/.test(hit) || !/ [SCND]\d/.test(hit) || / (?:auf|to|bei|at) [ND]\d/.test(hit)
      ? null
      : `trim${hit.replace(/^\S+/, '').replace(/ \S+$/, '')}`,
);
rule('(?:um|by) (?:ein|eine|einen|a|an|nen|about a|around a)(?= S\\d)', (hit) => /^\S+/.exec(hit)![0]);
rule(
  '(?:cut back(?: on)?|dial (?:back|down)|ease (?:off|back|up)(?: on)?|thin(?: out)?|whittle down|slim down|tone down|wind back|pull back(?: on)?|draw down|dock|slash|chop(?: down)?|prune|trim back|shed|water down|take the edge off|einkuerzen|runterschrauben|zurueckfahren|eindampfen|abspecken|herunterfahren|zurueckschrauben|verschlanken)(?= (?:[^ ,.]+ ){0,4}M\\d)',
  'trim',
);
rule(
  '(?:beef up|bulk up|build (?:up|on)|pad(?: out)?|boost|grow|expand|enlarge|fatten(?: up)?|feed|bolster|pump up|stack up|double up on|vergroesser\\w*|erweiter\\w*|verstaerk\\w*)(?= (?:(?:my|the|that|den|die|das|mein\\w*|dem|existing) )+(?:M\\d|(?:long|short|trade|position) ))',
  'add to',
);
rule(
  '(?:leg|lege|pack|packe|hau|haue|werf|wirf|schmeiss|schmeisse|steck|stecke|tu|gib|schiess|schiesse|schieb|butter|baller|ballere|kauf|kaufe|lad|lade|stock|stocke)(' +
    MID +
    '{1,8}) (?:nach|drauf|dazu|obendrauf|hinterher|obendrein)' +
    END,
  (hit, _b, before) =>
    OTHERS.test(` ${hit}`) || !/ [SCND]\d/.test(hit) || / (?:geht|faellt|steigt|sinkt|goes|going)(?= )/.test(before)
      ? null
      : `nachkaufen${hit.replace(/^\S+/, '').replace(/ \S+$/, '')}`,
);
rule(
  '([ND]\\d+)(?: (?:more|extra|another|mehr|dollars?|bucks|noch))* (?:behind|hinter)(?= (?:(?:my|the|that|mein\\w*|den|dem|die|this) )*M\\d)',
  (hit) => `${/^\S+/.exec(hit)![0]} margin on`,
);
rule(
  '(?:margin|marge)[ -]?(?:top ?up|nachschuss|erhoehung|aufstockung|boost|increase|injection)(?: (?:of|von|fuer|for|on|auf|bei))?',
  'add margin',
);
// ---- out
rule(
  '(?:call time on|call it quits on|throw in the towel on|give up on|(?:im|i am) over|sack(?: off)?|bin off|chuck out|wave (?:goodbye|bye(?: bye)?) to|say (?:good)?bye to|put an end to|turf out|boot out|hoof out|evict|settle(?: up)?|clear (?:out|down)|empty|bail from|ease out of|slip out of|back (?:out of|away from)|get shot of|shot of|see off|draw a line under|let go of|knock|liquidise|begrab\\w*|beerdig\\w*|stampf\\w*|saeg\\w*|abservier\\w*|entsorg\\w*|abwerf\\w*|schuettel\\w*|veraeusser\\w*|mach schluss mit|schluss mit|ende mit|mach feierabend mit)(?= (?:(?:the|my|that|this|those|whole|all|of|out|den|die|das|dem|der|mein\\w*|ganze\\w*|komplett\\w*) )*M\\d)',
  'close',
);
rule(
  '(?:zieh|ziehe|ziehen|ziehst)(?: (?:bitte|mal|jetzt|ich|wir|lieber|sofort))* (?:die )?(?:reissleine|notbremse)(?: (?:bei|auf|fuer|beim|mit|in|an))?(?= (?:(?:dem|der|den|mein\\w*) )*M\\d+(?! (?:bei|at|auf|wenn) [ND]\\d))',
  'schliess',
);
rule(
  '(?:lass|lasse)((?: (?:den|die|das|dem|mein\\w*|M\\d+|trade|long|short|bitte|mal|ganze\\w*))+) (?:gehen|los|fallen|sausen|ziehen|springen)' +
    END,
  (hit) => (/M\d/.test(hit) ? `schliess${hit.replace(/^\S+/, '').replace(/ \S+$/, '')}` : null),
);
rule(
  '(?:(?:go|geh|gehe|get|get me|mach mich|mach mi|be|ich will|want to be|wanna be|make me|take me|lets go|lets get|go completely|geh ganz|geh komplett) )+flat(?: (?:on|in|bei|auf|mit|with)(?: (?:the|my|den|dem))*(?= M\\d))?',
  (hit) => (/ (?:on|in|bei|auf|mit|with|the|my|den|dem)$/.test(hit) ? 'close' : 'close everything'),
);
rule(
  '(?:winners?|gewinner)(?: (?:kann|koennen|can|should|sollen|soll|duerfen|ruhig|die|einfach|ich|weiter))* (?:laufen|run|reiten|ride|running)(?: (?:lassen|lass ich|lass))?(?= (?:[,.]|$|and|und|but|aber))',
  (_h, _b, before) => (/(?:^| )(?:let|lass|the|die|meine|my|leave|keep) $/.test(`${before} `) ? null : { k: 'skip' }),
);
rule(
  '(?:losers?|verlierer)(?= (?:closen|zu|schliessen|raus|weg|dicht|close|cutten|cut|zumachen|verkaufen|out|killen|kicken)(?: |$))',
  (_h, _b, before) =>
    /(?:^| )(?:the|die|meine|my|all|alle|den|dem|that|biggest|groessten) $/.test(`${before} `) ? null : 'alle meine verlierer',
);
rule(
  '(?:was|that|die|which|whats|thats)(?: (?:so|noch|is|sind|are|gerade|alles|da))* (?:auf|on)(?: (?:a|the))* (fallende\\w*|sinkende\\w*|steigende\\w*|falling|rising|drop|rise)(?: (?:kurse\\w*|preise\\w*|prices?|market|maerkte))? ?(?:setzt|setzen|wettet|wetten|betting|bets?|spekuliert)?',
  (hit) => (/steig|ris/.test(hit) ? 'alle longs' : 'alle shorts'),
);
// ---- take profit, some of it
rule(
  '(?:take|taking|bank|book|skim|nimm|nehm\\w*|lock in|grab|cash in|pocket)(?: (?:me|mir|mal|bitte|just))*(?: (?:some|a bit|a little|a few|a little bit|etwas|ein bisschen|bisschen|n bisschen|a slice|a chunk))(?: of)?(?: (?:the|my|die|den))? (?:profits?|gains?|gewinne?|winnings|cash|money|chips)(?: (?:mit|off the table|off|out|from|on|of|in|bei|von|vom|aus|raus))*(?= (?:(?:the|my|that|den|dem|mein\\w*) )*M\\d)',
  (_h, b) =>
    ['close', 'less', 'some']
      .map(
        (x) =>
          `Z${b.marks.push(x === 'close' ? { k: 'act', act: 'close' } : x === 'less' ? { k: 'less' } : { k: 'part', fig: 'some' }) - 1}`,
      )
      .join(' '),
);
rule(
  `(?:nimm|nehm\\w*|hol\\w*|take)((?: (?:bei|from|on|vom|von|aus|beim|den|dem|der|M\\d+|mir|mal|bitte|my|the))*) (?:das geld|die kohle|the money|the cash|die knete|the bag)(?: (?:mit|raus|and run|home))?(?= (?:wenn|if|when|once|sobald|at|bei) )`,
  (hit) => `raus${/^\S+((?: (?:bei|from|on|vom|von|aus|beim|den|dem|der|M\d+|my|the))*)/.exec(hit)![1]}`,
);
// ---- the stop, said around
rule(
  `(?:(?:my|the|den|das|der|die|mein\\w*) )*(?:${STOP}|${TARGET})(?: (?:on|for|bei|auf|von|vom|beim|of|in)(?: (?:the|my|den|dem|der|mein\\w*))* M\\d+(?: (?:trade|long|short|position))?)? (?:brauch\\w* (?:ich|i|es|wir) (?:jetzt |da |eigentlich |auch )?(?:nicht|net)(?: mehr)?|can go|kann weg|kann raus|(?:is not|isnt|no longer) needed(?: anymore)?|muss weg|weg damit)`,
  (hit) => {
    const coin = /M\d+/.exec(hit)?.[0];
    return `kein ${/target|ziel|tp|profit|gewinn/.test(hit) ? 'target' : 'stop'}${coin ? ` on ${coin}` : ''}`;
  },
);
rule(
  `(?:(?:i|we|ich) )?(?:dont|do not|no longer)(?: (?:really|even))? (?:need|want)(?: (?:the|my|a|that))* (?:M\\d+ )?(?:${STOP}|${TARGET})(?: (?:on|for|there)(?: (?:the|my|that))*(?: M\\d+)?(?: (?:trade|long|short))?)?(?: (?:anymore|any more|any longer|now))?`,
  (hit) =>
    /no longer|anymore|any more|any longer/.test(hit)
      ? `no ${/target|ziel|tp|profit|gewinn/.test(hit) ? 'target' : 'stop'}${/M\d/.test(hit) ? ` on ${/M\d+/.exec(hit)![0]}` : ''}`
      : null,
);
rule(
  `(?:(?:and|und|,|&) )+(?:(?:the|den|das|my|die|mein\\w*) )*(?:${STOP}|${TARGET}) (?:too|also|auch|as well|gleich mit|with it|ebenso|genauso)`,
  (hit, _b, before) =>
    new RegExp(
      `(?:^| )(?:no|kein\\w*|remove|take|delete|loesch\\w*|weg|raus|ohne|scrap|cancel|get rid of|entfern\\w*|nimm|drop|bin) (?:[^ ]+ ){0,3}(?:${STOP}|${TARGET})(?= |$)|(?:${STOP}|${TARGET})(?: [^ ,.]+){0,4} (?:off|away|weg|raus|loeschen|entfernen|streichen)(?= |$)`,
    ).test(before) && !/ [NDC]\d/.test(before.split(/ [.!?] /).at(-1)!)
      ? `, no ${/target|ziel|tp|profit|gewinn/.test(hit) ? 'target' : 'stop'}`
      : null,
);
rule(
  '(?:please |bitte |just )*(?:take|get|nimm|mach|tu) (?:it|that|him|den|ihn|das|es)(?: (?:bitte|mal|please))* (?:away|off|out|weg|raus)',
  (_h, _b, before) => (/ (?:no|kein|keinen) (?:stop|target|ziel|sl|tp)(?: [^ ,.]+){0,3} ?,? ?$/.test(before) ? { k: 'skip' } : null),
);
rule(
  `(?:put|set|add|stick|setz\\w*|mach\\w*|leg\\w*|place|pop|gib|do)(?: (?:mir|me|mal|bitte|also|auch))* (?:one|einen|eins|nen|the same|another|another one)(?: (?:on|for|bei|auf|fuer|in|at))(?: (?:the|my|den|die|dem|mein\\w*))* M\\d+(?: (?:trade|long|short|position))? (?:at|bei|auf|to|for|around) [NDC]\\d+`,
  (hit, _b, before) => {
    const last = [...before.matchAll(new RegExp(` (${STOP}|${TARGET})(?= |$)`, 'g'))].at(-1)?.[1];
    return last ? `${last} of ${/M\d+/.exec(hit)![0]} ${hit.replace(/^.*M\d+(?: (?:trade|long|short|position))? /, '')}` : null;
  },
);
rule(
  '(?:protect|secure|safeguard|insure|sicher|sichere|sichern|schuetz|schuetze|absichern)((?: (?:my|the|den|die|das|mein\\w*|mal|bitte|M\\d+|trade|long|short|position))+) (?:at|with|bei|auf|mit|down to) ([NDC]\\d+)(?: ab)?',
  (hit) => (/M\d/.test(hit) ? `stop on ${/M\d+/.exec(hit)![0]} at ${/[NDC]\d+/.exec(hit.replace(/M\d+/, ''))![0]}` : null),
);
rule(
  '(?:(?:a|the|my|nen|einen|der|die|das|den|mein\\w*|hard|with) )*(?:floor|notausstieg|notausgang|cut ?off|bail ?out(?: (?:point|price|level))?|get ?out (?:point|price|level)|escape hatch|safety net|safety|sicherung|absicherung|schmerzgrenze|pain threshold|pain point|line in the sand|verlustschwelle|rettungsleine|untergrenze|auffangnetz)(?= (?:(?:at|bei|is|ist|auf|of|von|liegt|on|fuer|for|M\\d+|my|den|the) )*[NDC]\\d)',
  'stop',
);
// "Target three times what I risk", "Ziel zwei zu eins".
rule(
  'X(\\d+) (?:what|the amount|that|as much as|as much|das|was|dessen|von dem|mal das|mal mein)(?: (?:i|im|i am|ich|was|of|what|ive|could|stand to|to|got|have))* (?:risk|risking|riskier\\w*|lose|losing|risiko|verlier\\w*|at risk|einsatz)(?:e)?|X(\\d+) (?:the|my|das|mein|des) (?:risk|risiko|risikos|risiko)',
  (hit, b) => `R${made(b, 'R', b.taken.figures[Number(/X(\d+)/.exec(hit)![1])]!.v)}`,
);
rule(`(${TARGET})(?: (?:at|bei|is|ist|of|von|a|mit|auf|=|like|etwa|von|wie))* N\\d+ (?:to|zu|:) (?:one|eins|N\\d+)`, (hit, b) => {
  const [x, y] = [...hit.matchAll(/N(\d+)/g)].map((m) => b.taken.figures[Number(m[1])]!.v),
    one = 10n ** 18n;
  const best = y === undefined || y === one ? x! : x === one ? y : null;
  return best === null || best > 50n * one ? null : `${new RegExp(`^(?:${TARGET})`).exec(hit)![0]} R${made(b, 'R', best)}`;
});
rule(
  '(?:(?:and|und|but|aber|,|also) )*(?:(?:i|ich|we) )?(?:(?:can|could|am|im|be|kann|koennte|bin|would|only|just|nur) )*(?:(?:ok|okay|fine|happy|good|comfortable|cool|easily|locker|willing|prepared|ready|gut|bereit) )*(?:(?:live with|stomach|afford|handle|take|with|to|cope with|swallow|mit|damit leben) )+(?:losing|lose|a loss of|to lose|the loss of|verlust von|einem verlust von) ([NDC]\\d+)(?: (?:on|for|bei|auf) (?:this|it|that|dem|der|den)(?: (?:one|trade|ding))?)?',
  (hit) => `risk ${/[NDC]\d+/.exec(hit)![0]} ,`,
);
rule(
  '(?:ich )?(?:kann|koennte|wuerde)(?: (?:maximal|hoechstens|bis zu|locker|auch|mir))* ([NDC]\\d+)(?: (?:verlust|dollar))? (?:verkraften|verschmerzen|verlieren|leisten zu verlieren|riskieren|aushalten)|([NDC]\\d+) (?:darf|duerfen|kann)(?: (?:es|er|ich|das|der))*(?: (?:mich|maximal|hoechstens))* (?:kosten|verlieren|draufgehen|weg sein|minus machen)|(?:the )?most i(?: want to| wanna|ll| will| can)? lose(?: (?:is|on it|here))* ([NDC]\\d+)|([NDC]\\d+)(?: (?:is|ist))? (?:the most|all|as much as|my max|tops) (?:i want to|i wanna|i can|ill|im willing to) (?:lose|risk)',
  (hit) => `risk ${/[NDC]\d+/.exec(hit)![0]} ,`,
);
rule('(M\\d+) (long|short)(?= (?:(?:with|mit|and|und|,|a|an|einem|nem|bei) )*(?:stop|sl|stopp|stoploss) )', (hit, _b, before) =>
  / (?:risk|riskier\w*) (?:[^ ]+ ){0,4}(?:[NDC]\d+) (?:[a-z]+ ){0,3}$/.test(`${before} `) &&
  !/(?:my|mein\w*|the|den|dem) $/.test(`${before} `)
    ? `${/long|short/.exec(hit)![0]} ${/M\d+/.exec(hit)![0]} ,`
    : null,
);
// ---- the order that waits, moved
rule(
  '(?:(?:my|the|that|this|den|die|das|der|mein\\w*|please|bitte) )*(?:(?:waiting|open|pending|offene\\w*|wartende\\w*|limit) )*((?:M\\d+ )?)(?:(?:buy|kauf|limit) )?(?:order|bid|buy|auftrag|kauforder|kauf|kaufauftrag|limit)((?: (?:bitte|mal|lieber|doch|please|change|aendern|rather|from|von|N\\d+|jetzt|now|kannst du|noch|moechte ich|wuerd ich|gern|gerne|ein bisschen|bisschen|etwas))*) (?:auf|to|nach) ([ND]\\d+)(?: (?:raufsetzen|hochsetzen|runtersetzen|setzen|ziehen|hochziehen|runterziehen|schieben|verschieben|legen|verlegen|stellen|umstellen|heben|anheben|senken|absenken|aendern|anpassen|machen|bringen|korrigieren|move|change|instead|rauf|hoch|runter|abaendern|umlegen|hochnehmen|runternehmen))+',
  (hit, _b, before) =>
    /(?:^| )(?:stop|sl|sell|verkauf|target|tp|if|when|wenn) $/.test(`${before} `) || / from .* from | von .* von /.test(hit)
      ? null
      : `change my ${/M\d+/.exec(hit)?.[0] ?? ''} order to ${[...hit.matchAll(/[ND]\d+/g)].at(-1)![0]}`.replace('  ', ' '),
);
rule(
  '((?:M\\d+ )?)(?:order|bid|kauforder|auftrag|limit order|buy order) (?:change|aendern|update|move|verschieben|anpassen|umstellen|edit)(?: (?:it|bitte|please|mal))* (?:to|auf|nach) ([ND]\\d+)',
  (hit) => `change my ${/M\d+/.exec(hit)?.[0] ?? ''} order to ${/[ND]\d+/.exec(hit)![0]}`.replace('  ', ' '),
);
rule(
  '(?:bump|move|raise|lift|push|nudge|lower|drop|pull|shift|hike|drag|slide|bring|walk|take|scoot|shove|heb|hebe|zieh|ziehe|schieb|schiebe|setz|setze|leg|lege|change|make|adjust|put)(?: (?:mir|mal|bitte|please|up|down))* (?:(?:that|the|my|this|den|die|das|der|mein\\w*|waiting|open|pending|offene\\w*|wartende\\w*|limit|old|existing) )+((?:M\\d+ )?)(?:buy|kauf|bid|order|limit|kauforder|buy order|entry|auftrag)(?: (?:order|limit|up|down|hoch|runter|rauf|a bit|bisschen|lieber|mal|bitte|a touch|a little|from|von|N\\d+|slightly|doch))* (?:to|auf|nach|zu) ([ND]\\d+)',
  (hit, _b, before) =>
    /(?:^| )(?:if|when|wenn|dont|not) $/.test(`${before} `)
      ? null
      : `change my ${/M\d+/.exec(hit)?.[0] ?? ''} order to ${[...hit.matchAll(/[ND]\d+/g)].at(-1)![0]}`.replace('  ', ' '),
);
rule(
  '(orders?|bids?|buy|kauf|kauforder|auftrag)(?: ,)?(?: (?:that|which|den|die|das))? (?:ive|i have|i|we|ich|its|thats)(?: (?:still|just|noch|only|immer|got|have|had|hab|habe|da))* (?:waiting|sitting|open|pending|resting|left|parked|offen|laufen|liegen|stehen|drin|there)(?: (?:in|there|around|somewhere|hab|habe|out|da|rum|on the book|for it))*',
  (hit) => /^\S+/.exec(hit)![0],
);
rule(
  '(?:everything|all|alles|anything|whatever)(?: (?:thats|that is|that are|which is|was|whats|is|are|still|noch|da|just|gerade|so|i have|ive got|ich hab))+ (?:waiting|pending|wartet|unfilled|not filled|in the queue|queued|nicht ausgefuehrt\\w*|resting)(?: (?:there|around|noch|ist|still|yet))*',
  (_h, _b, before) =>
    /(?:^| )(?:cancel\w*|loesch\w*|stornier\w*|streich\w*|kill|pull|scrap|remove|delete|bin|raus|weg|drop|clear)(?: [^ ]+){0,3} $/.test(
      `${before} `,
    )
      ? 'all orders'
      : null,
);
rule(
  '(?:(?:,|but|and|just|aber|und|nur) )*(?:leave|keep|lass\\w*|behalt\\w*)(?: (?:the|my|den|die|das|mein\\w*|ich))+ (?:trade|position|long|short|coins?|trades|positions)(?: (?:itself|selbst|alone|be|open|running|as is|as it is|as they are|laufen|offen|in ruhe|stehen|drin|there|on|untouched|weiter))+',
  (_h, _b, before) =>
    /(?:^| )(?:orders?|bid|auftrag|kauforder|limit|buy|alert|stop|target)(?: [^ ]+){0,3} $/.test(`${before} `) &&
    !/ M\d+ (?:trade|long|short|position)(?= )/.test(_h)
      ? { k: 'skip' }
      : null,
);
// ---- which way round it was said
rule(
  '(M\\d+) (long|short|trade|position) (?:auf|to) (X\\d+) (?:stellen|setzen|aendern|hochsetzen|runtersetzen|machen|drehen|hochdrehen|runterdrehen|schrauben|hochschrauben|umstellen|anpassen|bringen|hochziehen|please|bitte)',
  (hit) => `my ${hit.replace(/ \S+$/, '')}`,
);
rule(
  '(?:leverage|hebel)(?: (?:bitte|mal|please|a bit|bisschen|etwas|noch|ein bisschen|ma|on|bei|auf|fuer|for|of|von|vom|beim|(?:the|my|den|dem|der|mein\\w*)|M\\d+|trade|long|short))* (?:hoch|runter|rauf|up|down|higher|lower|hoeher|niedriger|anpassen|aendern|change|adjust|raise|erhoehen|senken|reduzieren|kleiner|groesser)(?! (?:to|auf|by|um) [XN]\\d)(?: (?:bitte|please|machen|setzen|stellen|drehen|schrauben))*' +
    END,
  (hit, b, before, after) =>
    /[XN]\d/.test(`${before}${after}`) ? null : `Z${b.marks.push({ k: 'act', act: 'leverage' }) - 1} ${/M\d+/.exec(hit)?.[0] ?? ''}`.trim(),
);
rule(
  '(?:change|adjust|raise|lower|up|increase|reduce|turn (?:up|down)|crank(?: up)?|aender|aendere|erhoeh|erhoehe|senk|senke|dreh)(?: (?:mal|bitte|me|mir|the|my|den|die|das|mein\\w*))* (?:leverage|hebel)(?: (?:on|bei|auf|fuer|for|of|von|vom|beim)(?: (?:the|my|den|dem|der|mein\\w*))* (M\\d+)(?: (?:trade|long|short))?)?(?: (?:a bit|bisschen|etwas|please|bitte|hoch|runter|rauf|up|down))*' +
    END,
  (hit, b, before, after) =>
    /[XN]\d/.test(`${before}${after}`) ? null : `Z${b.marks.push({ k: 'act', act: 'leverage' }) - 1} ${/M\d+/.exec(hit)?.[0] ?? ''}`.trim(),
);
rule('(?:bei|at|zu|um|for|fuer) ([ND]\\d+) limit(?= [NDCX]\\d)', (hit) => `limit bei ${/[ND]\d+/.exec(hit)![0]}`);
rule(
  '(?:fuer|mit) N\\d+(?= M\\d+(?: (?:kauf\\w*|buy|hol\\w*|long|short|rein|nachkaufen|einsteigen|shorten|longen|geht|bitte|,|[.?!]|$))?)',
  (hit, b, before, after) => {
    const g = b.taken.figures[Number(/N(\d+)/.exec(hit)![1])]!;
    // A price for one of them makes it a number of coins.
    if (
      / (?:pro|per|je|das|the) (?:stueck|coin|piece|unit|pop)| each | apiece | a (?:piece|pop) |^ M\d+(?: [a-z]+){0,2} (?:zu|at|bei|@) [ND]\d/.test(
        `${after} `,
      )
    )
      return ` N${/N(\d+)/.exec(hit)![1]}`.trim();
    return g.v >= 20n * 10n ** 18n && !/(?:^| )(?:verkauf\w*|tausch\w*|sell|close|schliess\w*|stop|gegen) /.test(`${before} `)
      ? `${/^\S+/.exec(hit)![0]} D${made(b, 'D', g.v)}`
      : null;
  },
);
rule(
  '(?:mach|pack|nimm|hol|tu|leg|setz)(?: (?:mir|mal|bitte|den|die|das|dem|noch))* (M\\d+) (?:bei|zu|um) ([ND]\\d+) (?:rein|ins depot|dazu)',
  (hit) => `kauf ${/M\d+/.exec(hit)![0]} bei ${/[ND]\d+/.exec(hit)![0]}`,
);
rule(
  '(?:schiess|schiesse|hau|pack|leg|buttere?)((?: (?:bei|beim|zum|den|dem|der|die|M\\d+|long|short|trade|noch|nochmal|mal|bitte))+) ([ND]\\d+) (?:margin|marge|sicherheit)(?: (?:nach|drauf|rein|dazu))?',
  (hit) => (/M\d/.test(hit) ? `add ${/[ND]\d+/.exec(hit)![0]} margin to ${/M\d+/.exec(hit)![0]}` : null),
);
rule(
  '(?<=[NDSC]\\d+ )(?:reichen|reicht|genuegt|genuegen|is enough|are enough|is plenty|will do|should do|should do it|does it|langt|langen|tuns auch|tuts auch)(?= (?:[,.]|$|and|und))',
  '',
);
rule('(?:a |the |einen )?(nickel|dime|penny)(?= (?:[,.?!]|$|again|or|and|mark|each|lads|mate|please|per))', (hit, b, before) =>
  /(?:^| )(?:to|at|hits|below|under|above|for|reaches|touches|over|is|costs|by)(?: [a-z]+)? $/.test(`${before} `)
    ? `D${made(b, 'D', (hit.includes('nickel') ? 5n : hit.includes('dime') ? 10n : 1n) * 10n ** 16n)}`
    : null,
);
rule('i wanna (?=(?:know|hear|be told|get told|be warned|be pinged))', 'i want to ');
rule(
  '(?:stop )?(?:auf|bei|at|to|zu) N\\d+(?= , (?:also |quasi |sprich |i mean |meaning |thats |heisst )*(?:da |wo |dort )*(?:breakeven|entry|einstand|einstieg))',
  (hit, b) => (b.taken.figures[Number(/N(\d+)/.exec(hit)![1])]!.v === 0n ? `${/^stop /.exec(hit)?.[0] ?? ''}to breakeven`.trim() : null),
);
rule(
  `(${STOP})(?: (?:bitte|mal|direkt|gleich|on M\\d+|bei M\\d+|von M\\d+))* (?:auf|to) N\\d+(?= (?:[,.]|$|ziehen|setzen|legen|stellen|schieben|nachziehen|bitte|please|and|und))`,
  (hit, b) => (b.taken.figures[Number(/N(\d+)$/.exec(hit)![1])]!.v === 0n ? hit.replace(/N\d+$/, 'breakeven') : null),
);
// "I'm buying a boat", "gonna buy myself a tesla": no coin and no share.
const THINGS =
  '(?:car|boat|house|flat|bike|phone|laptop|coffee|coffees|beer|beers|pizza|burger|holiday|dog|cat|sofa|tv|ring|dress|watch|lambo|lamborghini|ferrari|porsche|bmw|mercedes|audi|auto|haus|wohnung|fahrrad|handy|kaffee|bier|urlaub|hund|katze|uhr|kleid|boot|motorrad|motorbike|roller|scooter|moped|van|caravan|wohnmobil|fridge|kuehlschrank|waschmaschine|couch|island|yacht|round|drinks?|lunch|dinner|tickets?|presents?|gifts?|geschenke?|shoes|schuhe|jacket|jacke|kebab|doener|sandwich|cake|kuchen|icecream|eis|guitar|gitarre|piano|klavier|pool|garden|garten|ps5|playstation|xbox|bed|bett|mattress|matratze|kitchen|kueche|mortgage|groceries|milk|milch|bread|brot|broetchen|wine|wein|pint|pony|horse|pferd|truck|truck|suv|convertible|cabrio|plane ticket|flug|fluege|flights?)';
// "Hold my btc till I'm up 40, then sell", "let hype run until 75 and close it".
rule(
  '(?:and |und |just |einfach |please |bitte )*(?:hold|halte?|keep|let|lass(?:t|en)?|wait)(?: on to| onto| with)?(?=(?: (?:my|the|mein\\w*|den|die|das|dem|it|them|es|sie|ihn|M\\d+|longs?|shorts?|position|trade|run|running|ride|open|offen|laufen|going|weiter)){0,5} (?:until|till|til|bis) )',
  (_h, _b, before, after) =>
    /(?:^|[,.] |then |and |dann |und )$/.test(`${before} `.replace(/^ $/, '')) &&
    / (?:sell|close|out|exit|raus|verkauf\w*|schliess\w*|zu|zumachen|dump|cash)(?= )/.test(`${after} `)
      ? { k: 'skip' }
      : null,
);
rule('(?:run|running|ride|open|offen|laufen|going)(?= (?:until|till|til|bis) )', (_h, _b, before, after) =>
  / Z\d+(?: (?:my|the|mein\w*|den|die|das|dem|it|them|es|sie|ihn|M\d+|longs?|shorts?|position|trade)){1,4}$/.test(before) &&
  / (?:sell|close|out|exit|raus|verkauf\w*|schliess\w*|zu|zumachen|dump|cash)(?= )/.test(`${after} `)
    ? { k: 'skip' }
    : null,
);
// "Hey before I forget, …", "by the way".
rule(
  '(?:, )?(?:before|bevor|ehe|eh) (?:i|ich|ichs|ich es|we) (?:forget|vergess\\w*|forget it|vergess\\w* es)|(?:, )?(?:by the way|btw|uebrigens|nebenbei)(?: ,)?|(?:weisst|wisst) (?:du|ihr) was(?: ,)?|know what(?: ,)?',
  '',
);
rule('(?:als|as a|as an|as)(?= (?:long|short)(?: |$))', '');
rule('(?:auf einmal|auf einen schlag|in einem rutsch|in one go|all at once|at once|auf einen streich)(?= (?:[,.]|$))', '');
// "One ounce of gold", "a barrel of oil".
rule(
  '(?:one|an?|eine?n?|eins|ne|nen) (?:ounces?|unzen?|coins?|shares?|stueck|aktien?|barrels?|fass|tokens?)(?= (?:of |von )?(?:the )?M\\d)',
  (hit, b, before) =>
    / (?:when|wenn|if|falls|once|sobald|that|dass|of|preis|price|per|pro|until|bis)$/.test(before)
      ? null
      : `N${made(b, 'N', UNIT)} ${hit.split(' ')[1]}`,
);
// "Same amount", where only the side was put right.
rule(
  '(?:the )?same (?:amount|size|money|dollars|sum)(?= (?:stop|target|with|[,.]|$)(?: |$))|(?:gleiche[rsn]?|selbe[rsn]?) (?:summe|menge|betrag|groesse)(?= (?:stop|ziel|mit|[,.]|$)(?: |$))',
  (_h, _b, before) =>
    / (?:sorry|no|nee|nein|quatsch|mean|meine|meinte|actually) (?:[a-z]+ ){0,3}(?:long|short)$/.test(before) ? { k: 'skip' } : null,
);
// "300 dollars size".
rule('(?<= D\\d+) (?:in )?(?:size|groesse|positionsgroesse|position size|volumen|volume)(?= |$)', '');
// "I only want to keep half of each": the other half goes.
rule(
  '(?:(?:i|ich) )?(?:(?:only|just|nur|will|moechte|wanna|want to|want|would like to|to) )+(?:keep|hold|behalt\\w*) (?=S\\d+ (?:of|von|vom) )',
  (_h, b, _before, after) => (b.taken.figures[Number(/^ ?S(\d+)/.exec(after)?.[1])]?.v === UNIT / 2n ? 'close' : null),
);
// "Had enough of the sol short, close it", in German without a pause.
rule(
  '(?:ich )?(?:hab|habe) (?:keine?n?) (?:lust|bock|nerven|geduld|nerv)(?: mehr)? (?:auf|mit) (?:den |die |das |dem |mein\\w* )?(M\\d+)(?: (?:long|short|trade|position))?(?: mehr)?(?: ,)?(?= (?:mach|schliess|verkauf|hau|nimm|schmeiss|weg|raus|zu)(?:\\w*)(?: |$))',
  (hit) => `${/M\d+/.exec(hit)![0]} ,`,
);
// "Aus eth long mach short", "aus meinem short auf sol einen long".
rule(
  'aus (?:dem |meinem |den |mein\\w* )?(?:(M\\d+) )?(long|short)(?: (?:auf|bei|in|beim) (?:dem |den )?(M\\d+))?(?: (?:bitte|mal|jetzt))*(?: (?:mach|mache|machen|wird|werde))?(?: (?:bitte|mal|jetzt))*(?: (?:ein|einen|nen|n))? (long|short)(?: (?:machen|mach|draus|daraus))?(?= |$)',
  (hit) => (/M\d+/.test(hit) && / long(?= |$)/.test(hit) && / short(?= |$)/.test(hit) ? `flip ${/M\d+/.exec(hit)![0]}` : null),
);
// "Gegen den nasdaq wetten."
rule(
  '(?:ich )?(?:(?:will|moechte|wuerde|wuerd|mag|mal|gern|gerne|jetzt) )*(?:gegen) (?:den |die |das |der )?(M\\d+) (?:wetten|setzen|tippen|zocken|spekulieren)',
  (hit) => `short ${/M\d+/.exec(hit)![0]}`,
);
// "Make my sol short a long instead."
rule(
  '(?:make|turn|switch|change|convert|mach|mache|dreh|drehe|wandel) (?:my |mein\\w* |the |den |aus (?:dem|meinem) )?(M\\d+)(?: (?:position|trade))? (?:(short) (?:(?:into|to|in|zu|auf) )?(?:(?:a|an|nen|n|einen|ne) )?long|(long) (?:(?:into|to|in|zu|auf) )?(?:(?:a|an|nen|n|einen|ne) )?short)(?: (?:instead|position|stattdessen|um|trade|please|bitte|now|jetzt))*',
  (hit) => `flip ${/M\d+/.exec(hit)![0]}`,
);
// "No more shorts for me, close them all."
rule(
  '(?:no more|keine|enough of the|done with the|genug von den) (longs|shorts)(?: (?:for me|mehr|anymore|fuer mich))*(?: ,)?(?: (?:so|also|just|bitte|please|now|jetzt))* (?:(?:close|kill|end|exit|dump|cover) (?:them|em)(?: all)?|(?:mach|schliess|hau|verkauf|nimm)\\w* (?:sie |die |mal )?(?:alle )?(?:zu|raus|weg)?)(?= |$)',
  (hit) => `close all ${/longs|shorts/.exec(hit)![0]}`,
);
// "Until I made 50": what they want to have earned.
rule(
  `(?:until|till|til|bis|when|once|wenn|sobald|as soon as) (?:i|ich|we|wir|ive)(?: (?:have|has|hab|habe|like|about|around|at least|mindestens|so|roughly|etwa|ca|another|noch))* (?:made?|makes?|earned|earn|won|win|gained|gain) (?:(?:like|about|around|another|at least|a|so) )*([DN]\\d+)(?: (?:profit|gewinn|on it|on this|on that|with it|damit|off it))*|(?:bis|wenn|sobald) (?:ich|wir)(?: (?:damit|mit dem|so|etwa|ca|mindestens|noch|weitere))* ([DN]\\d+)(?: (?:gewinn|profit|plus))? (?:gemacht|verdient|gewonnen|verdien\\w*|mach\\w*|gewinn\\w*)(?: (?:hab|habe|haben))?`,
  (hit, b) => ({
    k: /^(?:until|till|til|bis) /.test(hit) && !b.marks.some((m) => m.k === 'tell') ? 'exit' : 'when',
    when: { coin: null, fig: asMoney(b, figIn(hit)!), way: null, by: true, made: 'won', purse: true },
  }),
);
rule(
  `(?:(?:im|i am|ill|i will|ich|i|we|gonna|going to|will|shes|hes|she|he|they|er|sie) )*(?:buy|buying|buys|get|getting|kauf|kaufe|kaufen|kauft|hol|hole|holen|gekauft|bought|order|ordering|bestell\\w*)(?: (?:me|myself|mir|uns|us|ich|mal|then|dann|endlich|finally|sich|him|her|them|the kids|den kindern|my (?:wife|husband|mum|dad|son|daughter)))*(?: (?:a|an|another|new|the|my|nen|einen|ein|eine|some|neue\\w*|big|red|fat|dicke\\w*|schicke\\w*|nice|second hand|used|gebrauchte\\w*|kleine\\w*|little|proper|decent))+ ${THINGS}(?: (?:for (?:me|my \\w+|her|him)|maybe|vielleicht|too|auch|instead))*`,
  { k: 'idle', over: 'clause' },
);
rule(
  '(?:buy|buying|get|getting|kauf\\w*|hol\\w*)(?: (?:ich|mal))* (?:me|myself|mir|uns|ourselves|us|her|him|my \\w+)(?: (?:endlich|finally|dann|then))* (?:a|an|einen|nen|ein)(?: (?:new|neuen|red|roten|used|gebrauchten))* M\\d+',
  (hit, b, _before, after) =>
    /^(?:TSLA|F|GM|RIVN|AAPL)$/.test(b.taken.coins[Number(/M(\d+)/.exec(hit)![1])]!.ms[0]?.base ?? '') &&
    !/ [ND]\d/.test(after) &&
    !/(?:share|aktie|stock)/.test(after)
      ? { k: 'idle', over: 'clause' }
      : null,
);
rule('lmk', 'let me know');
rule('(?:auf|in) (?:jeden|jedem|alle|allen) (?:fall|faelle|faellen)|in any case|by all means|either way|so oder so', '');
rule(
  '(?:i|ich|we) (?:dont|do not)(?: really| even| actually)? know what to do(?: with (?:it|them|that|this|these))?|(?:ich )?weiss (?:ich )?(?:ja |auch |echt |gar )*nicht was ich (?:damit |mit \\w+ )?(?:machen|anfangen|tun) soll',
  '',
);
rule(
  '(?:ive|i have|ich hab|ich habe|hab|habs)(?: (?:es|mir|das|just))* (?:thought better of (?:it|that)|(?:had )?second thoughts|(?:noch ?mal )?anders ueberlegt|changed my mind)',
  (_h, _b, before) =>
    /(?:^| )(?:loesch\w*|cancel\w*|storn\w*|streich\w*|scrap|bin|kill|pull|remove|delete|weg|raus)(?: |$)/.test(before)
      ? { k: 'skip' }
      : null,
);
rule('changed my mind|hab(?:e)? es mir anders ueberlegt', (_h, _b, before) =>
  /(?:^| )(?:loesch\w*|cancel\w*|storn\w*|streich\w*|scrap|bin|kill|pull|remove|delete)(?: |$)/.test(before) ? { k: 'skip' } : null,
);
// "All in on hype, nee Spaß."
rule(
  '(?:(?:nee|nein|no|na|ne|haha|hahaha|lol|just|only|war nur|nur|war|im|i am|kleiner|,) )*(?:spass|witz|scherz|spaessle|gag|kidding|joking|messing|having a laugh)(?: (?:beiseite|haha|hahaha|lol|mate|leute|gemacht|natuerlich|of course|obviously|with you|digga|bro|around))*(?=(?: [.!])* *$)',
  (hit, _b, before) =>
    /(?:^| )(?:zum|aus|for|macht|viel|mehr|kein|den|das|der|a|the|not|nicht|kein\w*|ist|is|eh|its|just for|bisschen|sowieso) $/.test(
      `${before} `,
    ) ||
    !/[MZNDCS]\d/.test(before) ||
    /(?:no|kein) (?:kidding|joking|witz|scherz|spass)/.test(hit)
      ? null
      : { k: 'gone' },
);
// "Durch die Decke", "through the roof": it rises.
rule(
  '(M\\d+) (?:is |ist |s )?(?:geht|goes|going|laeuft|gonna|will|wird|is gonna)(?: (?:gerade|grad|echt|voll|jetzt|absolutely|right now|ja|total|komplett|keep|just|be|wohl|bestimmt|sicher|weiter|noch|probably|bald|surely))* (durch die decke|through the roof|steil|parabolic|to the moon|vertical|nuts|crazy|climbing|rising|pumping|up|higher|falling|dropping|sinking|crashing|down|lower|den bach runter|down the drain|baden|abstuerzen|steigen|fallen|hoch|rauf|runter)(?: (?:gehen|going|soon|bald))*(?= (?:,|so|also|and|und|[.]|then|dann|i |ich ))',
  (hit, _b, before) => {
    const way = /decke|roof|steil|parabolic|moon|vertical|nuts|crazy/.test(hit)
      ? 'up'
      : /bach|drain|baden|abstuerz/.test(hit)
        ? 'down'
        : wayOf(hit.replace(/^\S+/, ''));
    return !way || /(?:^| )(?:if|when|once|wenn|falls|sobald|on|auf|until|bis|bet|wette)(?: (?:the|der|die|das|den))* $/.test(`${before} `)
      ? null
      : { k: 'talk', coin: coinIn(hit), way };
  },
);
rule(
  '(?:geht|goes|going|gehts|is going|laeuft|geht ja)(?: (?:gerade|grad|echt|voll|jetzt|absolutely|right|ja|total|komplett))* (?:durch die decke|through the roof|steil|parabolic|to the moon|vertical|nuts|crazy)',
  'steigt',
);
rule(
  '(?:geht|goes|going|gehts|is going)(?: (?:gerade|grad|echt|voll|jetzt|absolutely|right|ja|total|komplett))* (?:den bach runter|down the drain|down the toilet|vor die hunde|baden|in den keller)',
  'faellt',
);
rule(
  '(?:the |der |die |das )?(M\\d+) (?:(?:ist|is|s|looks|sieht|wirkt|seems|has|hat)(?: (?!(?:if|wenn|und|and|so)(?: |$))[a-z]+){0,4} (?:teuer|expensive|ueberbewertet|overvalued|overpriced|overbought|overcooked|cheap|billig|guenstig|undervalued|unterbewertet|ausgelutscht|its run|had it|done)|had its (?:run|day|time))(?: (?:aus|out|if you ask me|finde ich|imo|now|right now|jetzt|gerade|to me|for me|fuer mich))*(?= (?:,|so|also|and|und|da|then|dann|buy|kauf|lets|ich|i)(?: |$))',
  (hit, _b, before) =>
    startsClause(before) || /(?:that|dass|think|glaub|reckon|find|finde|thinking|because|weil|denk|denke)$/.test(before)
      ? { k: 'talk', coin: coinIn(hit) }
      : null,
);
rule(
  '(?:dass|weil|that|because|cause|cuz|since|da|denn)(?: (?:the|der|die|das|den|my|mein|der ganze))* M\\d+(?: (?:long|short|position|trade))?(?: (?!(?:also|so (?:also|i|ich|buy|sell|close|put|get|kauf\\w*|verkauf\\w*|mach|lets)|und|and|then|dann|but|aber|buy|sell|close|put|get|kauf\\w*|verkauf\\w*|schliess\\w*|mach\\w*|stop|ziel|if|wenn|when|unter|ueber|below|above|to|auf)(?: |$))[a-z]+){1,6} (?:ist|is|sind|war|hat|geht|gegangen|down|up|runter|hoch|gefallen|gestiegen|falling|rising|crashing|pumping|laeuft|lately|today|heute|low|high|cheap|billig|tief|weiter|again|wieder)(?= (?:also|so|und|and|then|dann|but|aber|bitte|please|[,.]|$))',
  (hit) => {
    const way = wayOf(hit.replace(/^\S+/, ''));
    return { k: 'talk', coin: coinIn(hit), ...(way ? { way } : {}) };
  },
);
// "It's in the red now": how the trade stands.
rule(
  '(?:(?:es|er|sie|it|das ding|the thing|der trade|the trade) )?(?:ist|steht|liegt|is|its|it is|sits|been|war|bin|bin ich|im|i am)(?: (?:es|er|sie|das|it|ich|now|jetzt|gerade|grad|already|schon|halt|ja|eh|a|bit|bisschen|ein|leider|sadly|nur|only|noch|still|deep|tief|fett|way|zwar|damit|well))* (?:im|in the|in|ins|in den|deep in the) (?:minus|plus|verlust|gewinn|red|green|roten|gruenen|miesen|loss|profit)(?! (?:ist|sind|is|are|steht|stehen))',
  (_h, _b, before) =>
    /(?:^| )(?:was|that|which|die|der|das|whatever|everything|anything|alles|if|when|wenn|sobald|falls|once|one|ones|everythings|whats|alle|those|trade|position|positionen|positions|trades|kram|stuff|zeug|ding|thing) $/.test(
      `${before} `,
    )
      ? null
      : { k: 'skip' },
);
rule(
  '(?:dann|then|and|und)? ?(?:ist|is|its|thats|it is|ists) (?:dann |fuer mich |bei mir |auch |gleich )*(?:schluss|ende|feierabend|finito|sense|over|game over|curtains|vorbei|ende gelaende)(?: (?:fuer mich|for me|damit))*(?= (?:[,.]|$))',
  (_h, _b, before) => (/ (?:Z|[NDC])\d+| (?:wenn|if|bei|at) /.test(before) ? 'raus' : null),
);
rule(
  '(?:bin|waer|waere|will|moechte|muss|geh|gehe|steig|steige|spring|springe) ich (?:(?:dann|sofort|auch|wieder|da|gleich|direkt|lieber|bitte|gerne?|schon|definitiv) )*(?:raus|draussen|weg|aus|rausgehen|aussteigen)(?= (?:[,.]|$|und|and|aus|bei))',
  (_h, _b, before) => (/ (?:wenn|falls|sobald|bei|if|when|once|unter|ueber|M\d+|[NDC]\d+) /.test(`${before} `) ? 'raus' : null),
);
rule(
  '(?:hol|nimm|bring|zieh|get|take|pull|schmeiss|kick)(?: (?:me|mich|us|uns|mir|bitte|please))+ (?:(?:da|dann|then) )?(at|bei|um|zu|ab) ([NDC]\\d+) (?:raus|out|wieder raus)',
  (hit) => `get me out ${/(?:at|bei|um|zu|ab) [NDC]\d+/.exec(hit)![0]}`,
);
rule(
  '(?:ich hab|ich habe|i have|ive got|i got|hab)(?: (?:noch|still|a|ein|some|bissl|bisschen|etwas|little|bit|of|spare|extra|ja|da|grad|gerade|eh))+ (?:geld|cash|money|kohle|knete|change)(?: (?:frei|uebrig|left|over|free|spare|rumliegen|lying around|to spare|to spend|rum|on the side))*',
  { k: 'skip' },
);
// "The one I'm short on", "der Trade wo ich short bin".
rule(
  '(?:the|that|my|der|den|die|dem) (?:one|trade|position|thing|coin|ding)(?: ?,)? (?:(?:that|where|wo|in dem|bei dem|auf dem|which) )?(?:i am|im|ive gone|i went|i have|ich) (long|short)(?: (?:on|in|with|bin|gegangen bin|drin bin))?',
  (hit) => `my ${/long|short/.exec(hit)![0]} trade`,
);
// "All the junk that's in the red."
rule(
  '(?:(?:dem|den|das|the|all|that|ganzen|ganze|alles|this|aus|whole) )+(?:kram|zeug|stuff|crap|mist|junk|schrott|muell|rubbish|shit|lot)(?: ?,)? (?:der|das|that|which|die|was|thats)(?= )',
  (hit) => `alles was${hit.endsWith('thats') ? ' is' : ''}`,
);
// ---- the stop and the target, with small words in between
rule(
  `(${STOP}|${TARGET})(?: (?:too|also|as well|auch|noch|bitte|please|for (?:it|that|this)|dafuer|rein|dazu|in|this time|diesmal|dran|drauf|on (?:it|that|there)|there|of course|obviously|while youre at it))+(?: ,)?(?= (?:(?:at|bei|auf|etwa|about|say|sagen wir|maybe|vielleicht|so|around|like|to) )*[NDC]\\d)`,
  (hit) => new RegExp(`^(?:${STOP}|${TARGET})`).exec(hit)![0],
);
rule(
  `(${STOP}) (?:drunter|darunter|below|under|underneath|beneath|unterhalb|unten)(?: ,)?(?= (?:at|bei|auf|um|around|zu) [ND]\\d)`,
  (hit) => hit.replace(/ (?:drunter|darunter|below|under|underneath|beneath|unterhalb|unten)(?: ,)?$/, ''),
);
rule(`(${TARGET}) (?:drueber|darueber|above|over|oben|oberhalb|up)(?: ,)?(?= (?:at|bei|auf|um|around|zu) [ND]\\d)`, (hit) =>
  hit.replace(/ (?:drueber|darueber|above|over|oben|oberhalb|up)(?: ,)?$/, ''),
);
rule(
  `(?:(?:my|the|mein\\w*|den|der|das) )?(M\\d+)(?: (?:long|short|trade))? (${STOP}|${TARGET}) (?:put|set|move|make|bring|raise|lower|change|setz\\w*|mach\\w*|zieh\\w*|leg\\w*|stell\\w*|schieb\\w*)(?: (?:it|ihn|mal|bitte|mir|please|up|down|hoch|runter|rauf))*(?= (?:to|at|on|auf|nach|bei|zu) [NDC]\\d)`,
  (hit) =>
    `set ${new RegExp(`(?:${STOP}|${TARGET})(?= (?:put|set|move|make|bring|raise|lower|change|setz|mach|zieh|leg|stell|schieb))`).exec(hit)![0]} of ${/M\d+/.exec(hit)![0]}`,
);
rule(
  `(?:a |an |nen |einen |my |the |den )?(?:breakeven|entry|einstand|einstieg|be) (${STOP})(?: (?:on|for|beim|bei|fuer|auf|of|in) (?:(?:the|den|dem|my|mein\\w*) )*(M\\d+))?`,
  (hit) => `stop${/M\d+/.test(hit) ? ` of ${/M\d+/.exec(hit)![0]}` : ''} to breakeven`,
);
rule(
  `(${STOP}) (?:for|on|fuer|bei|auf|of)(?: (?:the|den|die|das))? (?:whats left|what is left|whatever is left|whatevers left|was uebrig bleibt|was uebrig ist|was bleibt|was noch da ist|what remains|others?)`,
  'stop',
);
rule(
  '(?:(?:etwas|ein|bisschen|a|bit|little|some|noch|mehr|more|of) )+(?:luft|platz|spielraum|room|space|breathing room|wiggle room|leine|slack)(?: (?:geben|lassen|to breathe|zum atmen))?(?: ,)?(?: (?:so|say|like|maybe|etwa|also))*(?= (?:auf|to|at|bei|down to) [NDC]\\d)',
  (_h, _b, before) => (new RegExp(` (?:${STOP})(?: |$)`).test(before) ? '' : null),
);
rule(
  `(?:has|hat|have|got|is missing|there is|theres|hab ich)(?: (?:still|noch|ja|immer|gar))* (?:no|kein\\w*|nen|a|missing) (${STOP}|${TARGET})(?: (?:yet|does it|has it|on it|noch|drin|set|though|at all|right))*(?: ,)?(?: (?:so|also|and|und|dann|then|can you|please|bitte))* (?:put|set|add|stick|setz\\w*|mach\\w*|leg\\w*|gib|make|place)(?: (?:me|mir|mal|bitte|it|ihm|in|da|there|doch|one|einen|eins|nen))+(?= (?:at|bei|auf|to|around) [NDC]\\d)`,
  (hit) => `needs ${new RegExp(` (${STOP}|${TARGET})(?= )`).exec(hit)![1]}`,
);
rule(
  '(risiko|risk)(?: (?:ein|eine|einen|von|of|is|ist|a|an|about|etwa|maximal|max|just|nur|only))+(?= [NDC]\\d)',
  (hit) => /^\S+/.exec(hit)![0],
);
// "At minus 5 out, at plus 10 too."
rule(
  '(?:bei|at|ab) (?:minus|verlust|loss) C\\d+ (?:raus|out|weg|aussteigen|verkaufen|zu)(?: (?:and|und|,))* (?:bei|at|ab) (?:plus|gewinn|profit) [CN]\\d+(?: (?:auch|too|also|as well|raus|out|ebenfalls|genauso))*',
  (hit, b) => {
    const [x, y] = [...hit.matchAll(/([CN])(\d+)/g)].map((m) =>
      m[1] === 'C' ? `C${m[2]}` : `C${made(b, 'C', b.taken.figures[Number(m[2])]!.v)}`,
    );
    return `stop bei ${x} , ziel bei ${y}`;
  },
);
rule('(?:bei|at|with|on|ab) (minus|plus|verlust|gewinn|loss|profit) ([NDC]\\d+)', (hit, b, before) => {
  if (new RegExp(`(?:^| )(?:${STOP}|${TARGET})(?: (?!(?:and|und|,|raus|out) )[^ ]+){0,3} $`).test(`${before} `))
    return `bei ${/[NDC]\d+$/.exec(hit)![0]}`;
  const m = /(minus|plus|verlust|gewinn|loss|profit) ([NDC])(\d+)$/.exec(hit)!,
    fig = m[2] === 'N' && / C\d/.test(before) ? `C${made(b, 'C', b.taken.figures[Number(m[3])]!.v)}` : `${m[2]}${m[3]}`;
  return `bei ${fig} ${/minus|verlust|loss/.test(m[1]!) ? 'verlust' : 'gewinn'}`;
});
// ---- how much, and at which price
rule(
  '(?:einen|one|a|eine) (?:ganzen|whole one|full one|whole|full|ganze|ganzes)(?= (?:[,.]|$))',
  (_h, b) => `N${made(b, 'N', 10n ** 18n)} stueck`,
);
rule('(?:ein|einen|eine|one)(?= M\\d+ (?:bitte|please|kaufen|holen|her)(?: |$))', (_h, b, before) =>
  startsClause(before) ? `buy N${made(b, 'N', 10n ** 18n)}` : null,
);
rule('(?<=[NDCS]\\d+ )welche(?= (?:[,.]|$))', '');
rule('(?<=[NDCS]\\d+ )was(?= (?:von|vom|aus)(?: |$))', '');
rule(
  '(?:ein |a )?(?:bisschen|bissl|bisserl|little|bit)(?: (?:was|of|something|geld|cash|money|kohle|in))*(?= .* D\\d)',
  (_h, _b, before, after) =>
    /(?:^| )(?:kauf\w*|buy|steck\w*|put|taet|wuerd\w*|will|moecht\w*|gern\w*|invest\w*) /.test(`${before} `) &&
    !/ (?:stop|sl|ziel|target|margin|and|und) /.test(after)
      ? ''
      : null,
);
rule('(?:zu|for|fuer|at|a|bei) (?:je|jeweils|each)(?= [ND]\\d)', (_h, _b, before) =>
  / N\d+(?: (?:stueck|coins?|shares?|aktien|of|von|M\d+))* $/.test(`${before} `) ? 'bei' : null,
);
rule(
  '(?:for|fuer|at|zu) (D\\d+) (?:each|apiece|a piece|per coin|a coin|per share|a share|das stueck|pro stueck|je stueck)',
  (hit, _b, before) =>
    / N\d+(?: (?:stueck|coins?|shares?|aktien|of|von|M\d+))* $/.test(`${before} `) ? `bei ${/D\d+/.exec(hit)![0]}` : null,
);
rule(
  '(?:if|when|once|wenn|falls|sobald) (?:i|ich|we|someone|somebody|they|man|jemand)(?: (?:can|could|kann|will|would|mir|me))* (?:get|gets|krieg\\w*|bekomm\\w*|pay|pays|zahlt|offers)(?: (?:me|dafuer|mir|at least|mindestens))* [ND]\\d+(?: (?:for|fuer|a|per|each|das|pro|dafuer|it|them|one|jeden|stueck|coin|share|piece|every|bekommen|kriegen|kriege|kann))*',
  (hit) => `at ${/[ND]\d+/.exec(hit)![0]}`,
);
rule(
  '(?:aber |but |and |und |, )*(?:nicht|not|no|never|dont pay)(?: (?:for|zu|fuer|at))? (?:teurer|higher|hoeher|ueber|above|over|more|mehr)(?: (?:als|than))? [ND]\\d+(?: (?:each|a coin|das stueck|zahlen))?',
  (hit, _b, before) =>
    / (?:M\d+)(?: |$)/.test(before) && / (?:D\d+|for [ND]\d+|fuer [ND]\d+)(?: |$)/.test(before)
      ? `limit bei ${/[ND]\d+/.exec(hit)![0]}`
      : null,
);
rule(
  '(?:von|from|out of|aus)(?: (?:den|dem|the|my|meinen|this|diesen|those))* D\\d+(?= (?:kauf\\w*|buy|put|steck\\w*|pack\\w*|get|hol|nimm|go|geh|invest\\w*))',
  (_h, _b, before) => (startsClause(before) ? { k: 'have' } : null),
);
// "A thousand of btc, half now and half at 46": two orders.
rule(
  '[ND]\\d+(?: (?!(?:stop|and|und)(?: |$))(?:[a-z]+|M\\d+)){0,4}(?: ,)? (?:the |die )?S\\d+ (?:of it |davon )?(?:now|jetzt|sofort|gleich|right away|at market|direkt|market)(?: (?:and|und|,|the|other|die|andere|then|dann|rest))+(?: S\\d+)?(?: (?:of it|davon))?(?: (?:at|bei|if|when|wenn|once|it|er|es|hits|drops|to|auf|falls|down|faellt|a|dip|runter|reaches|gets|the|rest)){1,6} [ND]\\d+',
  (hit, b, before) => {
    const [size, ...rest] = [...hit.matchAll(/([NDS])(\d+)/g)].map((m) => ({ is: m[1]!, n: Number(m[2]) })),
      price = rest.at(-1)!,
      s0 = rest.find((x) => x.is === 'S'),
      coin = /M\d+/.exec(hit)?.[0] ?? lastCoin(before),
      verb = /(?:^| )(buy|kauf\w*|long|short|put|get|invest|steck|pack)(?= )/.exec(`${before} `)?.[1];
    if (!s0 || !coin || !verb || !price || price.is === 'S' || size!.is === 'S') return null;
    const [all0, part] = [b.taken.figures[size!.n]!.v, b.taken.figures[s0.n]!.v],
      one = (all0 * part) / 10n ** 18n,
      side = /^(?:long|short)$/.test(verb) ? verb : 'buy';
    if (one <= 0n || one >= all0) return null;
    const head = hit.slice(0, hit.search(/(?: ,)? (?:the |die )?S\d/)).replace(/[ND]\d+/, `D${made(b, 'D', one)}`);
    return `${head} , ${side} D${made(b, 'D', all0 - one)} ${coin} at ${price.is}${price.n}`;
  },
);
rule(
  '(?:je|jeweils|each) [NDS]\\d+(?: (?:of|von|worth of|in))? M\\d+ (?:zu|bei|at|for|um) [ND]\\d+ (?:und|and|,)(?: (?:zu|bei|at|for|um))? [ND]\\d+(?: (?:kaufen|buy|verkaufen|sell))?',
  (hit) => {
    const figs = [...hit.matchAll(/[NDS]\d+/g)].map((m) => m[0]),
      coin = /M\d+/.exec(hit)![0],
      verb = / (?:verkaufen|sell)$/.test(hit) ? 'sell' : 'buy';
    return figs.length === 3 ? `${verb} ${figs[0]} ${coin} at ${figs[1]} , ${verb} ${figs[0]} ${coin} at ${figs[2]}` : null;
  },
);
// "… , ach komm, mach fünfzig": instead of what stood there.
rule(
  ', (?:(?:ach|na|oder|nee|komm|ok|lieber|doch|schon|oh|go on|or|well|actually|hm|egal|weisste was|ah|come on|,) )*(?:mach|machs|make it|make that|machen wir|mach mal|lieber)(?: (?:mal|doch|lieber|ruhig|gleich|halt|draus))*(?= [NDCS]\\d+(?: (?:dollars?|draus|bitte|please))?(?: (?:[,.]|$)|$))',
  (_h, _b, before) => (/ [NDCS]\d/.test(before) ? ', nein' : null),
);
rule(
  '(?:ach |och )?(?:schmarrn|schmarn|kaese|unsinn|quark|bullshit|rubbish|nonsense|oh wait|hoppla)(?= (?:, )?[NDCS]\\d)',
  (_h, _b, before) => (/ [NDCS]\d/.test(before) ? ', nein' : null),
);
rule(
  ', (?:the )?(?:same|gleiche\\w*|selbe\\w*) (?:amount|size|betrag|summe|menge|stop|everything|rest|thing|money)(?: (?:again|as before|wie vorher))?(?= (?:[,.]|$))',
  (_h, _b, before) => (/(?:make (?:that|it)|actually|instead|doch|lieber|rather|nein|no|sorry|mach) /.test(before) ? '' : null),
);
// "Half my hype, half my eth, gone."
rule(
  'S\\d+ (?:(?:of|von) )?(?:my|mein\\w*|the|den|vom) M\\d+(?:(?: ,| and| und)+ S\\d+ (?:(?:of|von) )?(?:my|mein\\w*|the|den|vom) M\\d+)*(?: ,)? (?:gone|weg|raus|out|zu|sold|verkauft|dicht)(?= (?:[,.]|$))',
  (hit, _b, before) =>
    startsClause(before)
      ? [...hit.matchAll(/S\d+ (?:(?:of|von) )?(?:my|mein\w*|the|den|vom) M\d+/g)].map((m) => `close ${m[0]}`).join(' , ')
      : null,
);
// ---- who stays
rule(
  '(?:, |and |und |but |aber )*(?:nur|only|just|aber|but|bloss|allerdings)(?: (?:die|den|das|the|my|mein\\w*|bei|mit))* (M\\d+)(?: (?:long|short|trade|position))? (?:nicht|not|net)(?= (?:[,.]|$))',
  (hit, _b, before) =>
    /(?:^| )(?:alles|everything|all|alle|longs|shorts|positionen|positions) /.test(`${before} `) ? `ausser ${/M\d+/.exec(hit)![0]}` : null,
);
rule(
  '(?:(?:,|and|und|but|aber) )+(?:(?:die|the|my|meine|all) )*(longs|shorts|winners|losers|gewinner|verlierer)(?: (?:behalten|behalt|behalte|halten|bleiben|laufen|lassen|stay|keep|offen|open|nicht|not|ich|can|koennen|lass|on|running))+(?= (?:[,.]|$))',
  (hit, _b, before) => {
    const g = /longs|shorts|winners|losers|gewinner|verlierer/.exec(hit)![0];
    return /(?:^| )(?:longs|shorts|winners|losers|gewinner|verlierer) /.test(`${before} `)
      ? { k: 'skip' }
      : /(?:^| )(?:alles|everything|all|alle) /.test(`${before} `)
        ? `ausser ${g}`
        : null;
  },
);
rule(
  '(?:(?:,|and|und) )+(?:den|die|das|it|that one|ihn|sie) (?:lass|lasse|leave|let|behalt|behalte|keep)(?: (?:ich|it|mal|einfach|erstmal|weiter|aber|noch|i))* (?:laufen|running|run|offen|open|on|stehen|drin)(?= (?:[,.]|$))',
  (_h, _b, before) =>
    /(?:^| )(?:zu|close|schliess\w*|raus|sell|verkauf\w*|dicht) /.test(`${before} `) || /M\d+ $/.test(`${before} `) ? null : { k: 'skip' },
);
rule(
  '(?:weil |because |denn |, )?(?:ich|i|we|wir)(?: (?:will|moechte|mag|want|dont want|do not want|wont|wollen))(?: [a-z]+){0,4} (?:keine?|any|no|nichts|nothing|anything)(?: [a-z]+){0,3} (?:offen|open|laufen|running|drin)(?: (?:haben|lassen|overnight|have|ueber nacht|mehr))*',
  (hit, _b, before) =>
    /(?:^| )(?:schliess\w*|close|zu|raus|sell|verkauf\w*|flat|dicht) /.test(`${before} `) ||
    (hit.startsWith(', ') && / (?:close|schliess\w*|zu) /.test(before))
      ? { k: 'skip' }
      : null,
);
// ---- what is there already, turned or lifted
rule(
  '(M\\d+)(?: (?:long|short|position|trade))?(?: (?:komplett|einmal|bitte|mal|ganz|jetzt|einfach|please|rum))* (?:drehen|umdrehen|wenden|flippen|umkehren|geflippt|gedreht)(?= (?:[,.]|$|und|and|bitte|please))',
  (hit) => `flip ${/M\d+/.exec(hit)![0]}`,
);
rule(
  '(M\\d+)(?: (?:trade|position|long|short))? (?:von|from) (long|short) (?:auf|to|zu|in|nach) (long|short)(?: (?:wechseln|drehen|switchen|flippen|umstellen|please|bitte|machen|aendern|umdrehen|switch|flip))*',
  (hit) => {
    const m = /(M\d+).* (long|short) (?:auf|to|zu|in|nach) (long|short)/.exec(hit)!;
    return m[2] === m[3] ? null : `flip ${m[1]} to ${m[3]}`;
  },
);
rule(
  '(M\\d+) (long|short|trade|position) (?:needs|braucht|could use|needs to get|gehoert|requires)(?= .*(?:margin|sicherheit|collateral|stop|ziel|target))',
  (hit) => `my ${hit.replace(/ \S+(?: (?:use|to get))?$/, '').replace(/ (?:could|needs)$/, '')}`,
);
rule('(?:stock|stocke|stockt|bau|baue)(?= (?:[^ ,.]+ ){1,8}(?:auf|aus)(?: |$))', 'add');
rule(
  '(?:nimm|nehm\\w*|take|book|bank)(?: (?:me|mir|mal|bitte|please))* (?:bei|auf|von|vom|aus|beim|on|in|from) (?:(?:the|my|den|dem|mein\\w*) )*(M\\d+)(?: (?:ein|die|eine|mal|bitte|a|the|some))* ([SC]\\d+) (?:gewinn|gewinne|profit|profits|gains)(?: (?:mit|raus|off|out))?',
  (hit) => `close ${/[SC]\d+/.exec(hit)![0]} ${/M\d+/.exec(hit)![0]}`,
);
// "Half my link and all my hype."
rule(
  '(?:all|the whole|my whole|whole|the entire|my entire|entire|mein\\w* ganze\\w*|die ganze\\w*|das ganze|den ganzen|ganze\\w*|the full|my full|saemtliche\\w*)(?: of)?(?: (?:the|my|mein\\w*|die|den|das|that|this))*(?= M\\d+(?! (?:trades|longs|shorts|positions|positionen|orders|stops|and|und|&|,)))',
  (hit, _b, before, after) =>
    /(?:^| )(?:sell|close|dump|ditch|exit|offload|unload|cash|get rid|get out|verkauf\w*|schliess\w*|raus|weg|zu|los)(?= |$)/.test(
      `${before}${after}`,
    )
      ? { k: 'part', fig: 'all' }
      : / (?:my|mein\w*)$/.test(hit)
        ? 'my'
        : null,
);
rule('alles davon|all of (?:it|that|them)|the whole of it|das ganze(?= (?:verkauf|schliess|zu))', (hit, _b, before) =>
  / M\d+ /.test(before) && !/(?:close|sell|verkauf\w*|schliess\w*|get out of|out of|dump) $/.test(`${before} `) && hit.startsWith('alles')
    ? 'ganz'
    : null,
);
// ---- orders that wait, said around
rule(
  '(order|orders|kaufauftrag|auftrag|bid|buy|kauf|kauforder) (?:mit|with)(?: (?:dem|the|a|einem))? (?:limit|preis|price)(?: (?:von|bei|at|of))?(?= [ND]\\d)',
  (hit) => `${/^\S+/.exec(hit)![0]} bei`,
);
rule(
  '(orders?|auftraege|kaufauftraege|kauforders|auftrag|kauforder|bids?|limits?)(?: weg)?(?: ?,)? (?:die|der|that|which|thats)(?: (?:da|noch|immer|still|is|sind|are|there|gerade|hier|nicht|not|have|havent|been|yet))* (?:offen|open|wartet|warten|waiting|pending|durch|filled|unfilled|ausgefuehrt|executed|liegt|liegen|steht|stehen|haengt|haengen|rumliegt|rumliegen|sitting)(?: (?:ist|sind|is|are|there|around|wurden|worden|yet))*',
  (hit) => `${/^\S+/.exec(hit)![0]}${/ weg/.test(hit) ? ' weg' : ''}`,
);
rule(
  '(orders?|auftrag|kauforder|bid|buy)(?: (?:that|which|die|den))? (?:i|ich)(?: (?:have|had|still|noch|da|just|mal))* (?:left|put|placed|made|set|entered|reingestellt|gesetzt|aufgegeben|gemacht|eingestellt)(?: (?:in|there|up|open|earlier|hab|habe|hatte|on))*',
  (hit) => /^\S+/.exec(hit)![0],
);
rule(
  '(?:streich\\w*|cancel\\w*|loesch\\w*|storniere?|kill|pull|scrap|remove|drop|delete|bin)(?: (?:the|das|den|die|my|mein\\w*|mal|bitte|that))* (M\\d+) (?:limit|buy|kauf|kauflimit|bid)(?= (?:[,.]|$|und|and|raus|weg|please|bitte|now|jetzt|then|dann))',
  (hit) => `cancel my ${/M\d+/.exec(hit)![0]} order`,
);
rule('raeum(?:e|t)?(?= .*(?:weg|auf|ab)(?: |$))', 'loesch');
rule(
  '(?:(?:my|the|that|die|den|mein\\w*) )*(?:(?:waiting|open|pending|wartende\\w*|offene\\w*) )*(?:M\\d+ )?(?:order|bid|buy order|kauforder|limit order)(?: (?:a bit|bisschen|slightly|etwas|a little|a touch|a tad|noch|ein bisschen))* (?:cheaper|lower|higher|guenstiger|tiefer|billiger|hoeher|down|up)(?: (?:please|bitte))?(?= (?:[,.]|$|say|sagen|like|maybe))',
  (hit) => [
    { k: 'act', act: 'change' },
    { k: 'orders', all: false, coin: coinIn(hit), side: null, at: null },
  ],
);
// ---- not before
rule(
  '(?:(?:but|aber|and|und|,) )*(?:(?:i|ich) )?(?:dont|do not|not|nicht|wont|erst)(?: (?:want|wanna|go|get|buy|enter|before|do|kaufen|to|in|it|that|rein))* (?:until|till|before|unless|bis|bevor|ehe|wenn|when|once|if)(?= (?:it|its|er|es|sie|der|die|das|the|M\\d+|he|price|kurs)(?: [a-z]+){0,5} [ND]\\d)',
  (hit, _b, before) =>
    / [NDS]\d/.test(before) && / M\d/.test(before) && !/ (?:sell|close|verkauf|schliess|stop|sl) /.test(` ${hit} ${before} `)
      ? ', when'
      : null,
);
rule(
  '(?:betting|im betting|i am betting|wetting|bet|gambling|speculating)(?: (?:on|that))+ (?:it|its|the price|a|that)(?: (?:will|to|is|keeps|price))* (go|goes|going|rise|rising|rises|climb|climbing|fall|falls|falling|drop|dropping|drops)(?: (up|down|higher|lower|further))?',
  (hit) => (wayOf(hit) === 'up' ? 'going long' : wayOf(hit) === 'down' ? 'going short' : null),
);
rule(
  '(D\\d+|N\\d+) (?:on|auf) (?:it|that|that one|this)(?: (?:to|will|is|its))? (?:go|going|goes|keep|keeps|head|heading|falling|dropping|rising|climbing)(?: (?:going|dropping|falling|rising|climbing))?(?: (?:up|down|higher|lower|further|south|north))?',
  (hit) => {
    const way = wayOf(hit.replace(/^\S+/, ''));
    return way ? `${way === 'up' ? 'long' : 'short'} for ${/^\S+/.exec(hit)![0]}` : null;
  },
);
rule(
  '(?:da |dagegen )?(?:wette?|setze?|bet|wuerd ich)(?: ich| wir| mal)?((?: (?!(?:gegen|against|auf|on)(?: |$))[^ ,.]+){0,5}) (?:dagegen|against it|against that|against them)',
  (hit) =>
    `short${/^(?:da |dagegen )?(?:wette?|setze?|bet|wuerd ich)(?: ich| wir| mal)?(.*) (?:dagegen|against (?:it|that|them))$/.exec(hit)![1]!}`,
);
// "Not ten coins", "dollars, not euros": what it isn't.
rule(
  ', (?:and |und |also )?(?:not|nicht|no|keine?|kein)(?: (?:the|die|den|mit|at|for|bei|fuer|just|nur|with))* [NDCXS]\\d+(?: (?:coins?|dollars?|percent|times|stueck|mal|fach|any ?more|mehr|like before|wie vorher|wie sonst))*(?= (?:[,.!]|$))',
  (_h, _b, before) => (/ [NDCXS]\d/.test(before) ? '' : null),
);
rule(
  '(N\\d+)((?: M\\d+)?)(?: ?,)?(?: (?:also|in|wirklich|meine|i mean|and|und|ich meine))* (?:dollars?|us dollars?|usd|bucks)(?: ?,)? (?:und |and )?(?:not|nicht|no|keine?) (?:quid|euros?|pounds?|eur|gbp|francs?|franken|coins?|stueck|percent|prozent)',
  (hit, b) => {
    const m = /^N(\d+)((?: M\d+)?)/.exec(hit)!;
    return `D${made(b, 'D', b.taken.figures[Number(m[1])]!.v)}${m[2]}`;
  },
);
rule(
  '(?:, )?(?:(?:also|in|wirklich|meine|i mean|and|und|ich meine|real) )*(?:dollars?|us dollars?|usd|bucks|stueck|coins?)(?: ?,)? (?:und |and )?(?:not|nicht|no|keine?) (?:quid|euros?|pounds?|eur|gbp|francs?|franken|coins?|stueck|percent|prozent|dollars?|bucks)',
  (hit, _b, before) =>
    /^(?:, )?(?:[a-z ]*)(?:dollars?|usd|bucks)/.test(hit) ? (/ D\d/.test(before) ? '' : null) : / N\d+(?: M\d+)?$/.test(before) ? '' : null,
);
// "And another 200 at 47,500": the same again, at another price.
rule(
  '(?:(?:,|and|und|plus) )+(?:(?:another|noch|nochmal|noch mal|again|weitere|a further|more|then|dann|also|for|fuer|with|mit|put|place|leave|stick|in|a|set) )*(?:[ND]\\d+(?: (?:more|mehr|worth|dollars?|coins?|stueck|buy|bid|order|limit))* (?:at|bei|zu|@|if it hits|when it hits|when it gets to|down at)(?: (?:the|about|etwa))? [ND]\\d+|(?:at|bei|zu|@)(?: (?:the|about|etwa))? [ND]\\d+(?: (?:another|noch mal|nochmal|noch|for|fuer|again|weitere|more|mal))* [ND]\\d+(?: (?:more|coins?|stueck))?)(?! (?:M|stop|sl|target|tp|percent|x|[NDCS]\\d|stoploss|takeprofit))',
  (hit, b, before) => {
    const clause = before.split(/ [.!?] /).at(-1)!,
      verb = /(?:^| )(buy|long|short|sell|kauf|kaufe|kaufen|nachkaufen|verkauf|verkaufe|verkaufen|have|put|get|grab|hol|nimm)(?= |$)/.exec(
        clause,
      )?.[1],
      coin = lastCoin(clause),
      coins = new Set([...clause.matchAll(/ (M\d+)/g)].map((m) => m[1]));
    if (
      !verb ||
      !coin ||
      coins.size > 1 ||
      / (?:stop|sl|stoploss|target|tp|takeprofit|take|profit|ziel|alert|tell|ping|close|schliess\w*) /.test(` ${clause} `) ||
      !/ [ND]\d/.test(clause)
    )
      return null;
    const figs = [...hit.matchAll(/([ND])(\d+)/g)].map((m) => ({ is: m[1]!, n: Number(m[2]) })),
      sizeFirst =
        /^(?:(?:,|and|und|plus) )+(?:(?:another|noch|nochmal|mal|again|weitere|a|further|more|then|dann|also|for|fuer|with|mit|put|place|leave|stick|in|set) )*[ND]\d/.test(
          hit,
        ),
      [size, price] = sizeFirst ? [figs[0]!, figs[1]!] : [figs[1]!, figs[0]!],
      dollars =
        size.is === 'D' ||
        /(?:^| )(?:for|fuer|with|mit) D\d/.test(clause) ||
        / D\d+ (?:(?:worth|of|in|von) )*M\d/.test(clause) ||
        / (?:for|fuer|with|mit) [ND]\d/.test(` ${hit}`) ||
        / M\d+ (?:for|fuer|with|mit) [ND]\d/.test(clause);
    return `, ${/^(?:have|put|get|grab|hol|nimm|nachkaufen)$/.test(verb) ? 'buy' : verb} ${dollars ? `D${size.is === 'D' ? size.n : made(b, 'D', b.taken.figures[size.n]!.v)}` : `N${size.n}`} ${coin} at ${price.is}${price.n}`;
  },
);
rule(
  '(?:(?:one|an?|eine?n?) )?(?:buy|kauf|order)(?: (?:order|in))? (?:for|fuer|of|ueber)(?= [ND]\\d+(?: [a-z]+){0,3} M\\d+ (?:and|und) (?:one|another|eine?n?|noch einen) (?:for|of|fuer|ueber|von))',
  'buy fuer',
);
rule(
  '(?:and|und) (?:one|another|another one|eine?n?|noch einen) (?:for|of|fuer|ueber|von)(?= (?:(?:a|an|the|about) )?[ND]\\d+ (?:[a-z]+ ){0,3}M\\d)',
  (_h, _b, before) => (/(?:^| )(?:buy|kauf\w*) /.test(before) ? 'and buy fuer' : null),
);
// "Everything out that is down": which ones, behind the comma.
rule(
  '(?:(?:mach|mache|stell|stelle|schmeiss|hau|nimm|get|take|throw)(?: (?:mir|mal|bitte|ma|please))* )?(?:alles|everything|all of it)(?: (?:bitte|mal|jetzt|sofort|please))* (?:weg|raus|zu|dicht|glatt|platt|out|closed|gone|flat)(?: ,)?(?= (?:was|whats|that|thats|which) (?!(?:ich|i|du|you|we|wir) ))',
  'close alles',
);
rule('(alle[nrs]?|allen|beiden?|both|those|denen|the ones|all of them) ,(?= (?:die|that|which|was|thats) )', (hit) =>
  hit.replace(' ,', ''),
);
rule(
  '(?:each|every one|jede[nrsm]?(?: einzelnen?)?)(?: single one| one)? (?:of|von)(?: (?:my|the|mein\\w*|den|all))* (longs|shorts|trades|positions|winners|losers|positionen|verlierer\\w*|gewinner\\w*)',
  (hit) => `all my ${/\S+$/.exec(hit)![0]}`,
);
// "A quarter of my longs can go."
rule(
  '((?:C|S)\\d+ (?:of|von|vom)(?: [a-z]+| M\\d+){1,3}) (?:can|could|may|should|kann|koennen|darf|duerfen|soll|sollen|muss|muessen|has to|needs to)(?: (?:now|jetzt|bitte|ruhig|mal|auch))* (?:go|weg|raus|gehen)(?= |$)',
  (hit) =>
    `close ${hit.replace(/ (?:can|could|may|should|kann|koennen|darf|duerfen|soll|sollen|muss|muessen|has to|needs to)(?: [a-z]+)*$/, '')}`,
);
rule(
  '(up|down|hoch|runter|rauf)(?: (?:a|ein|n|the))? (?:bit|little|bisschen|bissl|touch|tad|smidge|notch|stueck|stueckchen|etwas)(?= (?:to|auf|nach|bis) [ND]\\d)',
  (hit) => /^\S+/.exec(hit)![0],
);
rule(
  '(?:on|for|with|of|in|from|to) (?:this|that) one(?! (?:M\\d|coin|trade|position|stock|that|which|with|down|up|i))',
  (hit) => `${/^\S+/.exec(hit)![0]} it`,
);
rule(
  '(riskier\\w*|risk|risking|risikier\\w*|riskieren)(?: (?:bitte|mal|mir|please|only|nur|just|hier|dabei|ein|about|like|doch|aber|da|maximal|hoechstens))+(?= [NDC]\\d)',
  (hit) => /^\S+/.exec(hit)![0],
);
rule('i(?:m| am) (?:good|fine|ok|okay|happy|cool)(?: with)? (?:losing|to lose|risking|to risk)', 'risk');
rule('(?:im |i am )?thinking(?= .* go ahead (?:and|with))', '');
rule(
  '(?:im |i am |i was |was |been |just )*thinking(?= [^,.]*(?: ,)? (?:so|also)(?: (?:please|lets|just|ill|go|can you|could you|now))* (?:buy|long|short|get|put|close|sell|grab|dump|throw|stick|add) )',
  '',
);
rule(
  'go ahead and (?:put|do|place|set|enter|make|get) (?:that|it|this)(?: (?:in|for me|up|on))*(?= (?:[,.]|$))|(?:mach|mache|machen wir) das (?:so|bitte|mal)(?= (?:[,.]|$))',
  '',
);
rule('(?:if (?:thats|its|it is|that is) (?:ok|okay|alright|possible|not too much)|when you (?:can|get a chance)|whenever youre ready)', '');
/** A lever with its number in one word: "Zehnerhebel", "dreier Hebel". */
const FOLDS: Readonly<Record<string, bigint>> = {
  zweier: 2n,
  dreier: 3n,
  vierer: 4n,
  fuenfer: 5n,
  sechser: 6n,
  siebener: 7n,
  achter: 8n,
  neuner: 9n,
  zehner: 10n,
  zwoelfer: 12n,
  fuenfzehner: 15n,
  zwanziger: 20n,
  fuenfundzwanziger: 25n,
  dreissiger: 30n,
  vierziger: 40n,
  fuenfziger: 50n,
  hunderter: 100n,
};
rule(
  `(${Object.keys(FOLDS).join('|')}) ?(?:hebel|leverage|lev)`,
  (hit, b) => `X${made(b, 'X', FOLDS[/^[a-z]+?er(?= ?(?:hebel|leverage|lev)$)/.exec(hit)![0]]! * 10n ** 18n)}`,
);
rule(
  '(?:with|mit|at|a|an|einem|bei) (?:double|doppelte[nrsm]?|triple|dreifache[nrsm]?) (?:leverage|lev|hebel)',
  (hit, b) => `X${made(b, 'X', (/triple|dreifach/.test(hit) ? 3n : 2n) * 10n ** 18n)}`,
);
/** Why, and nothing to do: "before I talk myself out of it", "weil ich pennen muss". */
rule(
  '(?:before|bevor|ehe|because|cause|cuz|weil|denn|damit|so that|sonst|otherwise|or else|seeing as|seeing that|while|as long as|solange) (?:i|we|it|its|the|he|she|they|this|that|my|im|ich|wir|es|er|sie|das|die|der|mir|mein\\w*|ichs|hab|ampel|theyre|things|everything|everyone|mum|dad)(?: [a-z]+)+?(?= (?:[,.!?]|$|can you|could you|please|kannst du|koenntest du|bitte))',
  (hit) =>
    / (?:buy|sell|close|short|long|kauf\w*|verkauf\w*|schliess\w*|cancel|stop|target|zu|dicht|flip|unlisted|put|leverage|hebel|order|alert|tell|setz|mach|up|down|hoch|runter|rauf|faellt|steigt|going|falling|rising|if|wenn|sobald|when|unless|except|ausser|nur|only|half|haelfte)(?= |$)/.test(
      hit,
    )
      ? null
      : { k: 'skip' },
);
/** Where they think it is going, and what they want comes after. */
rule(
  '(?:(?:and|und|but|aber|,) )?(?:(?:ich|i|we|wir) )?(?:honestly )?(?:glaub\\w*|denk\\w*|think|reckon|feel like|schaetz\\w*|vermut\\w*|guess|expect|hab das gefuehl|got a feeling|have a feeling)(?: (?:that|dass|so|fest|mal|ich|honestly|like|,|ja|auch|echt|wirklich|irgendwie))* (?:(?:the|der|die|das|den) )?(?:M\\d+|its|it|es|er|sie|der|die|das|this|things|markt|market|kurse|alles|everything)(?: (?!(?:if|wenn|and|und|so|below|above|unter|ueber)(?: |$))[a-z]+){0,4}? (?:up|down|runter|hoch|rauf|higher|lower|south|north|abwaerts|aufwaerts|steigt|faellt|sinkt|dreht|turns?|turning|reverses|reversing|kippt|crasht|dumpt|pumpt|tanks?|dips?|drops?|falls?|rises?|steigen|fallen|hoeher|tiefer|moon|moons|mooning|recovers?|recovering|erholt|explodiert|bounces?|dumping|pumping|falling|rising|crashing)(?: (?:noch|gleich|bald|soon|further|weiter|more|mehr|again|wieder|heute|today|this week|diese woche|hard|hart|ordentlich|stark|a lot|from here|von hier|um|now|jetzt|sich))*(?! (?:to|auf|by|um|unter|below|past|above|ueber|bis) [NDC]\\d)',
  (hit) => {
    const way = wayOf(hit.replace(/ (?:dreht|turns?|turning|reverses|reversing|kippt)(?= |$)/, ' '));
    return { k: 'talk', coin: coinIn(hit), ...(way ? { way } : {}) };
  },
);
rule(
  '(?<=(?:^|[,.] |weil |und |jetzt |denn ))(?:jetzt |now |das |es |it |its )*(?:gehts|geht es|geht das|is going|its going|going) (?:jetzt |bald |gleich |wieder |weiter |noch )*(?:runter|rauf|hoch|abwaerts|aufwaerts|bergab|bergauf|down|up|lower|higher)(?: (?:from here|now|jetzt|weiter|noch|wieder))*(?= (?:[,.]|$))',
  (hit) => ({ k: 'talk', coin: null, way: wayOf(hit.replace(/abwaerts|bergab/, 'down').replace(/aufwaerts|bergauf/, 'up'))! }),
);
// ---- what says nothing about any order, and would only stand in the way
rule(
  '(?:all|the whole|whole|every|ganze[nrs]?|den ganzen|die ganze|jeden|jede) (?:day|night|week|weekend|month|year|morning|evening|time|summer|winter|shift|afternoon|tag|nacht|woche|wochenende|monat|jahr|zeit|abend|morgen|schicht)(?: (?:long|lang))?|(?:all|alles) (?:good|right|set|fine|clear|klar|gut|cool|okay|ok|well|roger|in ordnung|paletti)|after all|not at all|at all|all about|all the same|all along|all of a sudden|once and for all|for good measure|vor allem|alles gute|trotz allem|ueber alles',
  '',
);
rule(
  '(?:if|when|whenever|wenn|falls|sofern) (?:(?:thats|that is|its|it is|you|youre|ya|that|it|theres|its not|there is|there|du|sie|ihr|das|es|dir|ihnen|dirs|dus) )*(?:can|could|may|possible|okay|ok|alright|all right|please|dont mind|do not mind|would|works?|got a sec(?:ond)?|got a minute|have a (?:sec|second|minute|moment)|get a (?:sec|second|minute|moment|chance)|not too much trouble|no trouble|not a problem|be so kind|so kind|convenient|allowed|free|ready|moeglich|geht|recht ist|passt|magst|moegen|mogst|willst|kannst|koennen|so lieb (?:bist|waerst)|so nett (?:bist|waerst)|nichts ausmacht|zeit hast|grad zeit hast|keine umstaende macht|in ordnung)(?: (?:ist|waere|geht|for you|fuer dich|bist|waerst|it|with you|to you))*|wenns (?:geht|passt|moeglich ist|recht ist|ok ist|keine umstaende macht)|if possible|falls moeglich|wenn moeglich',
  '',
);
rule(
  '(?:its|it is|thats|that is|theyre|es ist|er ist|sie ist|ist|steht|is|kostet|costs|trading at|bei)(?: (?:only|still|just|currently|now|sitting|trading|at|on|like|about|around|gerade|grad|momentan|aktuell|derzeit|jetzt|nur|erst|noch|bei|schon|ja|ja noch|ja erst|sits|roughly))* (?:N|D)\\d+(?: (?:or so|oder so|dollars?))? (?:now|right now|at the moment|today|atm|currently|at present|jetzt|grad|gerade|momentan|im moment|aktuell|derzeit|heute|noch|as we speak|this minute)',
  (hit, _b, before, after) =>
    / (?:stop|stopp|sl|target|ziel|tp|limit|entry|einstieg|raus|out|order|buy|kauf\w*|sell|verkauf\w*)(?: (?:loss|order))? $/.test(
      ` ${before} `,
    ) ||
    (hit.endsWith(' noch') && /^ [NDS]\d/.test(after)) ||
    (hit.startsWith('bei ') && (!/ M\d+ $/.test(` ${before} `) || DEEDS.test(` ${before} `)))
      ? null
      : { k: 'skip', now: lastFig(hit)! },
);
rule(
  '(?:on|upon|auf|bei) (?:second|further|zweiten|naeherer) (?:thoughts?|thinking|reflection|blick|ueberlegung)|nach reiflicher ueberlegung|come to think of it|having (?:thought|slept) (?:about|on) it|ive decided|i have decided|ich hab mich entschieden|ich habe beschlossen',
  (_h, _b, before) => (/[MNDCXRSFZ]\d/.test(before) ? 'actually' : ''),
);
rule(
  '(?:without|ohne) (?:changing|touching|altering|affecting|messing with|zu aendern|aenderung) (?:(?:the|its|an|der|die|das|den|my) )*(?:quantity|size|amount|rest|anything else|other|others|menge|groesse|stueckzahl)|(?:the )?(?:quantity|size|amount|menge|groesse|stueckzahl) (?:stays|remains|unchanged|bleibt|can stay|kann bleiben)(?: (?:the same|unchanged|gleich|so|unveraendert|as is|wie sie ist))*|(?:same|gleiche|unchanged|unveraenderte) (?:size|quantity|menge|groesse|stueckzahl)',
  '',
);
rule(
  '(?:which |that |thus )?(?:leaving|leaves|which leaves|that leaves|dann bleiben|dann bleibt|bleiben|sodass|so dass) (?:me )?(?:with )?(?:only |just |about |still |noch |nur )*(?:[NDCS]\\d+|(?:the )?rest|half)(?: (?:M\\d+|coins?|open|left|running|in|uebrig|offen|over|drin|bleiben|uebrig bleiben))+',
  { k: 'skip' },
);
rule(
  '(?:if|when|in case|should|falls|wenn)(?: (?:it|this|that|es|das|the trade|ich))* (?:im |i am |i was |it |goes |go |geht |went |lieg(?:e)? |i |ich )*(?:wrong|right|mistaken|against me|falsch(?: lieg(?:e|t))?|richtig(?: lieg(?:e|t))?|schief(?: ?geht| laeuft)?|daneben(?: lieg(?:e|t))?|in die hose geht|well|badly|south on me)(?: (?:about (?:it|this|that)|liege|lieg|geht|laeuft))*',
  '',
);
rule(
  'for once|once (?:more|again)|at once|lets see (?:what happens|how it goes|where it goes|how that goes)(?: then)?|see what happens|see how it goes|(?:mal )?(?:schauen|gucken|sehen) (?:wir )?(?:mal )?was (?:passiert|wird|draus wird)|mal (?:schauen|sehen|gucken)|schau ma mal|while (?:youre|you are) (?:at it|there|on it)|wenn du schon dabei bist|(?:so )?what (?:i|we) (?:really |actually )?(?:want|need|would like|d like|id like|wanna do)(?: to do)? is(?: to)?|was ich (?:eigentlich )?(?:will|moechte|brauche|gern haette) ist|(?:please |bitte )?(?:place|put in|execute|submit|enter|confirm|send|fill|do|fuehr\\w*|gib|geb\\w*) (?:the|that|this|my|die|den|diese) (?:order|auftrag)(?: (?:now|please|for me|jetzt|bitte|aus|auf))*|if (?:anyone|anybody|someone|somebody|they|people)(?:s| is| are|re| will| would)? (?:paying|buying|willing|interested|wants?|offers?|pays?|takes?|biting)(?: (?:that|it|to|pay|for|this|much))*',
  '',
);
rule(
  '(?:mir|mia|me) (?:waer|waere|waers|ist|is) (?:es )?(?:wohler|lieber|recht|am liebsten),? ?,? (?:wenn|if)|(?:es )?(?:waer|waere|would be|itd be|it would be|id be|i would be|id feel|i would feel|ich faende es|ich faend es|faend ich|waer mir)(?: (?:schoen|gut|super|toll|cool|nice|good|great|happier|happy|better|safer|more comfortable|lieber|besser|es|it|mir|wohler))+ ,? ?(?:wenn|if|when)',
  '',
);
rule(
  '(?:off |out of |from |von )?(?:the |my |den |meinen )?N\\d+ (?:(?:that|coins|shares|die) )?(?:ive got|i have|i got|ich hab(?:e)?)(?: (?:open|in|offen))? (?:long|short)',
  (hit) => `${hit.startsWith('off') ? 'off ' : ''}my ${/long/.test(hit) ? 'long' : 'short'}`,
);
rule('(shut|close|tear|take|burn|bring|sell)(?: (?:it|them|everything))? all (?:down|out|up|off)(?! (?:the|my) )', 'close everything');
rule(
  '(?:take|nimm|nehm|book|bank|grab|lock in)(?: (?:me|mir|mal|bitte|some|about|ma|so))* ([SCDN]\\d+)(?: (?:of|vom|von|an|in))?(?: (?:the|my|den|meinen?))? (?:profits?|gewinne?n?|gains?)(?: (?:mit|raus|off|out))?',
  (hit, b) => `Z${b.marks.push({ k: 'act', act: 'close' }) - 1} ${/[SCDN]\d+/.exec(hit)![0]}`,
);
rule(
  '(?:(?:and|und|,|but|aber) )*(?:keep|leave|hold|hang on to|behalt\\w*|lass\\w*)(?: (?:the|die|den|onto|ich))* (?:other|andere\\w*|rest|remaining) S\\d+(?: (?:open|running|alone|laufen|offen))*',
  { k: 'skip' },
);
rule(
  '(?:and |und |, |but |aber )*(?:(?:the|die|der|den|das) )*(?:other|andere[nr]?|rest|remainder|remaining)(?: S\\d+)? (?:stays?|can stay|remains?|bleibt|bleiben|soll bleiben|kann bleiben|(?:kann|soll|darf)(?: (?:ruhig|gern|gerne|noch|weiter|mal|erstmal))* (?:weiterlaufen|weiter laufen|laufen|bleiben|drinbleiben|stehen)|lass(?:e|en)?(?: ich)?|behalt(?:e|en)?(?: ich)?|runs?|keeps running|rides?|laeuft(?: weiter)?|can run|kann laufen|soll laufen)(?: [a-z]+){0,4}(?= (?:[,.]|$))',
  { k: 'skip' },
);
rule(
  '((?:all|alle|every|my|meine|the|die|open|offenen) (?:[a-z]+ )?(?:positions|positionen|trades|coins|posis|ones|position|trade)) , (die|that|which|wo|where|was)(?= (?!(?:others?|rest|anderen|uebrigen|beiden?)(?: |$))[a-z])',
  (hit) => hit.replace(' , ', ' '),
);
rule('(every|each)(?: single)? open (trade|position|one|bet)', (hit) => hit.replace(/ (?:single )?open /, ' '));
// "Kaufen Sie bitte": who is spoken to.
rule(
  '(kaufen|verkaufen|schliessen|setzen|streichen|stornieren|loeschen|machen|nehmen|geben|legen|stellen|ziehen|sagen|melden|holen|besorgen|investieren|erhoehen|reduzieren|halbieren|verdoppeln|verschieben|aendern|senken|packen|stecken|eroeffnen|oeffnen|platzieren|loesen|sichern|benachrichtigen|informieren|warnen|gehen|schicken|senden|schreiben|passen|drehen|beenden|raeumen|annullieren|wecken|erinnern|rufen|lassen|heben|teilen|verteilen|tauschen|koennen|koennten|wuerden|duerfen|sollen) sie(?: (?:bitte|doch|mir|jetzt|dann|zuerst|anschliessend|noch|auch|gleich|einmal|mal))*',
  (hit) => `${/^\S+/.exec(hit)![0]}${/ mir/.test(hit) ? ' mir' : ''}`,
);
rule('(?:mir|uns|dir|ma|noch)(?: (?:noch|mal|ein|paar))* welche(?= (?:fuer|um|mit|zu|bei|nach|dazu|[,.]|$))', 'mir');
rule('(?:im wert von|im gegenwert von|in hoehe von|to the value of|to the tune of|in the amount of|worth of about)', 'fuer');
rule('(?:und zwar|and that is|namely|naemlich)', '');
rule(
  '(wenn|falls|sobald|wenns|if|when|once|as soon as)(?: (?:du|ihr|sie|you))? (?:siehst|seht|sehen|merkst|mitkriegst|mitbekommst|see|notice|spot|hear|hoerst)(?: ,)?(?: (?:dass|that|the|der|die|das))?',
  (hit) => /^\S+/.exec(hit)![0],
);
rule(
  '(?:aber |but |nur |just |and |und )*(?:nicht|keinesfalls|bloss nicht|ja nicht|auf keinen fall|not|dont sell) (?:alles|all(?: of (?:it|them))?|everything|the lot|the whole (?:lot|thing)|ganz)(?= (?:[,.]|$))',
  '',
);
rule(
  '(?:wenn|if|falls) (?:sie|du|ihr|you|es|it|they)(?: (?:would|wouldnt|could|be|waere|waeren|waerst|waert|so|are|is|bitte|please|vielleicht|perhaps|mir|me))* (?:freundlich|nett|lieb|gut|kind|nice|good|mind|gestatten|erlauben|ausmacht|ausmachen|moeglich)(?: (?:waeren|waere|waerst|sind|ist|as|enough|genug|to|would|und|and|wuerden))*(?: ,)?',
  '',
);
rule(
  '(?:sind|waeren|waerst|seien|bist|be|would|you|could|will) (?:sie |du |you |be )*(?:so )(?:freundlich|nett|lieb|gut|kind|nice|good)(?: (?:und|and|as|to|,))*',
  '',
);
rule('lass(?:t|en|e)?(?= (?:[^ ,.]+ ){1,8}rein(?: |$))', '');
rule(
  '(?:hau|haust|ballere?|baller|schmeiss|wirf|pack|leg|knall|zieh)(?: (?:mir|ma|mal|uns|bitte|da|jetzt|noch))+(?= (?:[^ ,.]+ ){1,8}rein(?: |$))',
  'kauf',
);
rule('(?:swap|convert|exchange|trade|tausche?|wechsel|wechsle)(?= (?:me |mir |mal |bitte )*[DN]\\d+ (?:in|into|to|for|gegen|zu) )', 'buy');
rule('(?:zu|raus|runter|schluss|ende|weg|fort) mit(?= (?:(?:the|den|dem|der|die|my|mein\\w*|ganzen) )*M\\d)', 'close');
rule('(?:by|bye|bai|bi)(?= (?:some |me |a |the )*M\\d+ (?:for|fuer|with|mit|at) )', (_h, _b, before) =>
  /(?:^|[,.] | and | und | then | dann )$/.test(`${before} `.replace(/ +$/, ' ')) ? 'buy' : null,
);
rule(
  '(?:(?:nein|nee|no) ,? ?)?(?:nicht|not)(?: (?:die|der|das|den|a|the|for|fuer|mit|with|ein|eine|um))* [SCDN]\\d+(?= (?:[^ .]+ ){0,5}[SCDN]\\d)',
  (_h, _b, before) => (/(?:if|when|wenn|falls|why|warum|below|under|unter|above|ueber) (?:\S+ ){0,3}$/.test(`${before} `) ? null : ''),
);
rule(
  '([NDSC]\\d+) ?,? (?:and |und )?(?:not|nicht|instead of|statt|anstatt|rather than) [NDSC]\\d+(?! (?:below|above|under|drunter))',
  (hit, _b, before) => (/(?:^| )(?:if|when|wenn|not|nicht) (?:\S+ ){0,2}$/.test(`${before} `) ? null : /^\S+/.exec(hit)![0]),
);
rule('stopped(?: out)?(?= (?:(?:at|by|with|after|on|a) )*[NDC]\\d)', (_h, _b, before) =>
  /(?:^| )(?:got|get|getting|gets|was|were|been|be|being|i|im|just|already|wurde|bin|had|have) $/.test(`${before} `) ? null : 'stop',
);
rule('(?:into|before|over) (?:the )?(?:weekend|lunch|night|holidays?|long weekend)(?= (?:[,.!]|$))', '');
rule('(?:doing|does|macht|machen|tut|tun) (?:(?:absolutely|gar|literally|fuck all|sweet) )*(?:nothing|nix|nichts)', '');
rule(
  '(?:out )?of (?:all )?(?:(?:the|my) )?(?:perps|trades|positions|ones|bets|coins)(?: (?:that|which))?(?: (?:ive got|i have|i got|i hold|are|i own|i have got))(?: (?:open|running|on|here|there))*',
  '',
);
rule(
  '(everything|all|trades|positions|perps|whatever|positionen)((?: (?:that|which|ive|i|have|got|is|are|die|ich|hab|habe|noch|still))+) (?:open|offen|running|going|on)(?= (?:[,.!]|$|right now|now|at|with|and|jetzt|und))',
  (hit) => hit.replace(/ \S+$/, ''),
);
rule(
  '(?:by|in|nach) (?:(?:dollar|total|overall|notional|usd|position) )?(?:value|size|worth|notional|wert|groesse)(?= (?:[,.!]|$|[a-z]))',
  '',
);
rule('mkt', 'market');
rule('lmt', 'limit');
rule('(?:qty|sz)', 'size');
rule('(?:lev|levg)(?= [NX]\\d)', 'leverage');
rule('up for sale|zum verkauf(?: (?:stellen|anbieten))?|for sale', 'verkauf');
// "Is that ok?", "geht das?" behind a wish.
rule(
  '(?:is|ist|waere|waer|would|wuerd|does|geht|klappt|passt) (?:that|this|it|das|es|be|dir das)(?: (?:be|so|for you|fuer dich|auch|work|be))* (?:ok|okay|alright|all right|possible|fine|cool|allowed|moeglich|in ordnung|doable|recht|work|machbar)(?: (?:for you|with you|fuer dich))?|(?:can|could|will) (?:you|we) do (?:that|this|it)(?: for me)?|(?:geht|klappt|schaffst du|kannst du|machst du) das(?: (?:machen|fuer mich))?(?= (?:[?.,!]|$))',
  '',
);
// "Give me 500 dollars for my eth": in or out?
rule(
  '(?:give|gib|gibt|pay|zahl\\w*|get)(?: (?:me|mir|us|uns))+ (?:(?:about|like|etwa) )?[DN]\\d+ (?:for|fuer)(?: (?:my|the|mein\\w*|den|die|das))* M\\d+',
  { k: 'odd' },
);
// "Enter a limit buy for", "buy limit order", "leave a bid in for".
rule(
  '(?:(?:a|an|ne|eine|as|als|per|mit) )*limit ?(?:order|auftrag|bestellung)(?= (?:to |for |fuer |auf |ueber |on |, |zum |in )*(?:M\\d|buy|long|short|kauf|sell|[NDS]\\d))',
  (_h, _b, before, after) =>
    / (?:at|bei|zu|um|@|for|fuer|price|preis) (?:the |a |price |preis |of |von )*[ND]\d/.test(after) &&
    !/(?:cancel|move|change|delete|remove|my|the|storn\w*|loesch\w*|den|die|mein\w*|kill|pull) $/.test(`${before} `)
      ? ''
      : null,
);
rule(
  '(?:(?:enter|place|put|set|submit|create|open|drop|make|leave|need|want|gib|setz|setze|platzier|platziere|mach|mache|stell|stelle|leg|lege) (?:(?:me|mir|in|up|a|an|ein|eine|einen|ne|nen|n|new|neue|neuen|mal|bitte|the|please|down) )*)?(?:limit|market) (?:order )?(?:to |zum |for a |fuer nen )?(buy|sell|long|short|kauf|kaufen|verkauf|verkaufen)(?: order)?(?! (?:raus|weg|loeschen|cancel|streichen|stornieren|auf|to|nach|hoch|runter|up|down))',
  (hit, _b, before) =>
    /(?:cancel|move|change|delete|remove|my|the|storn\w*|loesch\w*|den|die|mein\w*|kill|pull) $/.test(`${before} `)
      ? null
      : /(buy|sell|long|short|kaufen|verkaufen|kauf|verkauf)(?: order)?$/.exec(hit)![1]!,
);
rule(
  '(?:enter|place|put|set|submit|create|open|leave|platzier|platziere|setz|setze|mach|mache|stell|stelle|leg|lege|stick|throw|drop) (?:(?:me|mir|in|up|a|an|ein|eine|einen|ne|nen|n|new|neue|neuen|mal|bitte|please|down) )*(?:bid|buy order|purchase order|kauforder|kaufauftrag|kaufgebot|gebot)(?: (?:in|out|there|down|ab|rein))?(?: (?:for|on|to buy|of|fuer|auf|ueber|von|ein))?(?= )',
  (_h, _b, _x, after) => (/^ (?:raus|weg|loesch|cancel)/.test(after) ? null : 'kauf'),
);
rule(
  '(?:enter|place|put|set|submit|create|open|leave|platzier|platziere|setz|setze|mach|mache|stell|stelle|leg|lege|stick|throw|drop) (?:(?:me|mir|in|up|a|an|ein|eine|einen|ne|nen|n|new|neue|neuen|mal|bitte|please|down) )*(?:offer|ask|sell order|sale order|verkaufsorder|verkaufsauftrag)(?: (?:in|out|there|down|ab|rein))?(?: (?:for|on|to sell|of|fuer|auf|ueber|von|ein))?(?= )',
  'verkauf',
);
rule(
  '(?:offer|offering|offload|biete|anbieten)(?= (?:(?:my|the|some|half|all|meine?|die) )*(?:[NDS]\\d+ )?(?:(?:of|von) )?(?:(?:my|the|meine?|die) )*M\\d)',
  'verkauf',
);
// ---- one way to write what is said in several
// "From 47,100 to 48,000", "von 47 auf 48": where it goes counts.
rule(
  '(?:from|von|vom)(?: (?:the|current|currently|den|aktuell|jetzt))* [NDC]\\d+(?= (?:(?:up|down|back|over|hoch|runter|rauf|all|the|way|right|straight|now|jetzt|direkt) )*(?:to|auf|nach|zu|zum) (?:(?:the|my|about|den|die|das|mein\\w*|circa|etwa|ca|rund) )*(?:[NDC]\\d|breakeven|break|entry|einstieg|einstand|cost|purchase|buying|average|kaufpreis))',
  '',
);
rule('(?:break|brake|breake|brick|brakes|breaking) (?:even|evan|evil|eaven|evens|eve n)|breakeven|brakeeven|break ?iven', 'breakeven');
rule('plus ?minus ?null|\\+ ?minus 0', 'breakeven');
rule(
  '(?:stopp?s?|stoff|stock|stob|stopf) ?,? ?(?:loss(?:es)?|los|lost|lose|losse|luss|laws|los s|losa|loose|lots|lohs)|stopploss|stopplos|stoplos|stopplus|stoploss|stopp? ?losses|stoplosses|stop limit|stopkurs|stoppkurs|stop ?marke|stopp? ?preis',
  'stoploss',
);
rule('stopp(?:s)?|stob|stops', 'stop');
rule(
  '(?:take|tape|taking|taken?) ?(?:the |my |some |your )?(?:profits?|prophets?|prophet|proffit|provit|profite?)|takeprofits?|take ?profit',
  (_h, _b, before) => (/ (?:to|and|you|lets|please|i|will|und|mal) $/.test(before) ? 'takeprofit' : 'takeprofit'),
);
rule('(?:gewinne?n?|profite?) (?:mitnehmen|mitnahme|realisieren|sichern|einstreichen|einsacken|nehmen|holen)', 'takeprofit');
rule(
  '(?:nimm(?:t|st)?|nehm(?:e|en)?)(?: ich| wir)? (?:den |die |mal |bitte |meine[nr]? |mir |ueberall |bei allen |bei allem |alle )*(?:gewinne?|profite?)(?: mal)?(?: ueberall| bei allen| bei allem)?(?: mit)?',
  (hit) => (/ueberall|bei alle|alle gewinne/.test(hit) ? 'takeprofit ueberall' : 'takeprofit'),
);
rule(
  'schrott(?= (?:auf|M))|schotten(?= (?:auf|mit|M|aber|bei))|schorten|schortest|schortet|shortest(?! (?:path|way|route|time))|schorte?n?|shortn|schort|shot(?= (?:on|auf|the|M\\d))|shored|shorted it',
  'short',
);
rule('(?:etwas|bisschen|bissl|bisserl|bissel|bissi)', 'bisschen');

const NAMED = `(?:(?:the|my|den|dem|der|die|das|mein\\w*|a|an|einen?) )*M\\d+(?: (?:long|short|trade|position))?`;
/** "Take profit at 1700 on eth and 80 on hype", "a stop on sol at 63, one on hype at 65": the word is said once. */
rule(
  `(?:(?:,|and|und|&|plus) )+(?:(?:another|one|einen?|eins|also|auch|noch|then|dann|neu|bitte) )*(?:(?:at|bei|auf|to) )?[NC]\\d+ (?:on|for|bei|beim|auf|fuer|of|in) ${NAMED}|(?:(?:,|and|und|&|plus) )+(?:(?:another|one|eins|einen?|also|auch|noch|then|dann|bitte) )*(?:on|for|bei|beim|auf|fuer) ${NAMED}(?: (?:neu|also|auch|noch|bitte|one|einen?|eins|another))* (?:(?:at|bei|auf|to) )?[NDC]\\d+`,
  (hit, _b, before) => {
    const word = [...`${before} `.matchAll(new RegExp(` (${STOP}|${TARGET})(?= )`, 'g'))].at(-1);
    if (!word) return null;
    const since = before.slice(word.index);
    if (
      !/ [NDC]\d/.test(since) ||
      !/ M\d/.test(before) ||
      / (?:buy|sell|long(?! (?:trade|position))|short|kauf\w*|verkauf\w*|order|bid|tell|alert|ping|close|schliess\w*|zu|raus|if|when|wenn|sobald|worth|margin|leverage|hebel) /.test(
        ` ${since.replace(/M\d+ (?:long|short)/g, 'M')} `,
      )
    )
      return null;
    return `, ${word[1]} on ${/M\d+(?: (?:long|short))?/.exec(hit)![0]} at ${/[NDC]\d+/.exec(hit)![0]}`;
  },
);
// "2 percent stop, 5 percent target".
rule(
  `(?:(?:with|mit|and|und|a|an|einem?|nem) )*([NDC]\\d+) (${STOP})(?: ?(?:,|and|und|&|mit|with|a|an))* ([NDC]\\d+) (${TARGET})(?! (?:at |bei |auf |of )?[NDCR]\\d)`,
  (hit, _b, before) => {
    const figs = [...hit.matchAll(/[NDC]\d+/g)].map((m) => m[0]);
    // "With 250 dollars, stop loss 4 percent, take profit …": the first one is the amount.
    if (figs[0]![0] !== figs[1]![0]) return null;
    return new RegExp(` (?:${STOP}|${TARGET}|at|bei|auf)$`).test(before) ? null : `stop ${figs[0]} , target ${figs[1]}`;
  },
);
rule(
  `(?:(?:with|mit|and|und|a|an|einem?|nem) )*([NDC]\\d+) (${TARGET})(?: ?(?:,|and|und|&|mit|with|a|an))* ([NDC]\\d+) (${STOP})(?! (?:at |bei |auf |of )?[NDCR]\\d)`,
  (hit, _b, before) => {
    const figs = [...hit.matchAll(/[NDC]\d+/g)].map((m) => m[0]);
    if (figs[0]![0] !== figs[1]![0]) return null;
    return new RegExp(` (?:${STOP}|${TARGET}|at|bei|auf)$`).test(before) ? null : `target ${figs[0]} , stop ${figs[1]}`;
  },
);
rule(
  `(${STOP}) (?:for|fuer|on|bei|auf|of|von|vom)(?: (?:the|den|dem|der|my))? (?:rest|remainder|remaining|remaining half|uebrigen?)`,
  (hit) =>
    hit.replace(
      / (?:for|fuer|on|bei|auf|of|von|vom)(?: (?:the|den|dem|der|my))? (?:rest|remainder|remaining|remaining half|uebrigen?)$/,
      '',
    ),
);
// "Leave the short running, but with a stop at 62."
rule(
  `(?:leave|keep|let|lass(?:e|en|t)?)(?: (?:the|my|den|die|das|mein\\w*))* ((?:M\\d+ )?(?:long|short|trade|position)|M\\d+)(?: (?:open|running|run|on|laufen|offen|stehen|drin))+(?: ?,)?(?: (?:but|aber|and|und|nur|just|only))* (?:with|mit)(?= (?:a |an |einem |nem )?(?:${STOP}|${TARGET}|[NDC]\\d+ (?:${STOP}|${TARGET})))`,
  (hit) => `, my ${/((?:M\d+ )?(?:long|short|trade|position)|M\d+)(?= (?:open|running|run|on|laufen|offen|stehen|drin))/.exec(hit)![0]}`,
);
rule(
  `(?:(?:den|the|my|meinen) )((?:M\\d+ )?(?:long|short)|M\\d+) lass(?:e|t|en)?(?: ich)?(?: (?:laufen|offen|stehen|drin))+(?: ?,)?(?: (?:aber|und|nur))* mit(?= (?:einem |nem )?(?:${STOP}|${TARGET}|[NDC]\\d+ (?:${STOP}|${TARGET})))`,
  (hit) => `, my ${/((?:M\d+ )?(?:long|short)|M\d+)(?= lass)/.exec(hit)![0]}`,
);
rule(
  '(?:(?:,|and|und|but|aber) )*(?:leave|keep|lass(?:e|en|t)?|behalt(?:e|en)?) (?:the|my|den|die|das|it|that|mein\\w*)? ?(?:trade|position|whole thing)? ?(?:itself )?(?:open|running|on|offen|laufen|drin|stehen)(?= (?:[,.]|$))',
  (_h, _b, before) => (new RegExp(` (?:${STOP}|${TARGET}|order|bid|leverage|hebel)(?: |$)`).test(before) ? '' : null),
);
rule(
  '(?:,|and|und) (?:den|die|das|der|it|that one|that) (?:lass\\w*|bleibt|behalt\\w*|stays|keep|can stay|i want to keep|will ich behalten)(?: [a-z]+){0,6}(?= (?:[,.]|$))',
  (_h, _b, before) =>
    /(?:except|besides|but|ausser|bis auf|apart from|other than|aber nicht)(?: (?:for|the|my|den|die|das))* M\d+$/.test(before) ? '' : null,
);
// "Und bei 78 wieder raus", behind the order that goes in.
rule(
  '(?:(?:,|and|und|then|dann) )+(?:bei|at|@|um) ([ND]\\d+)(?: (?:wieder|dann|back|again|gleich))* (?:raus|rausgehen|out|zu|aussteigen|verkaufen|glattstellen|sell)(?= (?:[,.]|$|and|und))',
  (hit, _b, before) =>
    / (?:short|long|buy|kauf\w*|rein|shorte\w*|longe\w*)(?= |$)/.test(before) &&
    !/ (?:sell|verkauf\w*|close|schliess\w*|raus|zu) /.test(before)
      ? { k: 'exit', at: Number(/[ND](\d+)/.exec(hit)![1]) }
      : null,
);
rule(
  '(?:(?:,|and|und|bitte|please|no rush|no hurry|kein stress|just|then|dann|einfach) )*(?:(?:set|put|stick|place|stell|stelle|leg|lege|mach|mache|trag|gib|use|als|as|per) )(?:(?:a|it|that|das|ihn|sie|mir|die|as|als|eine?n?|ne|nen|up|in|mal|bitte|please|schon|so) )*(?:limit ?(?:order)?|auftrag|order)(?: (?:hinterlegen|in|rein|ein|einstellen|eingeben|platzieren|setzen|there|for me|for it|for that|up|please|bitte))*(?= (?:[,.]|$))',
  (_h, _b, before) => (/ (?:at|bei|zu|um|@|for|fuer|auf) (?:[a-z]+ ){0,2}[ND]\d+(?= |$)/.test(before) ? '' : null),
);
// "My long on bitcoin" is "my bitcoin long".
rule(
  '(my|our|mein(?:e[nmrs]?)?|unser(?:e[nmrs]?)?|beim|vom|dem|the|den|existing|open|offenen) (?:(?:open|offene[nrsm]?|existing|current|aktuelle[nrsm]?|kleinen|little|big|grossen) )*(long|short)(?: (?:position|trade|bet|posi))? (?:on|in|of|auf|bei|beim|von|vom|im)(?: (?:the|den|dem|die|das))? (M\\d+)',
  (hit) => hit.replace(/^(\S+) .*?(long|short).* (M\d+)$/, '$1 $3 $2'),
);
/** What they have, and not what they want: "I have 40 link", "I've 7300 free". */
rule(
  '(?:ich hab(?:e)?|i have|ive got|i got|i own|i hold|ive|i already have|hab(?:e)?(?: ich)?|ich besitze|we have|wir haben)(?: (?:ja|schon|doch|already|eh|noch|da|still|like|about|so|etwa|grad|gerade|here|hier|got))* (?:[ND]\\d+|D\\d+)(?: (?:dollars?|usd))?(?: (?:frei(?:es geld)?|free(?: cash| money)?|available|left|uebrig|cash|verfuegbar|on my account|auf dem konto|in my account|im konto|to spend|to play with|zum spielen|uebrig))+',
  { k: 'have' },
);
rule(
  '(?:ich hab(?:e)?|i have|ive got|i own|i hold|ive|i already have|hab(?:e)?(?: ich)?|ich besitze)(?: (?:ja|schon|doch|already|eh|noch|da|still|like|about|so|etwa|grad|gerade|here|hier|got|some|a few|ein paar|paar))* (?:N\\d+ )?(?:a |an |einen |nen |ne )?M\\d+(?: (?:coins?|shares?|stueck|aktien|tokens?|long|short|position|trade|open|offen|drin))*(?= (?:[,.]|and|und|but|aber|so|also))',
  (hit) => ({ k: 'held', side: null, coin: coinIn(hit), sure: true }),
);
rule(
  '(?:ich hab(?:e)?|i have|ive got|i got|i already have|hab(?:e)?(?: ich)?|there is|da ist)(?: (?:ja|schon|doch|already|eh|noch|da|still|got))* (?:einen|nen|a|an|n) (?:long|short)(?: (?:offen|open|drin|there|da|already|schon|laufen|running))*',
  { k: 'skip' },
);
rule(
  '(?:double|triple|doppel|dreifach) ?(?:tops?|bottoms?|boden|dip|digits?)|head and shoulders|short squeeze|long squeeze|death cross|golden cross|bull run|bear market|bull market|long term|short term|langfristig|kurzfristig|long story short',
  { k: 'skip' },
);

// Where one came in is the entry.
rule(
  '(?:(?:at |to |auf |zu |bei )?(?:the )?(?:price |level )?)(?:(?:where|what|wo|was) (?:i|ich) (?:got|came|went|bought|paid|entered|opened|gekauft|eingestiegen|bezahlt|rein|reingekommen|reingegangen|drin)(?: (?:it|in|at|for|them|this|the|that|my|dafuer|rein|bin|hab(?:e)?|gekauft|eingestiegen|bezahlt|reingegangen|war))*|my (?:own )?(?:entry|buy in|buyin)(?: (?:price|point|level))?|mein(?:en|em)? (?:einstieg|einstand|kaufpreis|kaufkurs))',
  (hit) => (/^(?:auf|to|at|zu|bei) /.test(hit) ? `${hit.split(' ')[0]!} breakeven` : 'breakeven'),
);
rule(
  'close (?:call|to|enough|friends?|one|by|race|eye|second|family|game|shave)(?! (?:Z|M|S|C)\\d)|(?:almost|nearly|fast|beinah(?:e)?) (?:got |was |been )?(?:stopped out|liquidated|ausgestoppt|liquidiert)(?: (?:on|bei|with|mit) M\\d+)?',
  { k: 'skip' },
);
rule('egal(?: (?:wie viel|wieviel|was|wie))?|size egal|doesnt matter', { k: 'skip' });
// "… so it doesn't get liquidated": then it is money behind the trade that is meant.
rule(
  '(?:(?:so|damit|dass|that|before|bevor|nicht|because|weil|and|und|,) )+(?:(?:it|es|die|der|das|sie|i|ich|we|they|doesnt|dont|does|do|not|nicht|nich|mir|me|wont|cant|kein|keine) )*(?:get |gets |is |be |being |to be |zu werden )?(?:liquidated|liquidiert|liquidation|liqd|rekt)(?: (?:wird|werde|werden|wuerde|gets|risk|krieg|kriege|bekomme))*',
  { k: 'safe' },
);

// ---- fillers around a wake word: "ok google, buy apple"
rule(`(?:ok|okay|hey|hi|hallo) M\\d+(?= (?:buy|sell|please|,|short|long|close|kauf|kaufe|set|put|kannst))`, (hit, b, before, after) =>
  before.trim() === '' &&
  // "Okay google, long 200": that one is meant, where no other is named.
  / M\d/.test(after) &&
  /^(?:google|googel|alphabet)$/.test(b.taken.coins[coinIn(hit)!]?.said ?? '')
    ? { k: 'skip' }
    : null,
);

// ---- somebody takes it back
rule(
  '(?:never ?mind|nvm|on second thoughts? (?:no|dont|leave it)|forget (?:it|that|about it|the whole thing|what i said|everything i said|all that)|vergiss (?:es|das|es wieder|was ich gesagt hab(?:e)?)|scratch (?:that|all that|it|everything)|strike that|cancel that(?= (?:[,.!]|$))|lass (?:es|mal|es mal|es sein|es bleiben|stecken|gut sein)|lass mal(?: gut sein)?|vergisses|just kidding|jk|only joking|war (?:nur )?(?:ein )?(?:spass|witz|scherz)|leave it(?: be)?(?: alone)?|leave (?:it )?as is|dont bother|doch nicht|lieber nicht|lieber doch nicht|or not|oder (?:doch )?nicht|dont do it|dont do that|changed my mind|ueberlegs mir|hab(?:e)? es mir anders ueberlegt)',
  (hit, _b, _before, after) =>
    // "Vergiss es, kauf lieber eth": what follows is what counts. "Forget it, I'm gonna go eat": nothing does.
    ENDS(after) || /^ (?:please |bitte |[,.!] |haha |lol |sorry |thanks |danke |again |wieder )*$/.test(after)
      ? { k: 'gone' }
      : /^(?:egal|leave it|lass (?:mal|es)$|or not|jk)/.test(hit)
        ? { k: 'skip' }
        : { k: 'reset' },
);
rule('stop (?:that|it|this)(?=(?: [,.!])* *$)', (_h, _b, before) =>
  /(?:^|[,.] )$/.test(`${before} `.replace(/^ /, '')) && (/[MZS]\d/.test(before) || before.trim().split(' ').length > 2)
    ? { k: 'gone' }
    : null,
);
rule(
  `(?:(?:ach|oh|ah|aeh|aehm|uh|um|er|eh|hm|also|halt|hold on|wait|warte|stop|moment|sorry|shit|damn|mist|verdammt|crap|oops|ups|hoppla|quatsch|bloedsinn|,|\\.|-|aber|but|ne|nee|nein|no|nope|na|naa|noe) )*(?:no wait|wait no|no no|hang on(?: a (?:sec|second|minute|moment|tick))?|hold up|my bad|my mistake|oh god|god no|god|typo|wart(?: mal| kurz)?|halt mal|vertan|versprochen|vertippt|verschrieben|verlesen|doch eher|eher|correct that to|change that to|sorry i meant|nein nein|nee nee|actually no|no actually|no sorry|sorry no|ach was|och nee|ach quatsch|wait actually|actually wait|(?:na ,? ?)?(?:sagen|sag|sog|sogn) (?:wir|ma|mal|mer)(?= (?:mal |lieber |doch )*[NDCSX]\\d)|i mean|i meant|i ment|mean|ich mein(?:e|te|t)?|mein(?:e|te)? ich|meinte|or rather|make (?:that|it)|make it be|correction|korrektur|korrigiere|ach nee?|ach nein|ne warte|nee warte|nein warte|warte|wait|hold on|moment|sorry|quatsch|bloedsinn|falsch|wrong|nee|nein|no|nope|noe|naa|rather|better|besser|lieber|doch lieber|besser gesagt|vielmehr|sondern|beziehungsweise|bzw|instead|stattdessen|actually|eigentlich|mach (?:daraus|mal lieber|lieber)|sagen wir(?: mal)?(?: lieber)?|or no|oder nee|oder nein|oops|ups|hoppla|pardon|excuse me|entschuldigung|lets say|let us say|say|not that)(?: (?:,|\\.|no|nee?|nein|wait|warte|actually|i mean|i meant|make it|make that|sorry|lieber|doch|besser|ich meine?|ich meinte|meine ich|please|bitte|say|sagen wir|just|only|eher|rather|better|instead|dann|then|mach|moment|quatsch|natuerlich|of course))*`,
  (hit, _b, before, after) => {
    const bare = hit.replace(/(?: [.,!])+$/, '').trim();
    // "No, the 600 was for the car": nothing stands there yet that it could correct.
    if (
      /^(?:no|nope|nah|nein|nee|ne|na|noe)$/.test(bare) &&
      !/[MDNCXRSTFZ]\d/.test(before) &&
      (bare !== hit.trim() || /^ [,.]/.test(after))
    )
      return { k: 'skip' };
    // "No stop", "kein Ziel", "no more than": no correction.
    if (
      new RegExp(`^ (?:${EXITS}|leverage|hebel|limit|more|less|idea|risk|rush|loss|problem|mehr|way|reason|one|need|clue|point)\\b`).test(
        after,
      ) &&
      / no$|^no$/.test(` ${hit}`)
    )
      return null;
    // "At 1520, happy to wait": it is the order that waits.
    if (
      /^(?:wait|warte)(?: [.,!])*$/.test(hit.trim()) &&
      /(?:^| )(?:to|ill|i|ich|will|can|kann|und|and|then|dann|it|happily|gern|gerne|just|patiently) $/.test(`${before} `)
    )
      return { k: 'skip' };
    // "Close all of it. Hold on.": nothing comes after it, and so nothing is wanted.
    if (
      /^(?: (?:please|sorry|thanks|danke|bitte|mate|bro|man|haha|lol|mal|kurz|a (?:sec|second|minute|moment)|[,.!]))*$/.test(after) &&
      /(?:^| )(?:no|nope|wait|hold on|hang on|hold up|warte?|nein|nee|moment|quatsch|falsch|wrong|noe|halt mal)(?: (?:[,.!]|please|sorry|bitte|mal|a|sec|second|minute|moment))*$/.test(
        hit,
      ) &&
      (/[MNDCXRSFZ]\d/.test(before) || before.trim().split(' ').length > 2)
    )
      return { k: 'gone' };
    if (
      /^(?:say|lets say|let us say|sagen wir(?: mal)?|better|besser|instead|stattdessen|actually|eigentlich|lieber|rather|mean|hang on|hold up|god|oh god|wart|wart mal|wart kurz|halt mal|eher|my bad|my mistake|typo|wait|warte|moment|sorry|hold on|stop|halt)$/.test(
        bare,
      ) &&
      !/[MDNCXRSTFZ]\d/.test(before)
    )
      return { k: 'skip' };
    if (/^(?:say|lets say|sagen wir(?: mal)?)$/.test(hit.trim())) return { k: 'skip' };
    // "Cancel that bid and put in 500 at 46k instead."
    if (
      /^(?:instead|stattdessen)$/.test(bare) &&
      /(?:^| )(?:leg|lege|pack|mach|mache|kauf|kaufe|setz|setze|nimm|put|buy|place|make|do|get|go|stell|gib|hol|take)(?: (?:in|me|mir|mal|bitte))*$/.test(
        before,
      )
    )
      return { k: 'skip' };
    if (/^(?:better|besser|rather|lieber|instead|stattdessen|actually|eigentlich|please|sorry)$/.test(bare) && !/[MDNCXRSF]\d/.test(after))
      return { k: 'skip' };
    // "Bei Bitcoin doch lieber den Stopp auf 48,000": nothing stands there yet that it could correct.
    if (/^(?:better|besser|rather|lieber|doch lieber|eher|doch eher)$/.test(bare) && !/[DNCXRSTFZ]\d/.test(before)) return { k: 'skip' };
    return { k: 'fix' };
  },
);

rule(
  '(?:(?:the|das|den|die|for|fuer|with|mit) )*(?:same|gleiche[nrs]?|selbe[nrs]?|dasselbe|equal|genauso|genau so|ebenso)(?: (?:again|amount|size|much|money|viel|betrag|summe|menge|thing|nochmal|noch mal))*(?= (?:(?:in|on|of|into|for|with|to|bei|auf|fuer|von|and|again|noch) )+(?:(?:the|den|die|das|a|some) )*M\\d)|(?:gleich|genauso|ebenso|genau so) viel|nochmal so viel|the same (?:amount|size)',
  { k: 'again' },
);
rule(
  '(?:such (?:du |dir |ihr )?(?:mal |was |einen? |was gutes )*aus|you (?:pick|choose|decide)(?: (?:one|it|for me|which))*|your (?:pick|choice|call)|surprise me|ueberrasch mich|entscheide? du|dealers choice|irgendwas|irgendein(?:en|e)?(?: (?:coin|aktie))?|whatever you (?:like|think|want|recommend)|something (?:good|nice|safe|fun|hot))',
  { k: 'cant', what: 'vague' },
);
// "The same as last time", before "last time" is a story.
rule(
  '(?:the )?same (?:as|again|thing|trade|order)(?: (?:as )?(?:last time|yesterday|before|always|usual|the last one|last week|the other day))*|(?:das )?(?:gleiche|selbe|dasselbe|gleiches)(?: (?:wie|nochmal))?(?: (?:letztes mal|gestern|immer|vorhin|beim letzten mal|neulich|vorher|sonst))*|wie (?:gestern|letztes mal|immer|beim letzten mal|vorhin|neulich)|like (?:yesterday|last time|always|before|usual)|the usual|das uebliche|run it back|repeat (?:that|it|the last (?:one|trade|order)|my last (?:one|trade|order))|last trade again|nochmal das gleiche',
  { k: 'cant', what: 'last' },
);

// ---- what is no wish: questions, stories, what others do, and what somebody doesn't want
rule(
  '(?:why not|what the (?:hell|heck|fuck|f)|was solls|who cares|warum nicht|wieso nicht|what do i know|whatever happens|no matter what|egal was|why the hell not|was auch immer|ob nicht|not sure how much|idk how much|not that much|not much|nicht viel|know what|you know what|weisst du was|weisste was|guess what|what a (?:day|week|night|mess|dip|move))(?: ,)?',
  { k: 'skip' },
);
const SOFT =
  'is (?:it )?(?:possible|allowed) (?:to|that i|for me to)|would it be possible (?:to|for me to)|(?:can|could|may|might) i(?: (?:also|just|maybe|please|even|still))*|(?:kann|koennte|koennt|darf|duerfte) ich(?: (?:auch|mal|bitte|vielleicht|noch|hier|eigentlich|dann))*|(?:ist es|ist das|waere es|waers) moeglich|geht (?:das|es) dass ich|am i able to|is there a way to|gibts die moeglichkeit';
const ASK = [
  'what if',
  'what (?:happens|would happen|will happen)(?: (?:if|when|to|with))?',
  '(?:what|how|why|where|who|which|whats|hows|whos|wheres|whys)(?: (?:s|is|are|was|were|do|does|did|will|would|should|could|can|much|many|big|high|long(?= (?:do|does|is|have|has|will|did|until|till))|far|often|about|have|has|had|coins?|one|ones|time|fees?|else|kind|type|the|my|your|its|it|you|happened|leverage|exactly))+',
  '(?:when|where) (?:should|is|are|does|do|will|did|would|can)',
  '(?:(?:at|for|in|by|with|on|from|to|zu|bei|um|mit|fuer|von|auf|ab|seit|since) )?(?:what|which|whose|how|welche[nrms]?|wieviel) (?:[a-z]+ ){0,2}(?:did|do|does|is|are|was|were|would|will|should|can|could|have|has|hab(?:e)?|ist|sind|war|hat|soll|wuerde|kann|muss)(?: (?:i|you|it|we|my|the|that|this|ich|du|es|das|die|der|mein\\w*))?',
  '(?:why|how|what|who|where|when)(?:d|ll|re|ve)',
  '(?:does|do|did|is|are|was|were|will|would|has|have|am|wird|ist|kann|muss|bin|hab|habe|hat|bekomm|bekomme|krieg|kriege|zahl|zahle|verlier|verliere) (?:it|that|this|they|these|those|there|i|we|he|she|es|das|ich|er|sie|man|die|der|mein\\w*|my|the)(?= [^.!?]*\\?)',
  '(?:should|shall|shouldnt|would|wouldnt|could you explain|do|does|did|am|has|have) (?:i|ich|wir|we|you guys|anyone|anybody|someone|he|she|they|it|the|my|this|that|M\\d+)(?! (?:like|love|please|kindly|(?:be so )?(?:kind|good)|want|need))',
  '(?:do|dont|did|didnt|would|have|havent|are|arent|can) (?:you|u|ya)(?: (?:not|even|really|also|guys|actually))* (?:think|reckon|believe|know|recommend|suggest|hear|heard|see|seen|say|explain|tell|remember|mean|own|have|hold|holding|agree|ever)',
  '(?:did|have|had|hadnt|didnt|havent) (?:you|u|ya|it|that|they|we|he|she|the|my)(?! (?:a|got|another) )',
  '(?:is|ist|are|sind|was|wars|would|waere|waeren) [XNDCS]\\d+(?= .*(?:too|zu|much|viel|enough|genug|okay|ok|good|gut|risky|riskant|high|hoch|low|sinnvoll|safe|sicher|normal|crazy|viele|wenig))',
  '(?:wurde|wurden|hats|hat|ging|ist|sind)(?: (?:das|es|er|sie|der|die|mein\\w*|M\\d+|order|trade|stop|long|short|schon|denn|jetzt|eigentlich|bei|auf|den|vorhin))+ (?:geklappt|funktioniert|gezogen|ausgeloest|durchgegangen|verkauft worden|geschlossen worden|ausgefuehrt|raus|durch|zu)(?= (?:\\?|$))',
  '(?:is|isnt|are|arent|was|wasnt|were) (?:it|this|that|there|now|he|she|they|we|M\\d+|the|my|everyone|anyone|your?|crypto|trading|shorting|buying|selling|longing|a|an)',
  'is possible to',
  '(?:if|when) (?:i|we) (?:had|would|wouldve|could|were|was|have to|only|did|hadnt|didnt)(?: (?:have|just|only))*',
  'if only|if id|had i|i wish|wish (?:i|id)|imagine|suppose|supposing|hypothetically|theoretically|in theory|lets assume|assuming',
  'i (?:(?:would|must)(?: (?:have|ve|of|never))+|(?:could|should|might|shouldve|wouldve|couldve)(?: (?:have|ve|of|probably|maybe|really|also|just|never))*)(?= (?:have|be|buy|buying|sell|cancel|flip|add|trim|reduce|exit|dump|cut|double|long|short|close|put|think|consider|never|bought|sold|longed|shorted|gone|invest|wait)(?: |$))',
  '(?:wuerdest|taetst|taetest|taets|sollt|soll|wuerd|wuerden|hast|habt|magst|kaufst|verkaufst) (?:du|ihr|sie)(?= [^.!]*\\?)',
  'an (?:meiner|deiner|ihrer) stelle?|in (?:my|your) (?:place|shoes|position)|if you were me',
  'if i (?:say|said|type|typed|tell|told|enter|press|click|place|cancel|move|change|set|buy|sell|bought|sold|short|shorted|long|longed|close|closed|put|get|got|go|went|use|used|hold|held|open|opened|invest|invested|do|did|add|lose|lost|keep|kept)',
  '(?:maybe|perhaps) (?:i|we|its|it is|its time)(?: (?:should|could|can|will|might|ll|would|better))*',
  '(?:im |i am |i was |was |been |just |i keep |ive been |i have been )*(?:thinking|considering|tempted|debating|contemplating|wondering|dreaming|toying|planning|hoping)(?: (?:about|of|if|whether|maybe|to|that|on|with))*',
  '(?:i )?(?:wonder|dream|doubt|consider)(?: (?:if|whether|about|of|what))*',
  '(?:im |i am )?(?:not sure|unsure|undecided|torn|scared|afraid)(?: (?:if|whether|about|to|i))*',
  'one of these days|someday|some day|when i (?:am|get|grow|have|win|retire)',
  '(?:please |bitte |can you |could you |kannst du |koennen sie |kann )*(?:mir |ma |mal |das |jemand |eener |einer |wer |me )*(?:explain|erklaer(?:e|en|t|st|s)?|teach|describe)(?: me| mir)?',
  '(?:do|does) (?:anyone|anybody|someone|you)',
  'was (?:waere|waer|waers|wuerde|wuerd|passiert|passierte|geschieht|ist|sind|war|heisst|bedeutet|meinst|meint|haeltst|haltet|denkst|glaubst|kostet|kosten|macht|machen|bringt|soll|sollte|sagst|hat|haette|koennte|kann|genau|fuer|muss|geht|laeuft|steht)(?: (?:wenn|denn|du|ihr|ich|eigentlich|das|der|die|es|ein|eine|passieren))*',
  'wie (?:viel|viele|hoch|gross|stehen|laufen|gehen|performen|geht|gehts|funktioniert|funktionierts|steht|stehts|laeuft|laeufts|kann|koennte|macht|mach|lange|lang(?= )|oft|weit|sieht|siehts|schaut|schauts|ist|sind|war|teuer|sicher|schnell|waere|waers|entwickelt|berechnet|wird|kommt|heisst|schlimm|gut|du|ich)(?: (?:denn|eigentlich|das|des|mit|ich|man|der|die|es))*',
  '(?:wieviel|wieviele|wieso|warum|weshalb|weswegen|wozu|woher|wohin|wer|wem|wessen)(?: (?:denn|eigentlich|ist|hat|sind|geld|haben))*',
  'wo (?:ist|sind|kann|steht|stehen|finde|seh|sehe|liegt|finds|krieg|gibt)',
  'wann (?:soll|sollte|ist|kommt|kommen|kann|macht|geht|wird|oeffnet|schliesst|war|lohnt)',
  'welche[nrsm]?(?: (?:coin|coins|aktie|aktien|trade|trades|position|positionen|davon|ist|sind|soll|waere|wuerdest|hebel|gebuehren))*',
  '(?:soll|sollte|sollt|muss|muesste|sollten|sollen|duerfte|haette|haett|waere|waer|wuerde|wuerd|kaufe?|habe?) (?:ich|wir|man|mans)(?! (?:gern|gerne|bitte|lieber gern|liebend gern))(?: (?:mal|jetzt|lieber|vielleicht|noch|besser|das|denn|eigentlich|mir))*(?<!(?:kauf|kaufe|hab|habe)(?: (?:mal|jetzt|lieber|noch|besser|das|mir|ich|wir))*)',
  '(?:kann|darf|sollte|soll|muss) man',
  '(?:lohnt|rentiert|lohnts) (?:sich|es sich|das|sichs)?|macht (?:es|das) sinn|ist (?:es|das|jetzt|M\\d+|der|die|ein|eine|heute|da|mein|meine|grad|gerade|noch|schon)(?: (?:zu|schon|noch|jetzt|gerade|ein|eine|guter|gute|denn))*|sind (?:die|meine|das|wir|M\\d+)',
  '(?:meinst|glaubst|denkst|findest|weisst|kennst|hast|hoerst|siehst|haeltst|bist|wuerdest) du|(?:meint|glaubt|denkt|findet|wisst|kennt|habt) ihr|(?:meinen|glauben|denken|wissen|haben) sie',
  'wenn ich (?=(?:[a-zMDNCSF\\d,]+ ){0,14}(?:haette|haett|waere|waer|wuerde|wuerd|koennte|kaufen wuerde|gekauft|verkaufe|kaufe?|verkaufen|short|long|shorte|longe|gehe?|nehme?|schliesse|halte|mache?|stecke?)\\b)',
  '(?:ich )?(?:wuenschte|wuensche|traeume?|frage?|frag) (?:ich |mich |mir |davon )*(?:waere|haette|ob|dass|wie|was|wer|warum)?',
  '(?:angenommen|stell dir vor|theoretisch|hypothetisch|nur mal angenommen|mal angenommen|gesetzt den fall|rein theoretisch)',
  'ich (?:ueberleg(?:e)?|zoeger(?:e)?|denk(?:e)? (?:darueber|drueber|grad drueber|gerade darueber|dran|daran)|weiss nicht|bin (?:mir )?(?:nicht sicher|unsicher|am ueberlegen|am zweifeln)|trau mich|hab(?:e)? angst)(?: (?:nach|ob|grad|gerade|mir|noch|ernsthaft|schon|ich|zu))*',
  '(?:ich )?(?:glaub(?:e)?|denk(?:e)?|finde?|mein(?:e)?)(?: ich)? (?:ich|wir) (?:sollte|sollten|muss|muesste|koennte|verkaufe?|kaufe?|warte)',
  '(?:vielleicht|evtl|eventuell|womoeglich) (?:sollte|soll|kaufe?|verkaufe?|muss|koennte|mach|geh|waere?|steig|hol)(?: ich| wir)?',
  'ich (?:sollte|muesste|koennte|wuerde?|haette?|wollte)(?: (?:ja|eigentlich|vielleicht|ma|mal|echt|wirklich|auch|so gern|schon|nur|mir|noch|endlich|mich))*(?! ?(?:gern|gerne|bitte|liebend gern|M\\d+ kaufen))(?= )(?!(?: [a-zMDNCSF\\d,]+){0,12} (?:gern|gerne|kaufen und|bitte)\\b)',
];
rule(
  `(?:(?:and|und|but|aber|so|also|ok|okay|hey|na|ja|btw|uebrigens|sag mal|sag|mal|bro|bruder|wait|warte|hm|hmm|by the way|quick question|kurze frage|frage|question|,) )*(?:${SOFT})`,
  { k: 'idle', over: 'sentence', soft: true },
);
rule(`(?:${ASK.join('|')})`, (hit, b, before, after) => {
  // "Deswegen würd ich den long gern halbieren": a polite wish.
  if (/^(?:wuerde?|haette?|sollte)/.test(hit) && /^(?: \S+){0,7} (?:gern|gerne)\b/.test(after) && !/ (?:wenn|if) /.test(after)) return null;
  const start =
    /(?:^|[,.] |(?:and|und|but|aber|so|also|ok|okay|hey|na|ja|btw|mal|bro|bruder|wait|warte|hm|hmm|way|question|frage|lol|yo|now|then|dann|mate|alter|digga|sag|ey|oh|ah|uebrigens|eigentlich|well|right|because|weil|denn|sure|if|me|mir|you|du|ich|i|Z\d+) )$/.test(
      `${before} `.replace(/^ /, ''),
    );
  // "Is", "was", "wie" and "ist" ask only where a clause begins. "Buy whatever …" says something else.
  if (
    !start &&
    /^(?:is|are|was|were|did|do|does|has|have|am|would|should|shall|if|ist|sind|wie|when|where|who|which|what|how|soll|muss|habe?|kaufe?|welche|kann|darf)/.test(
      hit,
    )
  )
    return null;
  // "What the …", "whats left of it" with a verb in front of it.
  void b;
  void after;
  return { k: 'idle', over: 'sentence', ask: true };
});
const KIN =
  '(?:friend|mate|buddy|pal|bro|brother|bruv|cousin|sister|mum|mom|mother|dad|father|wife|husband|missus|girlfriend|boyfriend|gf|bf|partner|ex|boss|coworker|colleague|neighbou?r|roommate|flatmate|uncle|aunt|auntie|nephew|niece|grandson|granddaughter|grandkids?|grandma|grandpa|gran|son|daughter|kid|kids|barber|uber driver|driver|doctor|teacher|trainer|broker|bank|banker|landlord|dentist|hairdresser|accountant|advisor|adviser|guy|dude|lads?|boys|friends|mates|family|in laws?|father in law|mother in law|brother in law|sister in law|kumpel|freund|freundin|freunde|bruder|schwester|cousine|schwager|schwaegerin|mutter|mama|vater|papa|frau|mann|chef|chefin|kollege|kollegin|kollegen|nachbar|nachbarin|mitbewohner|mitbewohnerin|onkel|tante|neffe|nichte|enkel|enkelin|enkerl|oma|opa|sohn|tochter|kinder|friseur|fahrer|arzt|lehrer|trainer|berater|bankberater|vermieter|zahnarzt|steuerberater|typ|dude|jungs|spezi|hawara|students?|pupils?|clients?|customers?|patients?|colleagues|coworkers|neighbou?rs|cousins|uncles|aunts|brothers|sisters|parents|eltern|mums|dads|teammates?|housemates?|flatmates|roommates|lecturer|professor|prof|tutor|coach|priest|pastor|plumber|gardener|nurse|postman|bartender|barista|waiter|schueler|studenten|kunden|patienten|kollegin|geschwister|trainerin|tutorin|fahrgast|fahrgaeste|schwoger|schwogerin|bua|bub|oide|gast|gaeste|kundin|kunde|studentin|schuelerin|azubi|lehrling|mieter|gastgeber|passagier|passenger|guest|tenant|landlady|plumbers?|electrician|chief|manager|supervisor|colleague|classmates?|schwiegervater|schwiegermutter|schwiegersohn)';
/** "Keeps telling me to buy gold", "hat mir geraten": somebody else's wish. */
rule(
  '(?:(?:who|that|always|constantly|still|just|has|have|had|is|was|are|were|been|also|immer|dauernd|staendig|hat|haben) )*(?:(?:keeps?|kept|keep|is|was|are|were|been|stop|stopped|started|always|constantly) (?:on )?(?:telling|asking|begging|nagging|urging|advising|reminding|persuading|pushing|pestering|bugging|convincing|texting|messaging|calling|harassing) (?:me|us)|(?:tells|told|asked|asks|advised|advises|recommended|recommends|suggested|suggests|convinced|persuaded|warned|warns|begged|urged|expects|expected|swears|reckons|insists|insisted|wants|wanted|made) (?:me|us|him|her|them|that|everyone|people|i|we|its|it|on)|(?:raet|riet|empfiehlt|empfahl|draengt|draengte|bittet|ueberredet|nervt|nervte|schwoert|behauptet|erzaehlt|erzaehlte|schrieb|schreibt|fragt|fragte|meint|meinte|sagt|sagte|findet|fand|glaubt|glaubte)(?: (?:mir|mich|uns|dass|immer|dauernd|staendig|ja|staendig|er|sie|ich|man|wir|die|der|das|ihm|ihr))+|(?:hat|haben|hatte)(?: (?:mir|mich|uns|ma|grad|gerade|gestern|neulich|vorhin|erst|heute|wer|jemand|einer))+ (?:erzaehlt|gesagt|gemeint|geraten|empfohlen|geschrieben|gefragt|vorgeschlagen)|(?:hat|haben|hatte|hatten|haett|haette)(?: (?!(?:ich|i|du)\\b)[^ ,.]+){0,6} (?:gekauft|kauft|verkauft|gemacht|geshortet|gelongt|investiert|verloren|gewonnen|gesteckt|verdient|verzockt)(?= (?:[,.]|und|$))|(?:mir|mich|uns) (?:geraten|empfohlen|gesagt|erzaehlt|ueberredet|geschrieben|gefragt))',
  (hit, _b, before) =>
    /genug (?:gemacht|verdient)$/.test(hit) ||
    (/nerv(?:t|te|en)?\b/.test(hit) && /(?:^| )(?:trade|position|coin|ding|das|es|markt|kurs|[MZ]\d+) $/.test(`${before} `)) ||
    /^(?:that|its|it)$/.test(hit) ||
    /(?:^| )(?:i|ich|we|wir) $/.test(`${before} `)
      ? null
      : { k: 'idle', over: 'sentence' },
);
/** Somebody else does it, says it or wants it. */
rule(
  `(?:(?:my|mein(?:e[nmr]?)?|our|unser(?:e)?|the|der|die|das|some|a|an|ein(?:e)?|this|that|dieser|old|best|good|bester|beste|alter|late|little|kleiner|kleine|own|other) )+${KIN}(?: (?:down the pub|from work|at work|vom bau|von der arbeit|he|she|der|die|im|am|aus|in|at|der bekloppte|(?:named|called) \\w+))*|(?:everyone|everybody|every ?body|people|some guy|somebody|someone|nobody|no one|this guy|that guy|analysts|traders|investors|experts|whales|insiders|twitter|x|reddit|tiktok|youtube|a youtuber|the news|the market|the government|the fed|blackrock|elon|elon musk|musk|warren buffett|buffett|cathie wood|saylor|jemand|irgendwer|irgendjemand|alle leute|die leute|leute|jeder|keiner|niemand|analysten|experten|anleger|investoren|die nachrichten|die presse|das internet|die fed|die ezb|ein youtuber|der eine youtuber|der youtuber|(?:der|die) (?:typ|typen|tante|kerl)|frau \\w+|herr \\w+)`,
  (hit, _b, before, after) => {
    // "For my friend", "wie mein Kumpel": not who does it. "Hey mate", "bro": who is spoken to.
    if (
      /(?:^| )(?:for|fuer|from|von|to|with|mit|like|wie|than|als|at|bei|on|auf|of|zu|gegen|against|an|because of|wegen|thanks to|dank|M\d+) $/.test(
        `${before} `,
      ) &&
      !/(?:looks?|seems?|feels?|sounds?) like $/.test(`${before} `)
    )
      return { k: 'skip' };
    // "Mein Kumpel meint, ich soll …": what follows is still his.
    if (
      /^ (?:[a-z]+ ){0,3}(?:meint|meinte|sagt|sagte|says|said|saying|thinks|reckons|told|tells|telling|keeps|wants|will|findet|glaubt|raet|recommends|suggested|suggests|empfiehlt|hat gesagt|hat gemeint)\b/.test(
        after,
      )
    )
      return { k: 'idle', over: 'sentence' };
    if (/^(?:the market)$/.test(hit) && !/^ (?:is|was|has|looks|will|crash|dumps|pumps)/.test(after)) return null;
    if (/^x$/.test(hit)) return null;
    return { k: 'idle', over: 'clause' };
  },
);
rule(
  '(?:he|she|they|hes|shes|theyre|theyve|he is|she is|er|der|die|sie)(?= (?:[a-z]+ ){0,2}(?:says|said|sagt|meint|meinte|sagte|bought|buys|sold|sells|thinks|reckons|keeps|kept|wants|told|tells|made|lost|got|has|had|did|does|is|was|are|were|went|goes|put|puts|holds|owns|shorted|longed|hat|haben|kauft|verkauft|macht|glaubt|will|wollte|spinnt|war|ist|sind|geht|ging|investiert|steckt|redet|erzaehlt|shortet|longt|(?:now |just |also |even )?(?!(?:being|going up|going down)\\b)[a-z]{2,}ing)\\b)',
  (hit, _b, before) =>
    // "Die ist rot": the trade itself, and only a remark.
    /^(?:er|der|die|sie)$/.test(hit) && !/(?:^|[,.] |und |dass |weil |aber )$/.test(`${before} `.replace(/^ /, ''))
      ? null
      : { k: 'idle', over: 'clause' },
);
rule(
  '(?:they|he|she|everyone|everybody|people|you guys|leute|alle|die|er|sie|you|ihr)(?: [a-z]+){0,2} (?:want|wants|wanted|tell|told|asked|ask|expect|need|needs|wollen|will|wollten|sagen|meinen)(?: (?:that|dass|,))* (?:me|i|ich|mich)(?: (?:to|should|soll|sollte))?',
  { k: 'idle', over: 'sentence' },
);
// "I am long btc": what they have.
rule(
  '(?:i am|im|we are|were|ich bin|bin|bin ich)(?: (?:already|currently|still|now|schon|gerade|noch|aktuell|grad|sitting|heavily))* (long|short)(?: (?:on|in|auf|bei|mit|the|a|von))* (M\\d+)|(?:i am|im|ich bin|bin)(?: (?:already|currently|still|now|schon|gerade|noch|aktuell|grad))+ (?:in|bei|auf|mit)?(?: ?(?:the|a|einem?))* ?(?:M\\d+) (long|short)',
  (hit, _b, before) =>
    /(?:^| )(?:if|when|wenn|until|bis) $/.test(`${before} `)
      ? null
      : { k: 'held', side: /long/.test(hit) ? 'long' : 'short', coin: coinIn(hit), sure: true },
);
// What is done already.
rule(
  '(?:(?:i|we|ive|ich|wir|id|youve|you) )(?:(?:have|had|just|already|also|only|even|finally|actually|recently|literally|once|never|did|havent|hadnt|didnt|stupidly|accidentally|basically|really|then|got) )*(?:bought|sold|closed|opened|shorted|longed|invested|lost|made|put(?= (?:[a-zNDSC\\d]+ ){1,8}(?:last|yesterday|ago|earlier|this morning|back then|and lost|and now))|missed|held|gained|aped|dumped|doubled|exited|got (?:liquidated|rekt|stopped|out|in|into)|went|was|were|lost|been|saw|read|heard|watched|dreamt|dreamed)',
  { k: 'idle', over: 'clause' },
);
rule(
  '(?:last (?:year|month|week|night|time|summer|winter|spring|christmas)|yesterday|the other day|(?:\\w+ )?(?:years?|months?|weeks?|days?|hours?) ago|T\\d+ ago|a (?:year|month|week|while|few days) ago|back (?:then|in the day|in N\\d+)|in N\\d+(?= $)|gestern|vorgestern|letzte[nrsm]? (?:jahr|woche|monat|nacht|mal|sommer|winter|weihnachten|tage)|damals|frueher|vor (?:einem|einer|T\\d+|langer|kurzem|jahren|monaten|wochen|tagen|N\\d+)(?: (?:jahr|jahren|monat|monaten|woche|wochen|tagen|tag|zeit|stunden|stunde))?|neulich|vorhin|heute (?:morgen|frueh)|heut (?:morgen|frueh|nacht)|this morning|earlier today|heute nacht|letztens)',
  { k: 'idle', over: 'clause' },
);
// "Not paying sixty for sol, …": which market, and no price.
rule(
  '(?:(?:im|i am|i|we|were|ich|wir|definitely|sicher|bestimmt) )*(?:not|never|wont|nicht|aint|refuse to|no way im|cant)(?: (?:gonna|going to|be|want to|willing to))* (?:pay|paying|spend|spending|buy|buying|zahl|zahle|zahlen|bezahle|bezahlen|kauf|kaufe|kaufen)(?: (?:it|that|for|at|fuer|zu|bei|M\\d+))* [ND]\\d+(?: (?:for|fuer|on|auf) (?:a |an |one |ein(?:en)? )?M\\d+)?(?= [,.]| und | and )',
  (hit) => (/more|mehr/.test(hit) ? null : { k: 'talk', coin: coinIn(hit) }),
);
rule(
  '[ND]\\d+(?: (?:ist|is|sind|are))?(?: (?:mir|uns|mich))? (?:zahl|zahle|bezahl|bezahle|geb|gebe) ich (?:nicht|nie)(?: (?:fuer|for) (?:einen? )?M\\d+)?',
  (hit) => ({ k: 'talk', coin: coinIn(hit) }),
);
rule(
  '(?:(?:i|we|ich) )?(?:(?:have|ive|had|hab(?:e)?|am) )?(?:never|noch nie|nie) (?:done|tried|used|bought|traded|invested|had|owned|really|gemacht|gekauft|gehandelt|sowas|so was|so etwas|etwas|was)(?: (?:anything|something|like|this|that|it|before|sowas|so|was|davor|vorher|gemacht|gekauft|gehandelt|a|coin|crypto|stocks|in|my|life|meinem|leben|of|sort|ever|zuvor))*',
  { k: 'skip' },
);
// What they don't want.
const NOT_VERB =
  '(?:buy|buying|sell|selling|close|closing|short|shorting|long|longing|touch|open|opening|do|get|getting|put|add|trade|want|want to|go|going|cancel|move|risk|exit|dump|invest|kaufen|kaufe?|verkaufen|verkaufe?|schliessen|schliesse?|shorten|zumachen|anfassen|mach|machen|traden|nachkaufen|einsteigen|aussteigen|handeln|investieren)';
rule(
  `(?:(?:i|we|you|ich|wir|please|bitte|just|and|but|und|aber|,|also|so|im|definitely|absolutely|really|still|am) )*(?:dont|do not|not|never|wont|will not|wouldnt|cant|cannot|didnt|shouldnt|no way|not gonna|not going to|rather not|refuse to|without|no longer|not yet|aint|nicht|niemals|nie|nie wieder|nie mehr|lieber nicht|auf keinen fall|bloss nicht|ja nicht|noch nicht|nicht mehr|hoer auf|stop)(?: (?:want|wanna|to|going|gonna|have|need|even|ever|yet|just|really|be|wieder|mehr|jetzt|heute|gleich|noch|zu|das|den|die|it|anything|was|etwas|nochmal|again|ich|i|will|moechte|werde))* ${NOT_VERB}(?: (?:to|zu))?(?: ${NOT_VERB})?`,
  (hit, b, _before, after) => {
    // "Close all of it but don't touch btc" leaves that one out.
    if (b.marks.some((m) => m.k === 'which') && /^ (?:(?:the|my|den|die|das|der|mein\w*) )*M\d+/.test(after)) return ' ausser ';
    // "Don't risk more than", "don't let me lose": what follows says how much.
    if (hit.endsWith(' risk') && /^ (?:more|over|mehr)/.test(after)) return null;
    return { k: 'idle', over: 'clause', no: true };
  },
);
rule(
  `(?:lieber|better|heute|today|jetzt|erstmal|erst mal) (?:gar |mal |lieber )*(?:nichts|nix|nothing)(?: (?:machen|kaufen|tun|mehr))?|(?:gar nichts|nothing at all|do nothing|nix machen|nichts machen|nichts tun|leave everything|lass(?:e|t|en)?(?: (?:einfach|bitte|mal|ich))* (?:alles|sie|ihn|es|das|den|die)(?: (?:einfach|so|alles))* (?:laufen|stehen|liegen|wie es ist|so wie es ist)(?: wie (?:es|er|sie) ist)?|abwarten|wait and see|wait for now|ka lust|kein(?:e)? (?:lust|bock)|not a chance|no chance|keine chance|kommt nicht in frage|on hold|das lass i(?:ch)?|lass i(?:ch)? bleib(?:a|en)|kein revenge trading|no revenge trading)`,
  (hit, _b, before) => (/^(?:leave everything|lass)/.test(hit) && / M\d+ /.test(before) ? null : { k: 'idle', over: 'clause' }),
);

// ---- what one order here can't do
rule('(?:isolated|isoliert\\w*|isolierte\\w*|cross)(?: (?:margin|mode|marge|modus))?', (_h, _b, before) =>
  /(?:^| )(?:death|golden|prices?|to|it|should|dont) $/.test(`${before} `) ? null : { k: 'cant', what: 'mode' },
);
rule('post only|reduce only|fill or kill|immediate or cancel|good (?:til|till|until) (?:cancelled|canceled|cancel)|ioc|gtc|fok|iceberg', {
  k: 'odd',
});
rule(
  '(?:before|after|until|bis|vor|nach|bei|on|during|waehrend|ab)(?: (?:the|der|dem|den|die|das|next|naechsten?|naechster|todays|heutigen))* (?:cpi|fomc|fed|ezb|ecb|nfp|ppi|gdp|print|decision|entscheidung|zahlen|quartalszahlen|earnings|news|meeting|announcement|rate cut|zinsentscheid|zinsentscheidung|halving|open|opening bell|closing bell|boersenschluss|boerseneroeffnung|unlock|launch|event|weekend|wochenende|election|wahl|data|jobs report)(?: (?:print|data|decision|numbers|meeting|release|report|today|tomorrow|heute|morgen|ist|is))*',
  { k: 'cant', what: 'later' },
);
rule(
  '(?:the |my |same (?:as|size as|amount as) )?(?:yesterdays|last weeks|gestrige[nrsm]?)(?: (?:trade|position|one|order|size|amount|trades|positions|btc|setup))*|(?:the )?same (?:size|amount|stop|price) as (?:yesterday|last time|last week)',
  { k: 'cant', what: 'last' },
);
rule(
  `trailing(?= (?:stop|stoploss|sl))|trail(?= (?:stop|stoploss|sl))|nachziehenden?(?= stop)|mitlaufenden?(?= stop)`,
  (_h, _b, _before, after) =>
    /^ (?:stop|stoploss|sl)(?: [a-zM\d]+){0,8} (?:[ND]\d)/.test(after) ? { k: 'skip' } : { k: 'cant', what: 'trail' },
);
rule(
  '(?:every|each|jede[nrsm]?|alle) (?:single |other |zweite[nrsm]? )?(?:day|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|evening|hour|payday|year|tag|woche|monat|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|morgen|abend|stunde|jahr|T\\d+)|daily|weekly|monthly|hourly|taeglich|woechentlich|monatlich|stuendlich|regelmaessig|recurring|sparplan|twap|on repeat|auto invest|once a (?:day|week|month)|einmal (?:pro|die|im|am) (?:tag|woche|monat)|jeden (?:ersten|letzten) \\w+',
  { k: 'cant', what: 'repeat' },
);
rule(
  '(?:tomorrow|tmrw|tmr|tonight|later|spaeter|uebermorgen|next (?:week|month|year|monday|tuesday|wednesday|thursday|friday|weekend|time)|this (?:evening|afternoon|weekend)|naechste[nrsm]? (?:woche|monat|jahr|mal|tag|montag|dienstag|mittwoch|donnerstag|freitag|wochenende)|heute (?:abend|nacht|nachmittag)|morgen(?! long| zusammen| allerseits)(?: (?:frueh|abend|mittag|nachmittag))?|am (?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|wochenende|abend|monatsende)|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|the weekend)|(?:at|um|bis|by|gegen|before|after|nach|in|within|innerhalb) (?:the |the next |die naechsten |den naechsten |der naechsten |about |ca |etwa )*T\\d+(?! (?:shift|chart|candle|low|high|ago|kerze|schicht|tief|hoch))|at (?:the )?(?:open|close|bell|midnight|noon)(?! (?:price|above|below))|at midnight|um mitternacht|zum (?:monatsende|wochenende|handelsschluss)|end of (?:the )?(?:day|week|month|year)|eod|eow|in the morning|in an hour|in einer stunde|in a (?:bit|while|minute|sec|second|few)|gleich nachher|nachher|when i wake up|wenn ich aufwache|irgendwann|someday|some day|one day|eines tages|eventually|over the weekend|uebers wochenende)',
  { k: 'cant', what: 'later' },
);

// ---- "tell me when …"
// "3 eth alerts": how many of them is no price.
rule('N\\d+(?= (?:M\\d+ )?(?:price )?(?:alerts|alarme|alarms|notifications)(?: |$))', { k: 'skip' });
rule(
  '(?:(?:please|bitte|can you|could you|kannst du|just|und|and|then|dann|,) )*(?:(?:tell|alert|notify|ping|warn|remind|wake|text|call|buzz|message|nudge|inform|update|flag|ring|beep|poke|signal|email|mail|dm|page|phone|holler at|shout at) (?:me|us|my phone|my mobile|the phone|my watch)(?: (?:know|up|please|again|a (?:shout|message|bell|ring|buzz|text|call|ping|nudge|heads up|heads|notification|sign|signal|warning|holler|poke|line|note|beep|tap)|an (?:alert|alarm|update)|something))*|give (?:me|us|my phone) (?:a |an )?(?:quick |little )?(?:shout|message|bell|ring|buzz|text|call|ping|nudge|heads up|heads|notification|sign|signal|warning|holler|poke|line|note|beep|tap|alert|alarm|update)|(?:notify|alert|ping|message|text|remind|informier|informiere|benachrichtig|benachrichtige|benachrichtigen|informieren|warnen|verstaendig|verstaendige|verstaendigen) (?:mich|uns|mi)(?: (?:zu|bitte|mal|dann))*|(?:mich|uns)(?: (?:bitte|dann|sofort|zu|gleich))* (?:benachrichtigen|informieren|warnen|verstaendigen|wecken|anpingen|anstupsen|anrufen|erinnern|anzurufen)|(?:schick|schicke|schickst|schicken|schreib|schreibst|gib|gibst|sagst|sag|sende|senden|geben|melde|meldest)(?: (?:mir|ma|uns|mich|dich|bitte|mal|du|an|ne|ein|eine|einen|kurz))+ (?:was|etwas|zeichen|bescheid|alert|alarm|signal|mitteilung|meldung|nachricht|info|hinweis|ton|ping|es|das|kurz)(?: (?:aufs|auf mein|auf das) (?:handy|telefon))?|sagst(?: (?:mas|mirs|es mir|mir es|ma des|mir das))|(?:meld|melde|meldest) (?:dich|di)(?: (?:bei mir|kurz|bitte|mal))*|klingel(?:st|n)?(?: (?:bei mir|mich|mir|du|mal|kurz))*(?: (?:durch|an|wach))?|(?:brauch(?:e)?|haette|haett|moechte|will|wuensche|bekomm(?:e)?|krieg(?:e)?)(?: (?:ich|gern|gerne|dann|bitte|nur|eine?|einen|ne|nen|mir))+ (?:meldung|mitteilung|nachricht|info|benachrichtigung|alarm|alert|hinweis|signal|warnung)(?: (?:haben|bekommen|kriegen))?|(?:bitte )?(?:(?:eine?|einen|ne|nen) )?(?:benachrichtigung|alarm|preisalarm|kursalarm|alert|erinnerung|meldung)(?: (?:bitte|mir))* (?:einrichten|anlegen|setzen|stellen|einstellen|erstellen|aktivieren|machen)|(?:hmu|hit me up|hit us up|hit my phone|drop me (?:a )?(?:line|message|text|note|dm)|shoot me (?:a )?(?:message|text|note|dm)|make (?:my|the) phone (?:go off|ring|buzz|beep|ping|vibrate)|make (?:a )?(?:noise|sound)|(?:send|give|schick|schicke|gib|get|drop|shoot|leave|i want|i need|i would like|id like|ich will|ich moechte|ich haett gern|ich haette gern|ich brauch) (?:(?:me|us|mir|uns|a|an|ne|eine|einen|nen|just|only|please|bitte|mal|nur|quick|kurze|kleine|push|to get|get|bitte nur|to my phone|aufs handy) )*(?:message|text|note|notification|notice|word|push|sms|nachricht|info|meldung|benachrichtigung|push nachricht|pushnachricht|hinweis|signal|email|mail|anruf|update|warning|warnung|alert|alarm)|(?:only|just|nur)(?: (?:a|an|ne|eine))? (?:message|text|notification|alert|nachricht|info|meldung|benachrichtigung|hinweis)|i (?:want|need|wanna|would like|d like) to (?:know|hear|be told|be notified|be alerted|be warned)|id (?:like|love) to (?:know|hear)|(?:ich )?(?:will|moechte|wills|moechts|mag|wuerde gern|wuerd gern)(?: (?:es|das|dann|nur|gern|gerne|sofort|gleich))* (?:wissen|hoeren|erfahren|benachrichtigt werden|informiert werden|mitkriegen)|(?:klingel|bimmel|piep|pieps|stups|ruf|funk|hau|schrei)(?:e|t|st)?(?: (?:mal|bitte|du|kurz))* (?:mich|mir|durch|laut)(?: (?:mal|bitte|du|an|kurz|durch|laut|wach))*|keep (?:me )?(?:posted|updated|in the loop)|halt mich (?:auf dem laufenden|informiert)|say something|speak up|let me hear)|let (?:me|us) know|(?:set|setz|setze|stell|stelle|mach|mache|create|add|put|make|give|gib|leg|i want|ich will|ich haett gern|need) (?:(?:me|mir|up|a|an|mal|bitte|ma|einen|nen|eine|ne|price|preis|kurs|kleinen) ?)*(?:alerts?|alarms?|notifications?|reminders?|wecker|benachrichtigung|erinnerung|heads up|shout|ping|preisalarm|kursalarm)|price alerts?|preisalarm|kursalarm|alerts?|alarm|(?:sag|gib|geb)(?:e|t|st)?(?: (?:mir|uns|mal|doch|bitte|dann|kurz|ma))* bescheid|bescheid(?: (?:sagen|geben|sag|gib))?|(?:sag|sagst|sagt)(?: (?:mir|uns|mal|du|bitte|doch|ma|dann|kurz))+(?=(?: ,)? (?:Z|wenn|sobald|falls))|(?:weck|wecke|warn|warne|erinner|erinnere|ping|pinge|benachrichtig|benachrichtige|informier|informiere)(?: (?:du|bitte|mal))* mich|meld(?:e|est)? (?:dich|du dich|mir)|(?:schreib|schick)(?:e|st)? mir(?: (?:ne|eine|mal|bitte) ?(?:nachricht|info)?)?|give me a (?:shout|heads up|ping|nudge|buzz|call)|shout|holler|sag an|ring me|ping)(?: (?:for|on|at|fuer|auf|bei|about|please|bitte|mal|when its|ueber))*',
  (hit, b, before, after) =>
    // "Tell me a joke", "tell me why": only where a market or a price comes.
    /[MNDCZ]\d/.test(after) || /(?:^| )(?:M|Z)\d/.test(before)
      ? /^(?:shout|ping|alarm|alert)$/.test(hit) && !/[MNDC]\d/.test(after + before)
        ? null
        : { k: 'tell' }
      : null,
);

// "… to review my target": what they want the reminder for.
rule(
  'to (?:review|check(?: on| up on)?|look at|look into|revisit|rethink|reconsider|reassess|think about|have a look at|take a look at|decide (?:on|about)|watch|update|adjust)(?: (?:[a-z]+))+(?= (?:[,.!]|$))',
  (_h, b, _before, after) => (b.marks.some((m) => m.k === 'tell') && !/[MNDCRXSFZ]\d/.test(after) ? { k: 'skip' } : null),
);
// ---- orders that wait
const ORDER =
  '(?:(?:open|working|pending|waiting|resting|unfilled|outstanding|unexecuted|standing|sitting|remaining|unausgefuehrte[nrsm]?|offene[nrsm]?|wartende[nrsm]?|ausstehende[nrsm]?|limit|buy|sell|kauf|verkaufs?|entry|old|alte[nrsm]?) )*(?:M\\d+ )?(?:orders?|bestellung(?:en)?|order s|auftrag|auftraege|auftraegen|kaufauftraege|kauforders|kauforders?|verkaufsorders?|limitorders?|kaufauftrag|kauflimit|buy limit|sell limit|limit buy|bids?|(?<=(?:unfilled|outstanding|pending|waiting|resting|unexecuted|standing|offene|offenen) (?:M\\d+ )?)(?:purchase|buy|sale|kauf|verkauf)|limits?(?= (?:at|bei|von|on|fuer|raus|weg|loeschen|auf|to|M|runter|hoch|up|down|order))|buy(?= at N\\d+ (?:to|up|down)))';
const orderOf = (hit: string): Mark => ({
  k: 'orders',
  all: / (?:all|alle[nrsm]?|every|both|everything|saemtliche[nrsm]?|orders|auftraege|auftraegen) /.test(` ${hit} `),
  coin: coinIn(hit),
  side: / (?:buy|kauf|bids?|kauforders?|kaufauftrag|kauflimit) /.test(` ${hit} `)
    ? 'buy'
    : / (?:sell|verkaufs?|verkaufsorders?) /.test(` ${hit} `)
      ? 'sell'
      : null,
  at: num(hit, /[NDX](\d+)/),
});
const ORDER_NP = `(?:(?:${P}|X\\d+|all|alle|every|both|saemtliche|of|${ART}|${M}(?: s)?|die|von) )*${ORDER}(?: (?:to|for|zum|fuer|for a|for the|um) (?:buy|sell|buying|selling|purchase|kauf|verkauf|kaufen|verkaufen|get|a purchase|the purchase|short|long)(?: of| von)?)?(?: (?:${PREP} )*(?:${ART} )*(?:${M}|(?:at |bei |um |von |for |around |@ )*${P}))*(?: (?:i have|ich hab|i set|i placed|thats waiting|die (?:noch )?(?:wartet|offen ist|warten)|waiting|sitting|pending|there|da|drin|ich drin hab|i got|still open|offen))?`;
rule(
  `(?:(?:please|bitte|can you|kannst du|could you|du|mir|mal|just|die|i want to|ich will|ich moechte|lets|go ahead and|and|und|also|auch|then|dann) )*(?:cancelst|cancel|cancle|cancell|cancelled?|canceln|cancelen|cancelst|close|schliess(?:e|en|t)?|storniere?n?|storno|loesch(?:e|en|st)?|kill|scrap|delete|remove|pull|drop|annullier(?:e|en)?|withdraw|clear|wipe|scratch|kick|bin|nix|streich(?:e|en)?|nimm|get rid of|take (?:out|down|off)|zieh|weg mit|entfern(?:e|en)?|schmeiss|kick|lose|end|stop|vergiss|forget) (?:(?:me|mir|mal|bitte|doch|just|please|ma|einfach|out|off|also|auch|the|then|dann|noch) )*${ORDER_NP}(?: (?:raus|weg|zurueck|out|please|bitte|off|completely|again|wieder|down))?`,
  (hit, _b, _before, after) => {
    // "Close the btc buy at 48": a sale, and "close the order for …" is what waits.
    if (/(?:^| )(?:close|schliess\w*) /.test(hit) && !/(?:orders?|bestellung\w*|auftra?e?g\w*|bids?|limits)(?= |$)/.test(hit)) return null;
    // "Pull my btc order up to 46k" moves it.
    if (/^ (?:(?:up|down|hoch|runter|lower|higher|auf|to|nach) )+[ND]\d/.test(after) || / (?:auf|to) [ND]\d+$/.test(hit)) return null;
    return [{ k: 'act', act: 'cancel' }, orderOf(hit)];
  },
);
rule(
  `${ORDER_NP} (?:(?:bitte|please|ersatzlos|komplett|sofort|vollstaendig|can be|kannst|bitte du|kannst du|moechte ich|wuerd ich gern|wuerde ich gern|wuerde ich gerne|muss|moecht ich|gern|gerne|kann|koennen|should be|soll|will ich|mal|wieder|einfach|du|gets?|to be) )*(?:annullieren|annulliert|cancelst|stornierst|loeschst|streichst|cancell?ed|canceln|cancel|cancelen|cancle|storniert?|stornieren|loeschen|geloescht|weg|raus|rausnehmen|entfernen|killen|streichen|zurueckziehen|away|off|deleted|removed|aufheben|gone)(?: (?:werden|bitte|please))?`,
  (hit) => [{ k: 'act', act: 'cancel' }, orderOf(hit)],
);
rule(
  `(?:(?:i |we )?(?:dont|do not|no longer|not) (?:need|want)(?: (?:any|the|my|that|this))* ${ORDER_NP}(?: (?:any ?more|any longer|now))?|${ORDER_NP}(?: (?:is|ist|was|kann|die|den))? (?:brauch(?:e|en|ma|mas)?|will|moechte|mag|wollen|i|we|no longer|isnt|not)(?: (?:ich|i|wir|nicht|dont|do not|need|want|nix|kein\\w*|needed|necessary|jetzt|auch|it))* (?:mehr|any ?more|any longer|needed|necessary)(?: ,)?(?: (?:weg damit|get rid of it|cancel it|bin it|weg))?)`,
  (hit) => (/(?:nicht|dont|do not|no longer|not|kein|isnt)/.test(hit) ? [{ k: 'act', act: 'cancel' }, orderOf(hit)] : null),
);
// "Make my waiting bitcoin order 500 dollars", "change the size of the btc order to 0.02": how much, and not at which price.
const DOLLARS = 'D\\d+(?: (?:worth|gross|big|dollars?|usd|usdc))*',
  SO_MANY = `N\\d+ (?:coins?|${M})`,
  SIZED = '(?:size|amount|groesse|menge|betrag|volumen|summe|hoehe|umfang)',
  THAT_MUCH = new RegExp(` (?:${SIZED}|worth|gross|big|resize|coins?) | N\\d+ M\\d+ `);
const resized = (hit: string): Mark[] | null => {
  const figs = [...hit.matchAll(/[ND](\d+)/g)].map((m) => Number(m[1]));
  // `free`: it is said that this is how much, and it can't be a price.
  return figs.length === 1
    ? [
        { k: 'act', act: 'change' },
        { ...(orderOf(hit) as Mark & { k: 'orders' }), at: null },
        { k: 'size', fig: figs[0]!, ...(THAT_MUCH.test(` ${hit} `) ? { free: true } : {}) },
      ]
    : null;
};
rule(
  `${SETS}(?:(?:die|den|der|das|its|deren) )*(?:new |neue )?${SIZED} (?:(?:of|on|von|bei|in|der|des|for|fuer) )*${ORDER_NP} (?:(?:up|down|hoch|runter|rauf|please|bitte|soll|should|be|is|now|jetzt) )*(?:(?:to|auf|zu|nach|be|=) )*(?:${DOLLARS}|${SO_MANY}|${P})`,
  resized,
);
rule(
  `(?:(?:please|bitte|can you|kannst du|just|mal) )*(?:make|mach(?:e|en|st)?(?: aus)?|turn|resize|size) ${ORDER_NP} (?:(?:to|into|only|just|bitte|mal|lieber|nur|noch|doch|a|eine?|of|auf|be|for|ueber|worth|please|rather) )*(?:${DOLLARS}|${SO_MANY})(?= (?:[,.]|$|instead|not|nicht|please|bitte|statt\\w*|gross|big|and|und|rather|lieber))`,
  resized,
);
rule(
  `${ORDER_NP} (?:soll(?:te)?|should|needs? to|muss|must|sollt|can|kann) (?:(?:be|nur|noch|only|just|lieber|bitte|for|ueber|worth|rather|better|doch|besser) )*(?:${DOLLARS}|${SO_MANY})(?: (?:worth|gross|big|sein|haben|umfassen|in size|instead|werden|please|bitte))+`,
  resized,
);
rule(
  `(?:(?:amend|edit|modify|correct|revise|abaender\\w*|umleg\\w*) )?${SETS}${ORDER_NP} (?:(?:up|down|hoch|runter|rauf|herunter|bitte|please|kannst du|du|mal|over|a bit|bisschen|can you|instead|now|jetzt|von ${P}|from ${P}|at ${P}|bei ${P}) )*(?:to|auf|nach|at|=) (?:about |etwa )?${P}(?: (?:hochziehen|runterziehen|ziehen|anpassen|aendern|setzen|verschieben|verlegen|senken|anheben|erhoehen|legen|hochsetzen|runtersetzen|hoch|runter|rauf|instead|please|bitte|stattdessen|schieben|umstellen|korrigieren|nachziehen|machen))*`,
  (hit, _b, before) => {
    const figs = [...hit.matchAll(/[ND](\d+)/g)].map((m) => Number(m[1]));
    // "Set a limit order at 1500" is a new one.
    if (
      / (?:a|an|einen?|ne|nen|neue|new|place|platzier\w*) (?:\w+ )*(?:order|limit)/.test(
        ` ${before.split(' ').slice(-2).join(' ')} ${hit}`,
      ) &&
      figs.length < 2
    )
      return null;
    // "That order down at 45,000" says where it is.
    if (
      figs.length < 2 &&
      !/(?:to|auf|nach|=)(?: (?:about|etwa))? [ND]\d/.test(hit) &&
      !(
        / (?:waiting|wartende\w*|pending|open|offene\w*) /.test(` ${hit}`) &&
        /(?:^| )(?:put|set|make|stick|setz\w*|leg\w*|stell\w*) /.test(hit)
      )
    )
      return null;
    if (
      !/(?:amend|revise|reduce|increase|edit|modif|correct|move|change|raise|lower|bring|shift|zieh|aender|schieb|heb|senk|anpass|hochzieh|runterzieh|verschieb|setzen|adjust|update|bump|drag|pull|slide|erhoeh|hoch|runter|up|down|anheben|verlegen|legen|setz|umstell|korrig|put|make)/.test(
        hit,
      ) &&
      !/(?:order|bid|kauforder)(?: (?:bitte|please|lieber|instead))* (?:to|auf|nach) [ND]\d+$/.test(hit) &&
      figs.length < 2
    )
      return null;
    return [
      { k: 'act', act: 'change' },
      { ...(orderOf(hit) as Mark & { k: 'orders' }), at: figs.length > 1 ? figs[0]! : null },
      { k: 'limit', fig: figs.at(-1)! },
    ];
  },
);

rule(
  `${ORDER_NP} (?:soll(?:te)?|should|needs? to|muss|must|sollt|kann|can|may|darf|wants? to|belongs|gehoert|lieber|better)(?: (?:nun|jetzt|lieber|now|instead|be|sit|go|warten|wait|bitte|rather|better|doch|dann|mal|eher))* (?:at|bei|auf|to|zu|nach|down to|up to|runter auf|rauf auf|hoch auf) ${P}(?: (?:warten|liegen|wait|sit|stehen|gehen|rauf|runter|instead|now|rein|hin|sein))*`,
  (hit) => {
    const figs = [...hit.matchAll(/[ND](\d+)/g)].map((m) => Number(m[1]));
    return [
      { k: 'act', act: 'change' },
      { ...(orderOf(hit) as Mark & { k: 'orders' }), at: figs.length > 1 ? figs[0]! : null },
      { k: 'limit', fig: figs.at(-1)! },
    ];
  },
);
rule(
  `${ORDER_NP} (?:setz(?:t|e|en|st)?|zieh(?:st|e|en)?|schieb(?:st|e|en)?|stell(?:st|e|en)?|leg(?:st|e|en)?|heb(?:st|e|en)?|mach(?:st|e|en)?|pack(?:st|e|en)?)(?: (?:ma|mir|mal|bitte|du|wir|doch|jetzt|dann|lieber|sie))* (?:auf|nach|zu|bei) ${P}(?: (?:rauf|runter|hoch))?`,
  (hit) => {
    const figs = [...hit.matchAll(/[ND](\d+)/g)].map((m) => Number(m[1]));
    return [
      { k: 'act', act: 'change' },
      { ...(orderOf(hit) as Mark & { k: 'orders' }), at: figs.length > 1 ? figs[0]! : null },
      { k: 'limit', fig: figs.at(-1)! },
    ];
  },
);
// "That order down at 45,000 is a bit hopeful, make it 47": named, and nothing done with it yet.
rule(
  `(?:(?:the|that|this|my|die|den|mein(?:e[nr]?)?|diese[nr]?|der) )(?:(?:other|one|alte|old|${M}) )*(?:(?:open|pending|waiting|resting|unfilled|outstanding|offene[nr]?|wartende[nr]?|buy|limit|kauf) )*(?:orders?|kauforders?|bids?|auftrag|limitorder|kaufauftrag|bestellung)(?: (?:down|up|sitting|waiting|there|on|for|of|to buy|bei|fuer|auf|at|um|von|der|die|noch|wartet|liegt|da|unten|oben|${M}|${P}))*`,
  (hit) => orderOf(hit),
);
rule(
  `(?:(?:please|bitte|can you|kannst du|just|einfach) )*(?:cancel|cancle|canceln?|stornier(?:e|en)?|storno|alles cancel(?:n|en)?|alles stornieren)(?: (?:it|all|everything|alles|them|of|both|the|my|den|die|das|please|bitte|for|auf|bei|mein\\w*))*`,
  (hit, _b, _before, after) =>
    /^ (?:(?:trade|position|stop|target|stoploss|takeprofit|long|short)\b)/.test(after)
      ? null
      : [
          { k: 'act', act: 'cancel' },
          { k: 'orders', all: /all|every|both|them/.test(hit), coin: null, side: null, at: null },
        ],
);

rule(
  '(?:(?:enter|place|put|set|submit|create|open|drop|make|leave|need|want|gib|setz|setze|platzier|platziere|mach|mache|stell|stelle|leg|lege|and|und) )?(?:(?:me|mir|in|up|mal|bitte|please|down|dann|noch|also) )*(?:(?:a|an|ein|eine|einen|ne|nen|n|new|neue|neuen|another|noch) )+(?:limit |market |markt )?(?:order|limitorder|marktorder|auftrag)(?: (?:rein|in|on|auf))?(?= (?:for|on|to|fuer|ueber|von|at|bei|[MNDS]\\d|with|mit|of|[,.]))',
  (hit) =>
    /(?:limit|market|markt)|(?: |^)(?:enter|place|put|set|submit|create|open|drop|make|leave|gib|setz|setze|platzier|platziere|mach|mache|stell|stelle|leg|lege) /.test(
      hit,
    )
      ? { k: 'act', act: 'buy', weak: true }
      : null,
);
rule(
  '(?<=(?:buy|kauf|kaufe|kaufen|sell|verkauf|verkaufe|long|short|order|position|trade|kaufauftrag|Z\\d+) )(?:ueber|over)(?= (?:[NDS]\\d+ (?:(?:worth|of|von|coins?|in) )*M\\d|D\\d))',
  '',
);
// "If btc closes the hour below 44k": an order here goes at the price, whatever the hour.
rule(
  '(?:clos(?:e|es|ing)|schliess\\w*) (?:(?:the|a|an|this|die|den|der|on the|its|in the|auf) )*(?:hour|day|week|candle|hourly|daily|weekly|N\\d+ ?h|kerze|stunde|tag|woche|T\\d+)(?: (?:candle|kerze|chart))?|(?:hourly|daily|weekly|hour|day|T\\d+|tages|stunden|wochen) ?(?:close|candle|schluss|kerze|schlusskurs)|(?:tagesschluss\\w*|stundenschluss|wochenschluss|candle close|kerzenschluss)',
  { k: 'cant', what: 'candle' },
);
// "Stop at a 30 dollar loss", "take profit at 60 dollars profit".
rule(
  '(?:(?:with|mit|and|und|,|a|an|the|ein\\w*|put|set|setz\\w*|my|mein\\w*|der|den) )*(?:(?:stop|sl|stoploss|stopp)(?: (?:at|bei|of|for|fuer|to|auf|it|mich|me|out|a|an|about|around|etwa|ca|ist|is|einem|einen))*|(?:target|tp|takeprofit|take profit|ziel|kursziel)(?: (?:at|bei|of|for|fuer|to|auf|a|an|about|around|etwa|ca|ist|is|einem|einen))*) D\\d+(?: (?:of|an|in|im))? (?:loss|verlust|miese|minus|in the red|profit|gain|gewinn|plus|in profit)(?! (?:target|per|pro))',
  (hit) => {
    const lost = / (?:loss|verlust|miese|minus|red)(?= |$)/.test(hit),
      stop = /(?:^| )(?:stop|sl|stoploss|stopp) /.test(hit);
    return stop === lost
      ? { k: 'exit', when: { coin: null, fig: figIn(hit)!, way: null, by: true, made: lost ? 'lost' : 'won', purse: true } }
      : null;
  },
);
// ---- "if it drops 3 percent"
rule(WHEN, (hit, b, before) => {
  // "What if btc falls 10%" is a question.
  if (/ (?:what|was|even)$/.test(before)) return null;
  // "Let me", "let it be": only with a price in it is that a "when".
  if (/^(?:let|assuming)/.test(hit) && !/(?:break|reach|hit|touch|cross|clear|fall|drop|dip|rise|get|go|come)/.test(hit)) return null;
  const w = whenOf(` ${hit} `.replace(new RegExp(`^ ${IF} `), ' '));
  if (!w) return null;
  if (w.purse === true) asMoney(b, w.fig);
  // "Hold it until I'm up 50": that is where it ends.
  if (w.purse === true && w.made === 'won' && /^(?:until|till|til|bis) /.test(hit) && !b.marks.some((m) => m.k === 'tell'))
    return { k: 'exit', when: w };
  return { k: 'when', when: w };
});
rule(
  `(?:(?:on|bei|with|mit|nach|after|beim) )?(?:${ART} )*(?:break(?:s|out)?|ausbruch|dip|drop|pullback|bounce|ruecksetzer|retest|rueckgang|spike|move|touch|close) (?:(?:down|back|up|rauf|runter|out) )*(?:above|over|ueber|past|through|below|under|unter|to|auf|at|bei|of|around|into|von|um) (?:the )?${N}`,
  (hit, _b, before) => {
    if (/(?:stop|target|takeprofit|sl|tp) $/.test(`${before} `)) return null;
    const w = whenOf(` ${hit} `);
    return w && { k: 'when', when: { ...w, way: w.way ?? (/bounce|break|spike|ausbruch/.test(hit) ? null : 'down') } };
  },
);
rule(
  `(?:(?:on|bei|with|mit|nach|after|beim|for|of) )?(?:(?:a|an|the|any|einem?|einer?|nem|ner) )*C\\d+ (flush|dip|drop|pullback|fall|crash|decline|dump|slide|loss|correction|pop|pump|rip|rise|jump|gain|rally|spike|move up|move down|ruecksetzer|rueckgang|minus|absturz|einbruch|verlust|korrektur|anstieg|sprung|plus|zuwachs|gewinn|hike|surge)(?: (?:in|on|of|from|bei|vom|von|im|beim) (?:(?:the|den|dem|der) )*M\\d+| (?:from here|from now|von hier|ab jetzt))?`,
  (hit, b, before) => {
    if (
      /(?:stop|target|takeprofit|sl|tp|risk|max|at) $/.test(`${before} `) ||
      !(b.marks.some((m) => m.k === 'tell') || /^(?:on|bei|after|nach|with|mit)/.test(hit))
    )
      return null;
    return {
      k: 'when',
      when: {
        coin: coinIn(hit),
        fig: figIn(hit)!,
        by: true,
        way: / (?:pop|pump|rip|rise|jump|gain|rally|spike|move up|anstieg|sprung|plus|zuwachs|gewinn|hike|surge)(?= |$)/.test(hit)
          ? 'up'
          : 'down',
        ...(/ (?:gewinn|gain|profit|plus)(?= |$)/.test(hit) && !/ (?:in|on|of|bei|im|beim|vom|von) (?:(?:the|den|dem|der) )*M\d/.test(hit)
          ? { made: 'won' as const }
          : / (?:loss|verlust|minus)(?= |$)/.test(hit) && !/ M\d/.test(hit)
            ? { made: 'lost' as const }
            : {}),
      },
    };
  },
);
rule(`(?:break(?:s|out|ing)?|ausbruch)(?= (?:[a-zM\\d]+ ){0,4}(?:above|over|ueber|below|under|unter|past) [ND]\\d)`, { k: 'skip' });

/** "Its going to a dollar", "geht noch auf 90": what they think, and no price of the order. */
rule(
  `(?:(?:cause|because|cuz|weil|denn|i think|i reckon|ich glaub(?:e)?|glaub(?:e)?|i bet|bestimmt|sicher|surely|definitely) )*(?:its|it is|this is|thats|theyre|es|er|der|die|das|sie|it|this|${M})(?: (?:thing|ding|will|is|wird|gonna|definitely|bestimmt|sicher|easily|locker|surely|bald|soon|diese woche|this week|noch|heute|today|totally|really|echt|auch|ja|doch|eh))* (?:going|headed|heading|gonna go|gonna hit|go|goes|geht|gehen|laeuft|will hit|hit|hitting|flies|flying|fliegt|steigt|klettert)(?: (?:eh|easy|frueher oder spaeter|sooner or later|sowieso|noch|bestimmt|sicher|locker|bald|diese woche|this week|this month|this year|dieses jahr|straight|direkt|right|all the way|back|up|down|wieder|hoch|runter|soon|easily|easy|to the moon|dann|heute|auch|ja|doch))* (?:to|auf|ueber|above|past|over|below|unter|bis)(?: (?:about|like|the|a|ueber|auf|mind))* ${N}`,
  (hit, _b, before, after) =>
    /(?: (?:if|when|once|wenn|falls|sobald|until|bis|as soon as|the moment|should|sollte|that|dass|ob|tell me|bescheid))$/.test(before) ||
    /^ (?:ist|geht|faellt|steigt|then|dann|kauf|buy|sell|verkauf)/.test(after)
      ? null
      : { k: 'talk', coin: coinIn(hit) },
);

// ---- leaving the trade that is being opened, or the one that is named
const NOT_OF = `(?! (?:(?:${FILLS}|${ART}|of|aus|von|vom|on) )*(?:${M}|S\\d|[CDN]\\d|longs?|shorts?|trades|positions|positionen|everything|all|alles|half|whatever|was|losers?|winners?|loser|gewinner|verlierer|and (?:buy|long|short|open|go)))`;
rule(`${EXIT}(?: ${FILLS})*(?: ,)? ${Z}(?: (?:${FILLS}|${EXIT}${NOT_OF}))?`, (hit, b, before) => {
  // "Out at 3 percent loss, and at 8 percent gain as well": the first belongs to what stands before it.
  const z = / Z(\d+)$/.exec(before);
  if (z && b.marks[Number(z[1])]?.k === 'when' && / (?:and|und|,) /.test(hit)) return null;
  const w = markIn(hit, b, 'when');
  if (w?.k === 'when') return { k: 'exit', when: w.when };
  const r = markIn(hit, b, 'risk');
  return r?.k === 'risk'
    ? {
        k: 'exit',
        when: {
          coin: null,
          fig: r.fig,
          way: null,
          by: true,
          made: 'lost',
          ...(b.taken.figures[r.fig]!.is === 'C' ? {} : { purse: true as const }),
        },
      }
    : null;
});
rule(`${Z}(?: (?:,|${FILLS}))* ${EXIT}${NOT_OF}`, (hit, b) => {
  const w = markIn(hit, b, 'when');
  if (w?.k === 'when') return { k: 'exit', when: w.when };
  const r = markIn(hit, b, 'risk');
  return r?.k === 'risk'
    ? {
        k: 'exit',
        when: {
          coin: null,
          fig: r.fig,
          way: null,
          by: true,
          made: 'lost',
          ...(b.taken.figures[r.fig]!.is === 'C' ? {} : { purse: true as const }),
        },
      }
    : null;
});
// "… and at 8 percent gain as well."
rule(`${Z} (?:(?:,|and|und) )+${Z}(?: (?:auch|ebenfalls|genauso|too|as well|also|same))*`, (hit, b) => {
  const [a, c] = [...hit.matchAll(/Z(\d+)/g)].map((m) => b.marks[Number(m[1])]);
  return a?.k === 'exit' && c?.k === 'when' && c.when.made && a.when?.made && a.when.made !== c.when.made
    ? [a, { k: 'exit', when: c.when }]
    : null;
});
rule(
  `${EXIT}(?: ${FILLS})* (?:(?:at|bei|zu|um|around|near|above|over|ueber|unter|below|ab|auf|a price of|the|about|a|von|with|mit|once|when|its|es|einem?|kurs|preis|loss|gain|gewinn|profit|plus|minus|verlust|of|stop) )*(?:at|bei|zu|um|around|near|above|over|ueber|unter|below|ab|minus|plus|auf|with|mit|of) (?:(?:a|the|about|around|like|ca|etwa) )?${N}(?: (?:gain|loss|profit|gewinn|verlust|plus|minus|up|down|below|above|drunter|drueber|tiefer|hoeher|im plus|im minus|in profit|dollars))*(?: (?:or|oder|and|und) (?:(?:at|bei|around|um|with|mit) )?[ND]\\d+(?! (?:stop|sl|target|tp|takeprofit|dollars?|on|in|of|auf|worth|M|coins?)))?`,
  (hit) => {
    const two = [...hit.matchAll(/[ND](\d+)/g)].map((m) => Number(m[1]));
    if (two.length === 2 && / (?:or|oder|and|und) /.test(hit))
      return [
        { k: 'exit', at: two[0]! },
        { k: 'exit', at: two[1]! },
      ];
    const w = whenOf(` ${hit} `);
    if (!w) return null;
    if (
      /takeprofit|profits?\b(?=.* [NDC]\d)|gewinne?\b(?=.* [NDC]\d)|cash in|book it/.test(
        hit.replace(/ [NDC]\d.*/, ' N0').replace(/(?:in|im|mit|with) (?:profit|gewinn)/, ''),
      )
    )
      return level('target')(hit);
    const by = /C\d/.test(hit),
      way = / (?:minus|loss|verlust|below|under|unter|down|drunter|tiefer)/.test(hit)
        ? 'down'
        : / (?:plus|gain|gewinn|profit|above|over|ueber|up|drueber|hoeher)/.test(hit)
          ? 'up'
          : null;
    return by
      ? { k: 'exit', when: { coin: null, fig: w.fig, way, by: true, ...(w.made ? { made: w.made } : {}) } }
      : { k: 'exit', at: w.fig };
  },
);

rule(
  `(?:(?:on|for|bei|fuer|auf|to|all|alle[nr]?|every|my|the|die|den|meine[nr]?|any|jede[nrsm]?|open|offenen) )*(?:trades?|positions?|positionen|posis|ones?|those|everything|alles|allem) (?:(?:that|which|who|die|was|the) )?(?:(?:dont|do not|doesnt|still|noch) )*(?:have |got |has |with |without |ohne |missing |haben |hat )*(?:no |none |a |an |any |one |kein(?:e[nmrs]?)? |einen |yet |noch )*(?:${STOP})(?: (?:yet|haben|hat|noch|set))*`,
  // "Add it to my position, no stop needed": one trade, and not those without a stop.
  (hit) =>
    /(?:dont|do not|doesnt|no |none|without|ohne|missing|kein)/.test(hit) &&
    (/(?:trades|positions|positionen|posis|ones|those|everything|alles|allem) /.test(hit) ||
      /(?:^| )(?:all|alle\w*|every|any|jede\w*) /.test(hit))
      ? { k: 'which', which: 'bare' }
      : null,
);

rule(
  `(?:(?:,|and|und|but|aber) )*(?:leave|keep|lass(?:e|en|t)?|behalt(?:e|en)?)(?: (?:${ART}|mal|bitte|please|aber|just|einfach|auch))* (?:${EXITS})(?: (?:the way|where|how|so|wie|wo|da|there|as|it|its|is|was|er|es|sie|ist|steht|stehen|alone|same|the same|in ruhe|drin|bitte|please|at|und|and|on|${ART}))*`,
  (hit) => (/(?:where|wo|how|wie|alone|ruhe|as|same|way|drin|steht)(?= |$)/.test(hit) ? { k: 'skip' } : null),
);

// "A 5 % stop on every trade without one."
rule(
  '(?:(?:on|for|auf|bei|fuer|the|my|every|each|all|any|alle\\w*|jede\\w*|meine\\w*|den|die) )+(?:trades?|positions?|positionen|posis|ones?|those|N\\d+|others?|beiden)(?: (?:that|which|die|still|noch|der))* (?:without|missing|with no|ohne|(?:doesnt|dont|do not|does not) have|havent got|hasnt got|lacks?)(?: (?:one|any|it|einen|yet|at all))+',
  { k: 'which', which: 'bare' },
);
// ---- "… , bring it up to 1540"
rule(
  `(?:(?:can|could|would|will|please|bitte|just|mal|then|dann|kannst|koenntest|du|you|we|lets|now|jetzt) )*(?:bring|move|raise|lower|change|revise|amend|set|push|pull|drag|drop|shift|slide|bump|nudge|adjust|update|wind|crank|hike|lift|zieh(?:e|en|st)?|schieb(?:e|en|st)?|setz(?:e|en|t)?|heb(?:e|en|st)?|senk(?:e|en|st)?|aender(?:e|n|st)?|stell(?:e|en|st)?|leg(?:e|en|st)?|verschieb(?:e|en)?|pack(?:e|st)?|korrigier(?:e|en)?|mach(?:e|en|st)?|make|put|have|take|get) (?:it|that|this|that one|this one|ihn|den|es|das|sie|die|s|the thing|both)(?: (?:up|down|over|back|rather|instead|mal|bitte|lieber|please|doch|hoch|runter|rauf|now|jetzt|dann|just|a bit|bisschen|all the way|gleich|ma|noch|halt|directly|direkt|straight))* (?:to|auf|at|nach|bei|zu|zum|onto|=)(?: (?:about|around|like|the|my|a|den|der|mein\\w*|etwa|genau|exactly))* (?:${P}|${EVEN})(?: (?:hoch|runter|rauf|ziehen|schieben|setzen|stellen|legen|aendern|hochziehen|runterziehen|instead|please|bitte|stattdessen))*`,
  (hit, b, before) => {
    const fig = lastFig(hit),
      of = b.marks.some((m) => m.k === 'orders') || new RegExp(`(?:^| )(?:${STOP}|${TARGET}|orders?|bid|limit)(?: |$)`).test(`${before} `);
    return of ? { k: 'moveto', fig: fig ?? 'entry' } : null;
  },
);
// ---- the stop and the target
const REMOVES =
  '(?:pull|remove|delete|cancel|canceln?|kill|drop|scrap|lose|ditch|get rid of|take off|take out|take away|take|clear|loesch(?:e)?|entfern(?:e)?|streich(?:e)?|nimm|storniere?|wipe|erase|schmeiss|weg mit|mach|cut|turn off|switch off|disable)';
for (const [what, word] of [
  ['stop', STOP],
  ['target', TARGET],
] as const) {
  const get = level(what);
  // "Target for 25 % of my link at 8": that part of it goes there.
  if (what === 'target')
    rule(
      `(?:(?:a|set|put|place|my|the|ein|setz\\w*) )*(?:${word}) (?:for|on|auf|fuer)(?: (?:about|a|the|etwa|die))*(?= [CSDN]\\d+ (?:(?:of|von|vom|my|the|mein\\w*|den|dem|coins?) )*(?:M|Z)\\d+(?: (?:long|short|trade|position|coins?))* (?:at|bei|@|on|auf) [ND]\\d)`,
      { k: 'act', act: 'close' },
    );
  // "Targets 46000, 47000, 48000": one order takes one.
  rule(
    `(?:(?:at|with|mit|and|und|,|the|a|my|set|put) )*(?:${word})(?: (?:at|of|bei|auf|are|sind|:|=))* [NDC]\\d+(?: ?(?:,|and|und|&|/|or|oder)+ ?(?:at |bei )?[NDC]\\d+)+(?! (?:stop|sl|target|tp|takeprofit|x|on|in|of|auf|dollars?|long|short|M))`,
    (hit, b) => {
      const kinds = [...hit.matchAll(/([NDC])(\d+)/g)].map((m) => ({ is: m[1]!, v: b.taken.figures[Number(m[2])]!.v }));
      return kinds.length > 2 ||
        (kinds.length === 2 && kinds.every((x) => x.is === kinds[0]!.is && x.v * 2n > kinds[0]!.v && x.v < kinds[0]!.v * 2n))
        ? { k: 'odd' }
        : null;
    },
  );
  rule(
    `(?:(?:with|and|but|also|und|aber|mit|i|ich|do|want|will|,|there is|just|please|put|set|use|have) )*(?:no|without|with no|skip|forget(?: about)?|kein(?:e[nmrs]?)?|ohne|dont (?:need|want|put|set|use|add|give me)|dont|brauch(?:e)? (?:ich )?kein(?:en)?|not? need|not with|zero|never mind|will kein(?:en)?|moechte kein(?:en)?|nicht) (?:(?:a|an|any|the|einen?|nen|einem|der|den|das|ein|such|hard|for this one) )*(?:${word})(?: (?:needed|necessary|noetig|for this one|this time|diesmal|please|bitte|on (?:it|this)|at all|whatsoever|drauf|dran|und so|or anything|oder so))*`,
    (hit, _b, _before, after) =>
      /^ (?:orders?|M\d)/.test(after) && what === 'stop' && /^(?:dont|nicht)/.test(hit)
        ? null
        : { k: 'level', what, at: 'none', coin: null },
  );
  rule(
    `(?:(?:please|bitte|can you|kannst du|and|und|just|also) )*${REMOVES} (?:(?:off|out|away|mal|bitte|mir|doch|me|please|just|einfach|auch|also|weg) )*(?:${ART} )*(?:${M}(?: (?:s|${NOUN}|longs?|shorts?))* )?(?:${word})(?: ${OF}| (?:on|of|from|bei|von|vom) (?:it|that|this|there|dem|da))?(?: (?:off|away|raus|weg|completely|altogether|ganz|out|heraus|entirely|please|bitte|for good|again|wieder))*(?! (?:[a-z,]+ ){0,4}(?:[NDC]\\d|breakeven|entry|einstand|einstieg))`,
    (hit) =>
      // "Take my stop …" with nothing behind it says no more than that.
      /^(?:mach|nimm|take|cut|drop)\b/.test(hit) && !/ (?:off|away|raus|weg|out|heraus)(?= |$)/.test(hit) && !/^(?:drop)/.test(hit)
        ? null
        : { k: 'level', what, at: 'none', coin: coinIn(hit) },
  );
  rule(
    `(?:${ART} )*(?:${M}(?: (?:s|${NOUN}|longs?|shorts?))* )?(?:${word})(?: ${OF})?(?: (?:kann|can|soll|should|bitte|please|auch|also|jetzt|now|ist|is|mal|komplett|wieder|ganz|be|kannst du|du|will ich))* (?:weg|off|raus|away|entfernen|loeschen|rausnehmen|wegnehmen|removed|gone|streichen|loesch|entfernt|geloescht|cancelled|deleted|weghaben|wegmachen)(?: (?:bitte|please|werden))?(?! (?:[a-z,]+ ){0,2}[NDC]\\d)`,
    (hit) => ({ k: 'level', what, at: 'none', coin: coinIn(hit) }),
  );
  rule(
    `${SETS}(?:${ART} )*(?:${M}(?: (?:s|${NOUN}|longs?|shorts?))* (?:${ART} )*)?(?:${word})(?: ${OF})? ${LINK}(?:(?:${ART} )*${N}${FROM}(?: (?:on|for|auf|bei|beim|fuer) (?:(?:the|my|meinen?|meinem|den|dem|die|das) )*${M}(?: (?:${NOUN}|longs?|shorts?))*(?! (?:${N}|and ${N})))?|${EVEN})(?: (?:hochziehen|runterziehen|ziehen|nachziehen|anpassen|aendern|setzen|verschieben|legen|hochsetzen|runtersetzen|nach|hoch|runter|rauf|instead|stattdessen|setze|rein|trailen|reinsetzen|platzieren|machen|einstellen|umstellen|stellen|lassen|reduzieren|erhoehen|senken|an|ab|rein machen|reinmachen|haben|rausholen|ran|max|maximum|tight|or so|oder so|on (?:both|each|them|both of them|it)|(?:bei|auf|fuer) (?:beide[nrsm]?|jede[nrsm]?)(?! [a-z]*(?:position|trade))|for (?:both|each)|each|both|jeweils|each time|beide|beides))*`,
    get,
  );
}
/** "Den Stopp auf 48,000 nachzuziehen": the verb that only ends the clause. */
rule(
  '(?:hochziehen|hochzuziehen|runterziehen|runterzuziehen|nachziehen|nachzuziehen|anheben|anzuheben|absenken|senken|zu senken|herunter|herunterziehen|heruntersetzen|hinauf|heraufsetzen|hochsetzen|runtersetzen|einrichten|einzurichten|erfassen|zu erfassen|hinterlegen|zu setzen|zu legen|eintragen|einzutragen|einstellen|einzustellen|anpassen|anzupassen|verschieben|zu verschieben|platzieren|zu platzieren|festlegen|reinsetzen|reinlegen)',
  (_h, b, before) => {
    const z = /Z(\d+)$/.exec(before.trimEnd()),
      m = z && b.marks[Number(z[1])];
    return m && m.k === 'level' && m.at !== null && m.at !== 'none' ? '' : null;
  },
);
/** "… ach nee, auf entry": the stop that was just moved. */
rule(`(?<=Z\\d+ (?:, )?)(?:(?:auf|to|at|bei|zu|zum|on)(?: (?:den|my|the|mein\\w*))* )${EVEN}`, (_h, b, before) =>
  /Z(\d+) (?:, )?$/.test(`${before} `) && b.marks.some((m) => m.k === 'level')
    ? { k: 'level', what: 'stop', at: 'entry', coin: null }
    : null,
);
rule(`${N} (?:as|als|for|fuer) (?:(?:a|an|my|the|new|mein(?:en|e)?|den|das|neue[nrs]?|einen?) )*(?:${M} )?(?:${STOP})`, level('stop'));
rule(`${N} (?:as|als|for|fuer) (?:(?:a|an|my|the|new|mein(?:en|e)?|den|das|neue[nrs]?|einen?) )*(?:${M} )?(?:${TARGET})`, level('target'));
rule(
  '(?:(?:a |an |the |of |auf |bei |mit |with |ein |das |den |dem |vom |at )*)(twice|double|two times|triple|treble|three times|doppelte[nrsm]?|dreifache[nrsm]?|zweifache[nrsm]?|zweimal|dreimal)(?: (?:the|my|of|what|i|im|ich|as much as|vom|des|das|der|dem|meines?|mein))* (?:risk(?:ing|ed)?|risiko|risikos|stop distance|stop|stopabstand|einsatz)',
  (hit, b) => ({
    k: 'level',
    what: 'target',
    at: { fig: made(b, 'R', (/(?:triple|treble|three|drei)/.test(hit) ? 3n : 2n) * 10n ** 18n) },
    coin: null,
  }),
);
/** "A 3% stop", "1500 sl": only a distance, or a number that is said as its price. */
rule(
  `(?:(?:with|mit|and|und|a|an|einem|einen|nem|nen|at|bei|my|the|den|also|,|use|set|put|plus) )*${N}(?: (?:tight|enger|engem|engen|hard|harter|percent|away|below|drunter|unter|under|dollars?|fixed|trailing))* (?:${STOP})(?! (?:[a-z]+ )?${N})`,
  (hit, b, before) =>
    / (?:for|fuer|with|mit|worth|risk|long|short|buy|kauf|limit)$/.test(before) && !/^(?:with|mit)/.test(hit) && /D\d/.test(hit)
      ? null
      : /C\d/.test(hit) || b.taken.figures[lastFig(hit)!]?.is === 'N'
        ? level('stop')(hit)
        : null,
);
rule(
  `(?:(?:with|mit|and|und|a|an|einem|einen|nem|nen|at|bei|my|the|also|,|use|set|put|plus|ein) )*${N}(?: (?:gain|gewinn|profit|above|drueber|up|away|upside))* (?:${TARGET})(?! (?:[a-z]+ )?${N})`,
  (hit, b) => (/C\d/.test(hit) || b.taken.figures[lastFig(hit)!]?.is === 'N' ? level('target')(hit) : null),
);
rule(
  `(?:(?:with|mit|and|und|a|an|einem|the|target|targeting|for|auf|ein|zu|at|bei|is|of|von|takeprofit|tp|profit|gewinn|ziel) )*R\\d+(?: (?:target|reward|ziel|takeprofit|tp|return|gewinn|profit|payoff))?`,
  (hit) => ({ k: 'level', what: 'target', at: { fig: figIn(hit)! }, coin: null }),
);
rule(
  `(?:risk ?reward|rr|risk to reward|crv|chance risiko|reward)(?: (?:of|von|at|is|ratio|verhaeltnis|:|=|mit|with))* (?:N\\d+ (?:to|zu|,) )?N\\d+`,
  (hit, b) => {
    const figs = [...hit.matchAll(/N(\d+)/g)].map((m) => Number(m[1]));
    // "1 to 2", "2 zu 1": the larger one is how many times.
    const best = figs.reduce((x, y) => (b.taken.figures[y]!.v > b.taken.figures[x]!.v ? y : x));
    b.taken.figures[best] = { ...b.taken.figures[best]!, is: 'R' };
    return { k: 'level', what: 'target', at: { fig: best }, coin: null };
  },
);
for (const [what, word] of [
  ['stop', STOP],
  ['target', TARGET],
] as const)
  rule(
    `${SETS}(?:${ART} )*(?:${M}(?: (?:s|${NOUN}|longs?|shorts?))* )?(?:${word})(?: ${OF}| (?:on|for|of|auf|bei|fuer|drauf|rein|to|an|von|dran|dazu)(?: (?:it|that|this|them|there|dem|da|the|rest))*)?`,
    (hit, _b, _before, after) =>
      // "Stop asking", "stop it": no exit of a trade.
      what === 'stop' &&
      / stop$|^stop$/.test(hit) &&
      /^ (?:it|that|this|asking|talking|doing|the count|sending|showing|me|nerving|laughing|crying|trading|buying|selling)\b/.test(after)
        ? { k: 'skip' }
        : {
            k: 'level',
            what,
            at: null,
            coin: coinIn(hit),
            ...(/takeprofit|gewinnmitnahme|profit take|\btps?\b|\bt p\b/.test(hit) &&
            !/(?:^| )(?:set|setz\w*|put|place|add|move|attach|stell\w*|leg\w*|a|an|the|my|einen?|nen|den|mein\w*|zieh\w*) /.test(hit)
              ? { take: true as const }
              : {}),
          },
  );
rule(
  `(?:protect|secure|sicher(?:e)?|absichern|schuetz(?:e)?|safeguard|sichern) (?:(?:sie|mir|mal|bitte|das|ganze|es|it|the|position|trade|alles|den|die|that|this|me|jetzt) )*(?:${OF} )?(?:(?:ab|with|mit|at|bei|below|unter|auf|a|einem|nach unten) )*${N}(?: ab)?${FROM}`,
  level('stop'),
);

// ---- how many times
rule('(?:mit|with|a|an|einem|nem) X\\d+(?= (?:long|short|buy|kauf|auf|on|in|bei|rein))', (hit) => ({ k: 'lev', fig: figIn(hit)! }));
const LEVER =
  '(?:leverage|leveraged|levered|lev|hebel|hebeln|gehebelt|gehebelte[nrsm]?|margin trade|beverage|leberage|leveridge|levrage|leverag|heble|lever|lverage)';
rule(
  `(?:(?:with|at|on|mit|bei|using|use|and|und|a|an|einem|nem|den|the|my|mein(?:en)?|set|put|stell|setz|change|mach|mache|dreh|aender|lower|raise|crank|reduce|reduzier|nimm|take|make|increase|erhoeh(?:e)?|senk(?:e)?|drop|bring|bump) )*${LEVER}(?: ${OF})?(?: (?:of|at|to|auf|von|mit|is|on|runter|down|hoch|up|zu|around|bitte|please|=|the|it|lower|higher|bis|nur|only|just|a|for this one|rauf|by|here|there|da|bei|setzen|stellen|ist|soll|sein|should be|,))* [NX]\\d+(?: (?:setzen|stellen|reduzieren|erhoehen|senken|runter|hoch|times|runterstellen|hochstellen|aendern|drehen|runterdrehen|hochdrehen|anpassen|bitte|please))*`,
  (hit) => [{ k: 'lev', fig: figIn(hit)! }, ...(coinIn(hit) !== null ? [{ k: 'held', side: null, coin: coinIn(hit) } as const] : [])],
);
rule(
  `(?:(?:with|at|on|mit|bei|using|use|and|und|a|an|einem|nem|einen|nen|auf|zu|to|den|the|full|crank it (?:up )?to|gehebelt|${LEVER}|of|set|put|von|full send|like|just|only|nur|,|its|the) )*X\\d+(?: (?:the )?(?:${LEVER}|gehebelt|levered|leveraged|auf|hoch|up|runter|down))*`,
  (hit, _b, before) => (/ (?:times|mal)$/.test(before) ? null : { k: 'lev', fig: figIn(hit)! }),
);
rule(`(?:(?:with|at|mit|bei|a|an|einem|nem|to|auf) )*N\\d+ (?:${LEVER}|er ${LEVER}|fache[nrsm]? ${LEVER})`, (hit) => ({
  k: 'lev',
  fig: figIn(hit)!,
}));
rule(
  `(?:(?:with|at|mit|bei|using|the|a|dem|full|vollem|vollen) )*(?:max|maximum|maximal(?:e[nrsm]?)?|highest|hoechste[nrsm]?|full|vollem|vollen) ${LEVER}`,
  { k: 'lev', fig: 'most' },
);
rule(
  `(?:(?:with|mit|at|and|und|but) )*(?:no|without|ohne|kein(?:e[nmrs]?)?|zero|not|unleveraged|ungehebelt) ?(?:any |jeden )?${LEVER}|unleveraged|ungehebelt`,
  (_h, b) => ({ k: 'lev', fig: made(b, 'X', 10n ** 18n) }),
);
rule(`double (?:it|that|this)(?: up)? (?:with|by|using|through|on) ${LEVER}`, (_h, b) => ({
  k: 'lev',
  fig: made(b, 'X', 2n * 10n ** 18n),
}));

// ---- what it may lose
const LOSE =
  '(?:risk(?:ing|ed)?|riskier(?:e|en|t)?|risikier(?:e|en|t)?|willing to lose|ready to lose|ok(?:ay)? (?:with )?losing|happy to lose|prepared to lose|can lose|may lose|lose at most|lose max(?:imum)?|only lose|not lose more than|dont (?:want to|wanna) (?:lose|risk) more than|max(?:imum|imal|imale[rsnm]?)? (?:loss|risk|verlust|risiko)|verlust|verlieren|verliere|verlier|risiko|einsatzrisiko|risk per trade|loss limit|afford to lose|can stomach losing|aufs spiel setzen|verschmerzen|verkraften|losing(?: at)? (?:max|most))';
const ACCOUNT =
  '(?:(?:,|of|from|vom|von|der|des|dem|meines|meiner|meinem|mein|my|the|total|whole|entire|ganzen|gesamten|free|freien|freiem|freies|available|verfuegbaren|verfuegbares|remaining|restlichen|in|im|on|left|spare|overall|trading|frei|cash|was|ich|noch|hab) )*(?:whats (?:free|left|available)|what is (?:free|left)|what i have(?: (?:free|left))?|was (?:noch |ich |da )*(?:frei|uebrig|verfuegbar)(?: hab(?:e)?)?(?: (?:ist|is))?|was ich (?:noch )?(?:frei )?hab(?:e)?|account(?: balance| value| size)?|equity|balance|portfolio|kontos?|money|cash|capital|kapitals?|bankroll|depots?|geld(?:es|s)?|guthabens?|funds?|stack|buying power|vermoegens?|kohle|frei(?:e[snm]?)?|budgets?|net worth|savings|ersparnisse|port|bankrolls|dry powder)(?: (?:i have|i got|ich hab|frei|free|available|left|over|uebrig|verfuegbar|das ich hab))*';
rule(
  `(?:(?:im|i|ill|we|ich|want to|wanna|will|and|und|with|mit|a|an|only|nur|just|to|so|dass|that|,|let me|id|moechte|would like|like|may|kann|darf|soll|the|my|mein|bin|bereit|zu|am|maximal|ein|einem|einen|dabei|for|on this one) )*${LOSE}(?: (?:of|is|at|about|max|maximal|maximum|only|up to|just|hoechstens|like|around|von|bei|no more than|at most|nur|mit|mein(?:es|er|em)?|ist|i|ich|am|to|dabei|not more than|bis zu|a|exactly|genau|the|sagen wir|ca|etwa|=|,))* ${N}(?: ${ACCOUNT}| (?:max|risk|risiko|riskieren|risikieren|verlieren|at most|hoechstens|maximal|on it|on this|dabei|auf dem trade|on the trade|total|if (?:it|im) (?:goes )?wrong))*`,
  (hit) => ({ k: 'risk', fig: lastFig(hit)! }),
);
rule(
  `(?:(?:with|mit|at|max|maximal|hoechstens|nur|only|a|an|ich|dass|so|to|einem|of|no|not|nicht|more|mehr|than|als|most|up|bis|zu|under|unter|wie) )*${N}(?: (?:max|maximum|maximales?|of|an|am|at|dollar|is|ist|that|die|i|the|my|on|mag|will|moechte|darf|kann|soll|ich|dabei|da|nicht|hier|insgesamt|auf keinen fall|nie|want to|wanna|dont|cant|to))* (?:afford to lose|on the line|at stake|aufs spiel(?: setzen)?|auf dem spiel|can lose|to lose|risk(?:ed|ing|o)?|risiko|verlust|loss max|at risk|verliere|verlieren|riskieren|risikieren|max loss|verlust max)(?: ${ACCOUNT}| (?:darf|kann|will|moechte|will ich|at most|hoechstens|maximal|per trade|pro trade))*`,
  (hit) => ({ k: 'risk', fig: lastFig(hit)! }),
);

// ---- how much of the money there is
rule(`(?:(?:with|mit|for|fuer|use|using|nimm|take|about|around|like|etwa|worth|put|the|of|an) )*(?:C|S)\\d+ (?:${ACCOUNT})`, (hit) => ({
  k: 'size',
  fig: figIn(hit)!,
  free: true,
}));
rule(
  `(?:(?:with|mit|for|use|using|put|ich|geh|i|im|go|going|gehe|komplett|full|voll) )*(?:all in|allin|all my|everything i (?:have|got|own)|everything|allem was (?:ich hab(?:e)?|frei ist|da ist|geht)|alles was (?:ich hab(?:e)?|frei ist|da ist|geht|ich noch hab)|alles|all|all of|mein ganzes|meinem ganzen|das ganze|the rest of|den rest von|remaining|restliche[ns]?|my entire|my whole|full|ganzes|gesamtes|whole) ${ACCOUNT}|(?:(?:i|im|ich|go|going|geh|gehe|und|and|just|einfach|komplett|bin|lets|lass) )*(?:all in|allin)(?: (?:gehen|geht|gehn))?|(?:mit |with )?(?:allem|everything|alles) ?,? (?:was|thats|that is|what is|whats|i have|das) (?:ich |noch |i |is |da )*(?:frei|free|available|left|uebrig|verfuegbar|hab|habe|have|got|da)(?: (?:ist|is|hab|habe|have))?`,
  (_h, b) => {
    b.taken.figures.push({ is: 'S', v: 10n ** 18n, or: [] });
    return { k: 'size', fig: b.taken.figures.length - 1, free: true };
  },
);

/** "A tenth of a bitcoin", "half a sol": of one coin. */
rule('(S\\d+) (?:of |von |vom )?(?:a|an|one|N\\d+|einen?|einem|nem|nen|ne)(?: (?:ganzen?|whole|single))? (M\\d+)', (hit, b, before) => {
  if (/(?:^| )(?:close|sell|verkauf\w*|schliess\w*|reduc\w*|trim)(?: \w+){0,2}$/.test(before)) return null;
  return `Z${b.marks.push({ k: 'size', fig: num(hit, /S(\d+)/)! }) - 1} M${coinIn(hit)}`;
});
rule('C\\d+ (?:davon|of (?:it|that|this|them|those)|von dem geld)', (hit, b) =>
  b.marks.some((m) => m.k === 'have') ? { k: 'size', fig: figIn(hit)!, free: true } : null,
);
rule(`hedge(?:n|d)?(?: (?:mal|${ART}|bitte|please|against))* ${M}(?: (?:${NOUN}|long|short))*(?: (?:with|mit|by|durch))?`, { k: 'skip' });

rule(
  '(?:cover|buy back|buy it back|eindecken|decken|zurueckkaufen|covern)(?: (?:it|at|bei|around|um|zu|for|the lot|all|again|ihn))* [ND]\\d+(?! (?:(?:of|worth|von) )*(?:M\\d|Z\\d|coins?|worth|of|dollars))',
  (hit, b, before) => (b.marks.length > 0 && /short/.test(before) && /[ND]\d/.test(before) ? { k: 'exit', at: lastFig(hit)! } : null),
);
// ---- which of the trades that are open
const TRADES =
  '(?:trades?|positions?|positionen|posis?|ones?|bags?|coins?|stuff|things?|zeugs?|krams?|sachen|dinger|holdings?|investments?|bets|deals|plays|shares|stocks|aktien)';
const RED =
    '(?:costing me(?: money)?|hurting(?: me)?|bleeding(?: me)?|not doing (?:well|good|great)|doing badly|unprofitable|loss making|showing a loss|at a loss|with a loss|mit verlust|sinking|tanking|behind|losing(?: money)?|loses(?: money)?|lost|red|in the red|down|under ?water|in (?:the )?(?:minus|loss)|negative|im minus|im verlust|rot|im roten|minus|verlust|verlust (?:macht|machen)|miese|in den miesen|verliert|verlieren|hinten|not working|bleeding|going down|losers?|schlecht laeuft|schlecht laufen)',
  GREEN =
    '(?:doing (?:well|good|great)|showing (?:a )?(?:profit|gain|green)|at a profit|with a (?:profit|gain)|ahead|mit gewinn|profitabel|winning|making (?:me )?(?:money|profit|a profit)|makes (?:me )?(?:money|profit)|green|in the green|up|in (?:the )?(?:profit|plus|money)|profitable|positive|im plus|im gewinn|gruen|im gruenen|plus|gewinn|gewinn (?:macht|machen|bringt)|profit|gut laeuft|gut laufen|winners?|gewinnt)',
  THAT =
    '(?:that|thats|that is|that are|which|which is|which are|who|who are|was|die|das|is|are|ist|sind|gerade|grad|currently|right now|im moment|momentan|its|i am|im|ich|bin|hab|i have|alles|just|only|noch|jetzt|now|steht|stehen|gone|has|have|been|only|da|hier|here)';
const ONE = `(?:(?:the|my|den|die|das|meinen?|dem|one|trade|position|coin|thing|der|open|offenen?) )+`;
rule(
  `${ONE}(?:(?:that|thats|which|is|der|die|das) )*(?:losing (?:the |me the )?most|losing most|down (?:the )?most|biggest loser|worst(?! (?:open |running |offene\\w* )?(?:longs?|shorts?|winners?|losers?|gewinner|verlierer)(?: |$))(?: (?:one|trade|position|performer))?|am meisten (?:verliert|im minus(?: ist)?|verloren hat)|groessten? verlierer|schlechteste[nrsm]?(?: (?:trade|position))?|groessten? verlust(?: hat)?|deepest in the red|most (?:underwater|down|in the red))`,
  { k: 'which', which: 'worst' },
);
rule(
  `${ONE}(?:(?:that|thats|which|is|der|die|das) )*(?:(?:up|winning|making) (?:the |me the )?most(?: money| profit)?|biggest winner|best(?: (?:one|trade|position|performer))|am meisten (?:gewinnt|im plus(?: ist)?|gewinn(?: hat| macht)?)|groessten? gewinner|beste[nrsm]?(?: (?:trade|position))|groessten? gewinn(?: hat)?)`,
  { k: 'which', which: 'best' },
);
rule(`${ONE}(?:biggest|largest|groesste[nrsm]?)(?: (?:one|trade|position|bag|holding))`, { k: 'which', which: 'biggest' });
rule(`${ONE}(?:smallest|kleinste[nrsm]?)(?: (?:one|trade|position|bag|holding))`, { k: 'which', which: 'smallest' });
const FAR =
    '(?:(?:by|about|like|around|roughly|almost|nearly|over|more than|at least|um|etwa|ca|circa|rund|fast|ueber|mehr als|mindestens|another) )*',
  SITS =
    '(?:(?:im|i am|its|it is|thats|theyre|we are|were|was|is|are|ich bin|bin|bin ich|liege?|lieg ich|liege ich|steht|stehen|stehe|steh|ist|sind|es ist|er ist|since its|already|schon|gerade|grad|currently|now|only|just|the (?:whole )?market|der (?:ganze )?markt|alles|everything|M\\d+|heute|today) )+';
// "I'm down 5 %", "the market is up 4 percent today": how it stands. "All positions down 5 %": which ones, and nobody can tell here.
rule(
  `${SITS}(?:up|down|im plus|im minus|in the red|in the green|in profit|im gewinn|im verlust|plus|minus) ${FAR}C\\d+|${SITS}${FAR}C\\d+ (?:up|down|im plus|im minus|in the red|in the green|in profit|im gewinn|im verlust|plus|minus|ahead|hinten|vorne)`,
  (hit, _b, before) =>
    /(?:^| )(?:all|every|alle|everything|positions?|positionen|trades?|that|which|die|whatever|anything|if|wenn|when|once|sobald) $/.test(
      `${before} `,
    ) ||
    (/^(?:alles|everything) /.test(hit) && !/(?:is|ist) /.test(hit))
      ? null
      : coinIn(hit) !== null && !/ (?:im|its|it|they|ich|bin|ist|is|are) /.test(` ${hit}`)
        ? null
        : coinIn(hit) === null
          ? { k: 'skip' }
          : { k: 'talk', coin: coinIn(hit) },
);
rule(
  `(?:up|down|im plus|im minus|in the red|in the green|in profit|im gewinn|im verlust) ${FAR}C\\d+|C\\d+ (?:im plus|im minus|in the red|in the green|in profit|im gewinn|im verlust)`,
  (_h, _b, before) =>
    /(?:^| )(?:trades?|positions?|positionen|posis|everything|all|alle|alles|ones|losers|winners|coins|that are|which are|that is|thats|was|die|whatever|anything) $/.test(
      `${before} `,
    )
      ? { k: 'odd' }
      : null,
);
rule(
  '(?:my |the |mein |das |der )?(?:phone|battery|laptop|akku|handy|batterie|telefon)(?:s)?(?: (?!(?:[ZM]\\d|if|when|wenn|sobald))[a-z]+){0,5} (?:C|N)\\d+(?: (?:left|akku|battery|charge|uebrig|noch))?|C\\d+ (?:battery|akku|batterie|charge)(?: (?:left|uebrig|noch|hab ich))*',
  { k: 'skip' },
);
/** "Before I lose reception": why, and nothing to do. */
rule(
  '(?:before|bevor|ehe|damit|so that|just so|so)(?= (?:i|we|it|its|they|you|ich|es|wir|die|der|das|sie|er|mir|things|everything|my|the|this|that|everyone) (?!(?:Z|M|N|D|C)\\d))',
  (hit, _b, _before, after) =>
    /^so$/.test(hit) && !/^ (?:i|we|ich|wir) (?:can|dont|kann|nicht|will|have|wont)\b/.test(after) ? null : ' weil ',
);
/** "All my winning stocks": a kind of market, whatever else is said about them. "Coins" is what many call any trade. */
export const kindOf = (w: string): Group | null =>
  /^(?:stocks?|shares|aktien\w*|equities)$/.test(w)
    ? 'stock'
    : /^(?:crypto\w*|krypto\w*|cryptos)$/.test(w)
      ? 'crypto'
      : /^(?:metals?|edelmetall\w*)$/.test(w)
        ? 'metal'
        : /^(?:commodit\w*|rohstoff\w*)$/.test(w)
          ? 'commodity'
          : /^(?:indices|indexe?s?)$/.test(w)
            ? 'index'
            : /^(?:currenc\w*|waehrung\w*|forex|fx)$/.test(w)
              ? 'currency'
              : null;
const GROUPS =
  '(?:losers?|verlierer[n]?|winners?|gewinner[n]?|longs?|shorts?|red (?:ones?|trades?|positions?)|green (?:ones?|trades?|positions?)|(?:losing|winning|profitable|long|short) (?:ones?|trades?|positions?)|roten|gruenen|verlustpositionen|gewinnpositionen|(?:roten|gruenen) (?:positionen|trades?))';
const groupIn = (hit: string): Group | null => {
  const t = ` ${hit} `,
    side = / long/.test(t) ? 'longs' : / short/.test(t) ? 'shorts' : null,
    made = / (?:losers?|verlierer\w*|red|roten|losing|verlust\w*) /.test(t)
      ? 'losing'
      : / (?:winners?|gewinner\w*|green|gruenen|winning|profitable|gewinn\w*) /.test(t)
        ? 'winning'
        : null;
  return side && made ? null : (made ?? side);
};
rule(
  `(?:(?:,|and|und|but|aber) )*(?:except(?: for| from)?|but(?: not)?|and not|apart from|other than|besides|excluding|save for|ausser|bis auf|aber nicht|nur nicht|only not|just not|spare|leave|keep|behalt(?:e|en)?|lass(?:e|en|t)?)(?: (?:for|from|the|my|all|any|those|these|die|den|der|das|meinen?|alle|of|running|on|open))* (?:M\\d+ (?:and|und|&) (?:(?:the|my|die|den|meinen?) )*)?${GROUPS}(?: (?:and|und|&) (?:(?:the|my|die|den|meinen?) )*(M\\d+))?(?: (?:run|running|open|alone|as is|laufen|offen|stehen|weiter|weiterlaufen|in ruhe|drin|on|in|be|there|untouched))*`,
  (hit, _b, before, after) => {
    const of = groupIn(hit),
      keeps = /(?:^| )(?:spare|leave|keep|behalt\w*|lass\w*) /.test(` ${hit}`);
    // "Let my longs run" without a word about the others asks for nothing.
    if (
      !of ||
      (keeps &&
        !/(?:rest|others?|everything|all|alles|anderen|uebrigen|close|zu|dicht|schliess\w*|sell|verkauf\w*|Z\d+)(?= |$)/.test(
          `${before} ${after}`,
        ))
    )
      return null;
    if (
      / but /.test(` ${hit}`) &&
      !/ but not /.test(` ${hit}`) &&
      !/(?:all|everything|alles|every\w*|positions?|trades?|Z\d+) $/.test(`${before} `)
    )
      return null;
    const coins = [...hit.matchAll(/M(\d+)/g)].map((m) => Number(m[1]));
    return { k: 'but', coins, of };
  },
);
// "Die Verlierer lass ich laufen": the others are to be closed.
rule(
  `(?:(?:the|my|die|den|der|meinen?|alle) )*${GROUPS} (?:lass(?:e|en|t|ts|st)?|bleibt|bleiben|stays?|can stay|can run|behalt(?:e|en)?|keep|kann|koennen|duerfen|darf|sollen|soll)(?: (?:sie|ich|bitte|du|mal|ma|noch|einfach|wir|aber|auch|erstmal|bleiben|weiter|i|on))*(?: (?:laufen|stehen|offen|drin|bleiben|run|running|open|be|alone|in ruhe|weiterlaufen))+`,
  (hit, _b, before, after) => {
    const of = groupIn(hit);
    return of &&
      /(?:rest|others?|everything|all|alles|anderen|uebrigen|close|zu|dicht|schliess\w*|sell|verkauf\w*|machst?|Z\d+)(?= |$)/.test(
        `${before} ${after}`,
      )
      ? { k: 'but', coins: [], of }
      : null;
  },
);
rule(
  `(?:(?:that|which|die|was|thats|whats) )?(?:(?:are|is|sind|ist) )?(?:isnt|arent|not|non|nicht|nich)(?: (?:in|im|in the|currently|gerade|yet|noch|making|making any|making me))* (?:${RED}|${GREEN})(?: (?:sind|ist|are|is|${TRADES}))*`,
  (hit, _b, before) => {
    if (!/(?:all|every\w*|alle\w*|positions?|positionen|trades?|ones|anything|whatever|the|my|die|meine) $/.test(`${before} `)) return null;
    const red = new RegExp(` ${RED}(?= |$)`).test(hit.replace(/^.*?(?:isnt|arent|not|non|nicht|nich)/, ''));
    return [
      { k: 'which', which: 'all' },
      { k: 'but', coins: [], of: red ? 'losing' : 'winning' },
    ];
  },
);
const RANKS = '(?:biggest|largest|groesste\\w*|smallest|kleinste\\w*|worst|schlechteste\\w*|best|beste\\w*)',
  rankOf = (hit: string): Group =>
    /(?:biggest|largest|groesst)/.test(hit)
      ? 'biggest'
      : /(?:smallest|kleinst)/.test(hit)
        ? 'smallest'
        : /(?:worst|schlechtest)/.test(hit)
          ? 'worst'
          : 'best';
rule(
  `(?:(?:the|my|den|die|das|der|dem|mein\\w*|one|of|open|single) )+${RANKS} (?:(?:open|performing|running|offene\\w*|laufende\\w*) )*(longs?|shorts?|winners?|losers?|gewinner|verlierer|(?:trade|position|one|bag|bet|coin)(?= |$))(?: (?:trade|position))?`,
  (hit) => {
    const of = groupIn(hit.replace(new RegExp(RANKS), ''));
    return { k: 'which', which: rankOf(hit), ...(of ? { also: [of] } : {}) };
  },
);
rule(
  `(?:(?:the|my|all|any|every|die|der|den|das|alle\\w*|mein\\w*|open|offenen?|of) )+(losing|losers|red|rote\\w*|winning|green|gruene\\w*|profitable) (longs?|shorts?)(?: (?:trades?|positions?|positionen))*`,
  (hit) => {
    const made = /(?:losing|losers|red|rote)/.test(hit) ? 'losing' : 'winning',
      side = / long/.test(hit) ? 'longs' : 'shorts',
      several = / (?:longs|shorts|trades|positions|positionen)(?= |$)/.test(hit) || / (?:all|every|alle\w*) /.test(` ${hit}`);
    return { k: 'which', which: made, also: [side], ...(several ? {} : { one: true as const }) };
  },
);
// "All my stocks", "die Krypto-Positionen".
rule(
  `(?:(?:all|any|every|the|my|of|open|alle\\w*|die|der|den|mein\\w*|offenen?|only|just|nur|saemtliche\\w*) )+(?:(?:positions?|positionen|trades?|the ones|ones|diejenigen) ?,? ?)?(?:(?:that are|which are|that is|die|in|the ones that are|the) ?)*(stocks?|shares|aktien|crypto|cryptos|crypto currencies|krypto\\w*|metals?|edelmetalle?|commodities|rohstoffe?|indices|indexe?s?|currencies|coins|holdings)(?:(?: (?:positions?|positionen|trades?|ones|bags|stuff|zeug|only|nur|sind|are|bets))*)`,
  (hit, _b, before, after) => {
    const w =
      / (stocks?|shares|aktien|crypto\w*|krypto\w*|metals?|edelmetall\w*|commodities|rohstoff\w*|indices|index\w*|currencies|coins|holdings)/.exec(
        ` ${hit.replace(/crypto currencies/, 'crypto')}`,
      )![1]!;
    if (
      !/ (?:all|any|every|alle\w*|saemtliche\w*|positions?|positionen|trades?|ones|only|nur) /.test(` ${hit} `) ||
      /^ (?:worth|of (?:M|Z))/.test(after)
    )
      return null;
    if (/coins|holdings/.test(w)) return { k: 'which', which: 'all', also: ['coins'] };
    const of: Group = /^(?:stock|share|aktien)/.test(w)
      ? 'stock'
      : /^(?:cr|kr)ypto/.test(w)
        ? 'crypto'
        : /metal/.test(w)
          ? 'metal'
          : /^(?:commod|rohstoff)/.test(w)
            ? 'commodity'
            : w.startsWith('ind')
              ? 'index'
              : 'currency';
    void before;
    return { k: 'which', which: 'all', also: [of] };
  },
);
const scoped = (what: string, which: 'losing' | 'winning'): void => {
  rule(
    `(?:(?:of|from|von|vom|aus|on|bei|in) )*(?:(?:whatever|whatevers|everythings|whats|whichever|everything|anything|every|each|all|alle[ns]?|allem|allen|alles|any|the|those|these|both|beiden?|N\\d+|my|meine[nr]?|die|den|der|was|jede[nrsm]?|open|offenen|of|zu|dicht|raus|${TRADES}|(?:trade|position)) ?,? )+(?:${THAT} )*${what}(?: (?:ist|sind|is|are|${TRADES}|right now|gerade|at the moment|today|heute|steht|stehen|macht|laeuft|grad|im moment|money|trades?|positions?))*`,
    (hit) => {
      // "Bei 78 mit Gewinn raus": a price, and what comes of it.
      if (/(?:^| )(?:at|bei|zu|um|ab|from) N\d/.test(hit) && !/(?:trades|positions|positionen|winners|losers|gewinner|verlierer)/.test(hit))
        return null;
      // "The down day", "all in", "my long is down" name no group.
      if (
        !/(?:each|both|beide|ones|trades|positions|positionen|posis|coins|bets|plays|N\d|whats|whatever|whichever|everything|anything|every|all|alle|any|those|these|was|jede|losers|winners|loser|winner|losing|winning|verlierer|gewinner)/.test(
          hit,
        )
      )
        return null;
      if (
        /^(?:(?:the|my|den|die|der|meinen?|bei|on|vom|of|that|dem|beim) )*(?:loser|winner|verlierer|gewinner|(?:losing|winning) (?:trade|position|one))(?: (?:trade|position|one))?$/.test(
          hit,
        ) &&
        !/^(?:die|meine|alle|the \w+s)/.test(hit)
      )
        return { k: 'which', which, one: true };
      return / (?:zu|dicht|raus) /.test(hit)
        ? [
            { k: 'act', act: 'close' },
            { k: 'which', which },
          ]
        : { k: 'which', which };
    },
  );
};
scoped(`(?:${RED}|verlierer[n]?|losers?|losing|loser)`, 'losing');
scoped(`(?:${GREEN}|gewinner[n]?|winners?|winning|winner)`, 'winning');
rule(
  `(?:(?:the|my|alle|all|die|meine|of|every) )*(?:losers|verlierer|(?:losing|red|unprofitable|losing|bad|rote) (?:trades|positions|ones|bets|bags|coins|plays|positionen)|verlustpositionen|verlusttrades|roten(?: ${TRADES})?|verlierenden(?: ${TRADES})?)`,
  { k: 'which', which: 'losing' },
);
rule(
  `(?:(?:the|my|alle|all|die|meine|of|every) )*(?:winners|gewinner|(?:winning|green|profitable|good|gruene) (?:trades|positions|ones|bets|bags|coins|plays|positionen)|gewinnpositionen|gewinntrades|gruenen(?: ${TRADES})?|profitable (?:trades|positions|ones))`,
  { k: 'which', which: 'winning' },
);
for (const [side, words] of [
  [
    'longs',
    '(?:longs|long (?:trades|positions|positionen|ones|posis|bets|seite)|longpositionen|longtrades|(?:positionen|trades) auf steigende[nr]? kurse|positions that (?:go|are) long)',
  ],
  [
    'shorts',
    '(?:shorts|short (?:trades|positions|positionen|ones|posis|bets|seite)|shortpositionen|shorttrades|(?:positionen|trades) auf fallende[nr]? kurse|positions that (?:go|are) short)',
  ],
] as const)
  rule(
    `(?:(?:of|from|von|aus|bei|on|all|alle[nr]?|every|my|the|die|den|meine[nr]?|open|offenen|saemtliche|just|nur|only|both) )*${words}`,
    { k: 'which', which: side },
  );
for (const side of ['long', 'short'] as const)
  rule(
    `(?:(?:everything|all|anything|whatever|alles|whats|ones|those|trades|positions|the|every(?: single)? (?:trade|position)|(?:alle )?positionen|von|of) )+(?:(?:that|thats|where|which|was|wo|worin|im|i am|ich|is|are|ist|sind|we are|were|i|went|open|gerade|grad|currently) )*${side}(?: (?:on|in|bin|ist|sind|steht|liegt|gegangen|bin ich|at the moment|right now|gerade))*`,
    (hit) =>
      /(?:everything|all|anything|whatever|alles|whats|ones|those|trades|positions|positionen|every)/.test(hit)
        ? { k: 'which', which: `${side}s` }
        : null,
  );
const LEFT =
  '(?:open|alone|running|offen|laufen|stehen|weiter laufen|einfach laufen|liegen|drin|in|be|as is|there|weiterlaufen|leben|untouched|in ruhe|the way it is)';
rule(
  `(?:(?:,|and|und|but|aber|only|just|nur) )*(?:(?:leave|keep|let|lass(?:e|t|en)?|behalt(?:e|en)?)(?: (?:sie|ich|mir|bitte|please|the|my|den|die|das|der|mein(?:e[nr]?)?|aber|only|just|nur|mal|du|einfach))* (?:(?:${M})(?: (?:and|und|&) (?:the |den |die |das )*${M})*|longs?|shorts?|rest|(?:the )?others?|losers?|loser|verlierer|winners?|gewinner|die anderen)(?: (?:${NOUN}|long|short))*(?: ${LEFT})+|(?:(?:the|den|die|das|der|my|mein(?:e[nr]?)?) )*(?:(?:${M})(?: (?:and|und|&) (?:the |den |die |das )*${M})*|longs?|shorts?|losers?|verlierer|winners?|gewinner|rest)(?: (?:${NOUN}|long|short))* (?:(?:lass(?:e|en|t)?|bleibt|bleiben|stays?|can stay|behalt(?:e|en)?|keep|kann bleiben|soll bleiben)(?: (?:sie|ich|bitte|du|mal|noch|einfach|wir|aber|auch|erstmal|bleiben|weiter))*(?: ${LEFT})?|(?:soll|sollen|kann|koennen|darf|duerfen|can|should)(?: (?:sie|ich|bitte|du|mal|noch|einfach|wir|aber|auch|erstmal|bleiben|weiter|stay))* ${LEFT}))`,
  (hit) => {
    const of = groupIn(hit.replace(/M\d+(?: (?:long|short))?/g, '')),
      coins = [...hit.matchAll(/M(\d+)/g)].map((m) => Number(m[1]));
    return { k: 'but', coins, ...(of ? { of } : / (?:rest|others?|anderen) /.test(` ${hit} `) ? { rest: true as const } : {}) };
  },
);
// "All but 20 % of it": so much stays.
rule(
  '(?:(?:close|sell|get rid of|dump|verkauf\\w*|schliess\\w*) )?(?:all|everything|alles|ganz\\w*)(?: of (?:it|Z\\d+|M\\d+))? (?:but|except|bis auf|ausser)(?: (?:for|about|a|an|the last|die letzten|letzte\\w*|ein\\w*|das|die|roughly|etwa))* ([SCN]\\d+)',
  (hit, b, _before, after) =>
    /(?:everything|alles)/.test(hit) && /^ (?:(?:of|von|vom|my|the|meine\w*|den|dem) )*(?:M|Z)\d/.test(after)
      ? { k: 'odd' }
      : [
          b.marks.length && /^(?:close|sell|get|dump|verkauf|schliess)/.test(hit) ? { k: 'act', act: 'close' } : { k: 'act', act: 'close' },
          { k: 'left', fig: lastOf(hit) },
        ],
);
rule(
  '(?:all|alles|everything|the whole lot|ganz|komplett|the whole|the entire) (?:of|von|vom)(?= (?:(?:the|my|den|dem|der|mein\\w*|our) )*(?:M|Z)\\d)',
  { k: 'part', fig: 'all' },
);
rule(
  `(?:keep|leave|hold(?: on ?to)?|retain|spare|behalt(?:e|en)?|lass(?:e|en|t)?)(?: (?:me|mir|only|just|nur|sie|ich|den|die|das|der|the|my|mein\\w*|open|offenen?|mal|bitte|please|running))* ${M}(?: (?:${NOUN}|longs?|shorts?|open|running|offen|in|on|laufen|stehen|as is))*(?:(?: (?:and|und|&|,))+ (?:(?:the|my|den|die|das) )*${M}(?: (?:${NOUN}|longs?|shorts?))*)?(?= (?:[^ ]+ ){1,10}(?:others?|rest|everything|all|alles|anderen?|else|alle)(?: |$))`,
  (hit) => ({ k: 'but', coins: [...hit.matchAll(/M(\d+)/g)].map((m) => Number(m[1])) }),
);
rule(
  `(?:(?:all|alle[ns]?|every|the|die|den|my|meine[nr]?|of|von|everything|jede[nrsm]?) )+(?:(?:open|offenen) )?(?:other|others|andere[nrsm]?|remaining|restlichen|uebrigen)(?! (?:way|side|direction|half|one|S\\d|haelfte|seite|richtung|trade|position|coin)(?: |$))(?: (?:${TRADES}|M\\d+))?|(?:everything|anything|alles|every ?one) (?:else|andere|uebrige)|the others|die (?:anderen|restlichen|uebrigen)(?: ${TRADES})?`,
  (hit) => (/M\d/.test(hit) ? null : { k: 'which', which: 'all', others: true }),
);
const ALL_OF = `(?:(?:of|from|on|bei|von|for|auf|fuer|in|my|the|,) )*(?:everything(?: (?:i (?:have|own|got)(?: open| in there)?|open|thats open|thats left))?|every(?: single)? (?:trade|position|one|thing|coin)|all(?: (?:of|my|the|open|current|active|them|it|these|those|that))*(?: (?:trades|positions|coins|stuff|things|holdings|bags|shares|stocks|ones|investments|it))|the (?:whole )?lot|all of (?:it|them)|my (?:whole|entire) (?:portfolio|account|book|stack|thing|bag)|the (?:whole|entire) (?:portfolio|account|book|thing)|my portfolio|the book|all|alles(?: (?:was (?:ich hab(?:e)?|offen ist|da ist|laeuft)|zusammen))?|allem|allen|alle[nrsm]?(?: (?:meine[nrsm]?|offenen|offene|open|aktuellen|laufenden|die|der|den|trades|positionen|positions|posis|sachen|coins|dinger|aktien|zusammen|deals))*|(?:jede[nrsm]?|saemtliche[nrsm]?)(?: (?:offene[nrsm]?|trades?|position(?:en)?|einzelne[nrsm]?))+|(?:das |mein(?:en|e|em)? )(?:ganze[nrsm]?|gesamte[nrsm]?|komplette[nrsm]?) (?:portfolio|zeugs?|depot|konto|kram|paket|ding|bestand)|mein portfolio|mein depot|meine positionen|meine trades|my positions|my trades|the positions|all together|beide(?: trades| positionen)?|both(?: (?:of them|trades|positions))?|die trades|die positionen)`;
rule(
  `${ALL_OF}(?: ,)? (?:except(?: for| from)?|but(?: not)?|apart from|other than|besides|excluding|save for|ausser|bis auf|ohne|nur nicht|nur|only not|aber nicht|and not|bar|minus)(?: (?:the|my|den|die|das|der|dem|mein(?:e[nmr]?)?|for|not|nicht))* ${M}(?: (?:${NOUN}|longs?|shorts?))*(?:(?: (?:and|und|,|&|or|oder|nor))+(?: (?:the|my|den|die|das|der|dem|mein(?:e[nmr]?)?))* ${M}(?: (?:${NOUN}|longs?|shorts?))*(?! (?:is|are|ist|sind|geht|will|goes)))*`,
  (hit) => [
    { k: 'which', which: 'all' },
    { k: 'but', coins: [...hit.matchAll(/M(\d+)/g)].map((m) => Number(m[1])) },
  ],
);
// "Die beiden lass ich laufen": which two?
rule(
  '(?:(?:the|my|die|den|meine|those|these|diese) )*(?:beiden?|both|two|zwei|N\\d+|other two|anderen beiden|Z\\d+)(?: (?:trades|positions|positionen|dinger|of them|davon))? (?:(?:lass(?:e|en|t|ts)?|koennen|duerfen|sollen|bleiben|behalt(?:e|en)?|stay|can|should)(?: (?:ich|i|wir|stay|run|noch|ruhig|aber|erstmal|einfach|mal))*)(?: (?:laufen|weiterlaufen|stehen|offen|drin|bleiben|run|running|open|be|alone))*(?= (?:[,.]|$))',
  (hit, b) => {
    const z = /Z(\d+)/.exec(hit);
    return z && b.marks[Number(z[1])]?.k !== 'each' ? null : { k: 'but', coins: [], rest: true };
  },
);
rule(
  '(?:leave|keep|let|lass(?:e|t|en)?|behalt(?:e|en)?)(?: (?:the|my|die|den|meine))* (?:rest|others|other ones|anderen|uebrigen|two|beiden|both)(?: (?:run|running|open|be|alone|laufen|stehen|offen|drin|as is|in ruhe))+',
  { k: 'but', coins: [], rest: true },
);
/** "All my longs except bitcoin": behind any of those. */
rule(
  `(?:(?:,|and|und|but|aber) )*(?:except(?: for| from)?|apart from|other than|besides|excluding|save for|ausser|bis auf|but not|aber nicht|nur nicht|only not|just not)(?: (?:the|my|den|die|das|der|dem|mein(?:e[nmr]?)?|for|not|nicht|bei|beim|on))* ${M}(?: (?:${NOUN}|longs?|shorts?))*(?:(?: (?:and|und|,|&|or|oder|nor))+(?: (?:the|my|den|die|das|der|dem|mein(?:e[nmr]?)?))* ${M}(?: (?:${NOUN}|longs?|shorts?))*(?! (?:is|are|ist|sind|geht|will|goes)))*`,
  (hit) => ({ k: 'but', coins: [...hit.matchAll(/M(\d+)/g)].map((m) => Number(m[1])) }),
);
rule(
  `(?:(?:the|den|die|das|other|andere[nr]?|all|alle[ns]?|everything|every(?:one)?) )+(?:rest|remainder|remaining(?: ${TRADES})?|others|restliche[nrsm]?(?: ${TRADES})?|andere[nr]?|else)|(?:what|was) ?(?:is|s)? (?:left|uebrig (?:ist|bleibt))`,
  { k: 'part', fig: 'rest' },
);

// "Für 200, ne, für 300": the last one counts.
rule(
  '(fuer|for|mit|with|about|so|etwa) ([NDS]\\d+(?: dollars?)?)(?: ,)?(?: (?:ne|nein|nee|noe|no|nope|quatsch|aeh|ach|oder|moment|sorry|wait|warte|halt|sag|sagen wir|lieber|doch|make it|,))+ (?:fuer|for|mit|with|about|so|etwa) (?=[NDS]\\d)',
  (hit) => `${hit.split(' ')[0]} `.trimEnd(),
);
// "150 against tesla", "bet 150 against tesla".
rule(
  `(?:to )?(?:bet|betting|wager|put|stake|gamble|go|wette?n?|setze?n?|setz|tippe?n?) ([ND]\\d+)(?: dollars?)? (?:against|gegen)(?= (?:the |die |den |das |der )?M\\d)`,
  (hit) => `short ${/[ND]\d+/.exec(hit)![0]} on`,
);
// "Close sol... wait, not sol, hype": the pause says nothing.
rule(
  `(?:, )?(?:halt|wait|moment|stopp?|warte|ne|nein|nee|no|nope|sorry|oh|ah|argh)(?: ,)? (?:not|nicht)(?= (?:the |den |die |das |der )?${M} ,)`,
  (hit) => `${hit.startsWith(',') ? ', ' : ''}not`,
);
// "The american one, not brent."
rule(
  `(?:(?:and|und|,|but|aber|also) )*(?:not|nicht|statt|anstatt|instead of|rather than|anstelle von|kein(?:e[nmrs]?)?)(?: (?:the|den|die|das|der|dem|in|on|auf|von|mein\\w*|my))* ${M}(?! (?:${NOUN} )?(?:kaufen|verkaufen|schliessen|anfassen))`,
  (hit) => ({ k: 'not', coin: coinIn(hit)! }),
);

// ---- a trade that is open, named by its market
const MINE =
  '(?:my|mein(?:e[nmrs]?)?|mei|our|unser(?:e[nmrs]?)?|existing|open|offene[nrsm]?|aktuelle[nrsm]?|current|laufende[nrsm]?|running)';
const THE = `(?:${MINE}|the|that|this|den|dem|die|der|das|beim|vom|am|im|zum|diese[nrsm]?|both)`;
rule(
  `(?:(?:on|of|in|from|for|bei|beim|von|vom|auf|fuer|am|im|zu|zum|to|at|into|aus|with|mit) )*(?:(?:${ART}|existing|offenen?) )*(?:(?:own|small|little|whole|entire|alten?|old) )*(?:long|short)(?: (?:position|trade|bet|posi|one))? (?:on|in|of|with|auf|bei|beim|von|vom|im|am|mit)(?: (?:${ART}))* ${M}(?: (?:${NOUN}))*`,
  (hit, _b, before) => {
    const side = / long /.test(` ${hit} `) ? 'long' : 'short',
      coin = coinIn(hit)!;
    // "My long on bitcoin" is there already; "a long on bitcoin" is wanted.
    if (new RegExp(`(?:^| )(?:${MINE}|beim|vom|am|zum) (?:\\w+ )*(?:long|short)`).test(hit)) return { k: 'held', side, coin };
    if (/(?:^| )(?:the|that|this|dem|der|die) (?:\w+ )*(?:long|short)/.test(hit) && !/(?:einen|nen|a|an) (?:long|short)/.test(hit))
      return { k: 'held', side, coin };
    void before;
    return null;
  },
);
rule(
  `(?:(?:on|of|in|for|bei|beim|vom|auf|fuer|am|im|zu|zum|to|at|into|with|mit|over) )*(?:${THE} )+(?:(?:whole|entire|full|damn|stupid|fucking|scheiss|bloede[nrsm]?|bloody|dreckige[nrsm]?|ganze[nrsm]?|komplette[nrsm]?|gesamte[nrsm]?|little|kleine[nrsm]?|big|grosse[nrsm]?|open|offene[nrsm]?|own|other|existing|losing|winning|good|poor) )*${M}(?: (?:${NOUN}|longs?|shorts?|long ?position|short ?position|here|da|itself))*`,
  (hit, b) => {
    const side = / longs?\b/.test(hit) ? 'long' : / shorts?\b/.test(hit) ? 'short' : null;
    // "The btc", "beim ether": a trade that is there, if there is one. Alone it says no more than the name.
    const m: Mark = {
      k: 'held',
      side,
      coin: coinIn(hit),
      ...(new RegExp(`(?:^| )${MINE} `).test(hit) || side || / (?:trade|position|one|thing|ding|bag|posi|investment|bet|stake)/.test(hit)
        ? { sure: true as const }
        : {}),
    };
    // "300 vom Bitcoin runter": out of it, and not into it.
    return /(?:^| )vom /.test(hit) ? `von Z${b.marks.push(m) - 1}` : m;
  },
);
rule(
  `(?:(?:on|of|in|from|for|bei|beim|von|vom|auf|fuer|am|im|zu|zum|to|at|into|aus|with|mit) )*${M} (?:trade|position|posi|bag|one|holding|holdings|investment|stake)`,
  (hit) => ({ k: 'held', side: null, coin: coinIn(hit), sure: true }),
);

rule(
  '(?:(?:on|of|bei|beim|vom|von) )?(?:vom|beim|am|aus dem|im|zum|the|my|den|dem|der|die|meinen?|meinem|this|that|diesen|beim) (?:(?:whole|ganzen|open|offenen) )*(long|short)(?: (?:position|trade|one))?(?! (?:on|auf|in|bei|M|Z|term|side|the|der|die|das|for|with|mit|squeeze))',
  (hit) => ({ k: 'held', side: /long/.test(hit) ? 'long' : 'short', coin: null, sure: true }),
);

// ---- the coins themselves, and not a trade on them
rule(
  '(?:(?:but|and|aber|und|sondern|,|just|nur|bitte|please|also) )*(?:not as a (?:trade|future|perp|position)|nicht als (?:trade|future|perp|position|hebel)|kein(?:en)? trade|no trade|the (?:actual|real) (?:coins?|thing|token)|actual coins?|real coins?|the coins? (?:itself|themselves)|die coins (?:selbst|selber|direkt)|den coin (?:selbst|selber|direkt)|echte(?:n|r)?(?: coins?)?|as (?:a )?coins?|als coins?|spot|on spot|im spot|am spot|zum (?:behalten|halten|liegenlassen)|to (?:keep|hold|hodl)|(?:for|to|into|in|in the|direkt|directly|straight|ins|direct)(?: (?:to|into|in))? (?:my |the |mein |das |ins )?wallet|(?:fuers|ins|fuer mein|in mein) (?:wallet|depot|portemonnaie)|zum aufheben|to stash|to hold onto|to hang on to|physisch|outright)(?: (?:sondern|but|the|die|den|coins?|selbst|selber|itself|themselves|direkt|actual|real|bitte|please|only|nur|and|und|kaufen|buy))*',
  { k: 'own' },
);
rule('(?:(?:as|als|a|an|einen?|einem|aber|but) )+(?:perp|perps|perpetual|future|futures)', { k: 'skip' });

rule(
  '(?:laufen|stehen|offen|drin|weiterlaufen|liegen) lass(?:en|t|e)?|(?:would|will|can|could|wouldnt) (?:you|ya|u|yer)(?=(?: (?:please|mate|bro|man|thanks|[.?!,]))* *$)',
  '',
);
// ---- one amount for several
rule(
  '(?:split|divide|spread|teil(?:e|en)?|verteil(?:e|en)?|aufteilen|aufgeteilt|share)(?= (?:[^ ,.]+ ){0,8}[NDCS]\\d)|(?<=[NDCS]\\d+ (?:[^ ,.]+ ){0,4})(?:split|divided|spread|aufgeteilt|verteilt|teilen|aufteilen)(?: (?:it|up|across|over|between|in|into|on|auf|zwischen|evenly|equally))*|(?:equally|evenly|gleichmaessig|zu gleichen teilen|half and half|half half|halb halb|haelftig|fifty fifty|N\\d+ N\\d+(?= (?:between|on|in|auf|zwischen|split)))(?: (?:between|among|across|zwischen|auf|in|into|over|on))*|(?:between|zwischen|among)(?= (?:[^ ,.]+ ){0,4}M\\d)',
  { k: 'split' },
);
// ---- each of several
rule(
  `(?:(?:at|for|bei|zu|fuer|um|hoechstens|maximal|mindestens|max|no more than|at most|einem|preis|von|a|price|of) )*${P} (?:a|per|the|pro|je|das|der|die|fuer (?:einen?|das|den)) (?:coin|unit|share|piece|token|ounce|barrel|stueck|unze|fass|aktie)`,
  (hit) => ({ k: 'limit', fig: lastFig(hit)! }),
);
rule(
  '(?:each|apiece|a piece|jeweils|je|pro (?:stueck|coin|trade)|per (?:coin|trade)|each of (?:them|those)|both|beide[nrsm]?|jede[nrsm]?)(?: (?:one|of them|of those|davon|von beiden|coin))*',
  { k: 'each' },
);

// ---- at once, at the price of now
rule(
  '(?:(?:at|zum|to|as|als|per|a|nen|einen|the|ne|eine|mit|with|by) )*(?:market(?: (?:price|order|buy(?= )|kurs))?|marktpreis|marktkurs|markt|marktorder|current (?:market )?price|aktuellen? (?:kurs|preis|marktpreis)|going rate|whatever (?:the price|it costs|price)|jetzigen (?:kurs|preis))(?! (?:is|ist|geht|goes|looks|crash|dumps?|pumps?))',
  (hit) => (/^(?:the )?(?:market|markt)$/.test(hit) ? { k: 'skip' } : hit.endsWith(' buy') ? 'buy' : { k: 'market' }),
);

// ---- the price it should happen at
const OR_BETTER =
  '(?: (?:or (?:better|less|lower|below|under|cheaper|higher|above|more)|oder (?:besser|weniger|drunter|darunter|tiefer|billiger|hoeher|drueber|mehr)|limit|max|maximum|maximal|hoechstens|apiece|each|a coin|a share|per share|per coin|pro stueck|das stueck|a pop|a piece|je(?: coin| stueck)?))?';
rule(
  `(?:(?:with|mit|a|an|at|bei|nem|einem|ein|nen|as|als|and|und|,|put|set|the|my|place|setz|zum|um|on|auf|use) )*(?:limit(?: (?:order|preis|price|kurs|buy|sell))?|entry(?: (?:price|preis|level))?|einstieg(?:skurs|spreis)?|einstiegs(?:preis|kurs)|kauflimit|buy limit|sell limit|limitpreis|limitkurs|kaufkurs|preislimit|price limit|price target entry)(?: (?:at|of|is|to|von|bei|auf|=|is|ist|around|about|um|ca|etwa|near|order|on|,|a|the|price|preis|here|for|zu|zum))* ${P}${OR_BETTER}`,
  // "Buy it at 1500 limit, 100 bucks": it belongs to what stands before it.
  (hit, _b, before) => (hit.startsWith('limit , ') && / (?:at|bei|zu|@) [ND]\d+$/.test(before) ? null : { k: 'limit', fig: lastFig(hit)! }),
);
rule(
  `(?:(?:at|bei|zu|um|on|auf|for|,|a|the|mit|with) )*${P} (?:limit|entry|als limit|as limit|as (?:a|the|my) limit|as (?:a|the|my) entry|als einstieg|einstieg|limit order|limitorder|als limitorder)`,
  (hit) => ({ k: 'limit', fig: lastFig(hit)! }),
);
rule(
  `(?:(?:but|and|aber|und|,|only|just|nur|erst|first|bitte|please|not|nicht|dann|then|wieder|again|jetzt|now|schon|already) )*(?:at|bei|@|zu(?:m)?(?: (?:preis|kurs)(?: von)?)?|ab|near|around|um|on (?:a|an|the|any) (?:pop|dip|bounce|rally|spike|drop|pullback|retrace|retracement|retest|wick|flush|move)(?: (?:up|down|back))? (?:to|into|at)|bei (?:einem )?(?:ruecksetzer|anstieg|ruecklauf|dip|rutsch|sprung) (?:auf|bis|zu)|for no more than|for less than|for under|not above|not over|no higher than|no more than|nicht ueber|nicht hoeher als|nicht mehr als|hoechstens (?:zu|bei)|maximal (?:zu|bei)|(?:zu|bei|fuer|um) (?:hoechstens|maximal|max|mindestens|wenigstens)|bis(?: maximal)?|up to|under|below|unter|above|over|ueber|down at|up at|back at|off|from|when its|sobald|at around|at about|so bei|so um|irgendwo bei|down to|bis auf|runter auf|a price of|(?:zu |bei )?einem (?:preis|kurs) von(?: (?:hoechstens|maximal|mindestens))?|kurs|preis|price|level|marke)(?: (?:about|around|like|a|the|price|preis|kurs|level|of|von|say|sagen wir|ungefaehr|etwa|circa|ca|rund|roughly|exactly|genau|der|die|dem|marke|mark|bei|at|so|so um die|um die))* ${P}${OR_BETTER}(?! (?:worth|coins|stueck|shares|dollars worth|of (?:it|M|them)|aktien|davon))`,
  (hit, b, before, after) =>
    // "Trim it by 0.005", "over 0.01 btc", "up to 200 sol": how much, and no price.
    (hit.startsWith('um ') &&
      /(?:trim|reduzier\w*|verring\w*|verklein\w*|kuerz\w*|kuerzen|Z\d+)(?: (?:mal|bitte|Z\d+|M\d+))*$/.test(before)) ||
    (/^ M\d/.test(after) && /(?:^| )(?:over|ueber|up to|bis|no more than|nicht mehr als|for|unter|under)(?: \w+)* [ND]\d+$/.test(hit))
      ? null
      : {
          k: 'limit',
          fig: lastFig(hit)!,
          ...(/ (?:under|below|unter|less|higher|above|over|ueber|more|bis|up|mehr)\b/.test(` ${hit}`) ? { edge: true as const } : {}),
          ...(/^(?:, )?(?:[a-z]+ )*um [ND]\d+$/.test(hit) && !/(?:erst|wieder|jetzt|schon|sobald|nur) /.test(hit)
            ? { um: true as const }
            : {}),
          ...(b.taken.figures[lastFig(hit)!]?.is === 'D' ? { money: true as const } : {}),
        },
);

// "I want 2 eth in dollars": what that is worth.
rule('(?<=[NS]\\d+ (?:of )?M\\d+ )(?:in|into|to|nach) (?:us )?(?:dollars?|usd|dollar|euros?|eur|money|geld)(?= (?:[,.?]|$))', {
  k: 'cant',
  what: 'worth',
});
// ---- what to do
const act = (a: Act, more: { weak?: true; way?: 'in' | 'out' } = {}): Mark => ({ k: 'act', act: a, ...more });
const WISH =
  '(?:(?:(?:i|ich|we|wir|lets|let us|let me|lemme|ill|we will|well|im|i am|id|you|du|sie|ihr|please|bitte|can you|could you|would you|will you|can we|kannst du|koenntest du|koennen sie|koennten sie|koennt ihr|wuerdest du|wuerden sie|go ahead and|go and|time to|zeit zu|gonna|going to|want to|wanna|would like to|like to|love to|need to|have to|gotta|trying to|try to|like|want|wuensche|will|moechte|moecht|mag|haette gern|haett gern|haette gerne|haett gerne|wuerde gern|wuerde gerne|wuerd gern|wuerd gerne|gern|gerne|gonna go|think ill|think i will|guess|now|jetzt|then|dann|mal|ma|just|einfach|so|ok|okay|also|auch|to|zu|be so kind as to|be so kind and|so freundlich|bereit|ready to|looking to|decided to|in the mood to|feel like|fancy|quickly|schnell|kindly|for me|fuer mich|mir|uns|me|us) )*)';

// Turning a trade round.
rule(
  `${WISH}(?:turn|spin|switch|swing|dreh(?:e|en|st)?|wende(?:n)?|kehr(?:e|en)?) (?:(?:the|that|my|this|den|die|das|mein\\w*|it|ihn|es|sie|open|whole|mal|bitte|${NOUN}|long|short|Z\\d+|M\\d+) )+(?:round|around|about|um|herum|the other way(?: round)?|upside down|on its head|ins gegenteil|andersrum|andersherum)(?: (?:for me|please|bitte))*`,
  (hit, b) => `Z${b.marks.push(act('flip')) - 1} ${/[ZM]\d+/.exec(hit)?.[0] ?? ''}`.trim(),
);
rule(
  '((?:M|Z)\\d+)(?: (?:long|short))? (?:umdrehen|drehen|flippen|flip|reverse|wenden|umkehren|rumdrehen|umgedreht)',
  (hit, b) => `Z${b.marks.push(act('flip')) - 1} ${/[ZM]\d+/.exec(hit)![0]}`,
);
rule(
  `${WISH}(?:flip|flipping|flippen|flippe|reverse|invert|umdrehen|umkehren|umflippen|turn around|drehe? um|dreh|drehe|switch|swap|wende|kehr)`,
  (hit, _b, _before, after) =>
    /(?:dreh|drehe|kehr|switch|swap|wende)$/.test(hit.trim()) &&
    !/ (?:um|around|side|sides|direction|to (?:a )?(?:long|short)|in (?:einen|nen|ein)? ?(?:long|short)|into (?:a )?(?:long|short)|auf (?:einen |nen )?(?:long|short)|ins gegenteil)(?= |$)/.test(
      after,
    )
      ? null
      : act('flip'),
);
rule(
  '(?:turn|make|change|convert|switch|mach|mache|wandel|wandle|aendere|aender)(?= (?:Z\\d+|M\\d+)(?: (?:M\\d+|long|short|trade|position))* (?:into|to|in|aus|zu|zum) (?:a |an |einen |einem |nem |nen |ein )?(?:long|short))',
  act('flip'),
);
rule(
  '(?:go(?:ing)? )?(?:the )?(?:other way(?: round| around)?|other side|opposite(?: way| side| direction)?|andere (?:seite|richtung)|ins gegenteil|gegenteil|gegenrichtung|andersrum|anders rum)',
  (hit, b, before) =>
    b.marks.some((m) => m.k === 'act' && m.act === 'flip') || /(?:^| )(?:dreh\w*)/.test(before)
      ? { k: 'skip' }
      : /^go|richtung|way|anders/.test(hit)
        ? act('flip')
        : null,
);

// Money that stands behind a trade.
const MARGIN = '(?:margin|collateral|sicherheit(?:en)?|sicherheitsleistung|sicherheitsmarge|marge|cushion|puffer|margins|margen)';
rule(
  `${WISH}(?:(?:add|put|pack|packe|leg|lege|gib|give|post|deposit|top up|schieb|schiebe|hinterleg|hinterlege|chuck|throw|stick|erhoeh|erhoehe|increase|more|mehr|noch|extra|another|zusaetzliche?|schiess|send|move|tu|mach|need|needs|braucht|brauche?|buy|kauf|bung|hau|steck) )+(?:(?:a |an |noch |nochmal |ma |mal |mir |bitte |another |extra |more |mehr |bit |bisschen |of |the |some |etwas |zusaetzliche? |up |weitere |auf |to |an |me |um )*)(?:${P} )?(?:(?:in |of |an |more |extra |mehr |als |as |dollars? |zusaetzliche |worth |the |weitere )*)${MARGIN}(?: (?:nach|drauf|rein|dazu|nachschiessen|to|on|in|into|zu|zum|zur|auf|for|fuer|hinzu|hinzufuegen|hinterlegen|nachlegen|worth))*`,
  (hit) => [act('margin', { way: 'in' }), ...(lastFig(hit) === null ? [] : [{ k: 'size', fig: lastFig(hit)! } as const])],
);
rule(
  `${WISH}(?:(?:take|remove|pull|withdraw|reduce|zieh|ziehe|nimm|hol|free up|get|lower|reduzier|senk|entzieh) )+(?:(?:a |an |back |out |off |away |mal |ma |mir |bitte |some |the |me |wieder |etwas )*)(?:${P} )?(?:(?:in |of |an |als |as |dollars? |from the |the |worth )*)${MARGIN}(?: (?:out|off|back|away|raus|ab|weg|from|of|von|vom|aus|zurueck|wieder|by|um|abziehen|rausnehmen))*(?: ${P}(?: (?:raus|out|ab|weg))?)?`,
  (hit) => [act('margin', { way: 'out' }), ...(lastFig(hit) === null ? [] : [{ k: 'size', fig: lastFig(hit)! } as const])],
);
rule(
  `(?:(?:with|mit|using|for|und|and|on|a|an|auf|fuer|putting|put|use|nimm) )*${P} (?:(?:of|in|an|als|as|my|mein\\w*|eigenes|own|dollars?|worth) )*(?:${MARGIN}|own (?:money|cash|funds)|my (?:money|cash)|meinem geld|eigenes geld|eigenem geld|eigenkapital|eigenen geld)(?: (?:on|in|into|fuer|for|auf))?`,
  (hit, _b, before, after) => {
    const rest = ` ${before} ${after} `;
    return !/ (?:more|mehr|extra|add|nach|noch|top)/.test(` ${hit}`) &&
      !/ (?:add|nachschiessen|nachlegen|dazu|drauf|remove|raus|top up|erhoeh\w*|increase) /.test(rest) &&
      (/ (?:long|longe|longen|short|shorte|shorten|buy|kauf|kaufe) /.test(rest) ||
        (_b.marks.some((m) => m.k === 'lev') && !_b.marks.some((m) => m.k === 'held' && m.sure)))
      ? { k: 'size', fig: lastFig(hit)!, own: true }
      : null;
  },
);
rule(
  `${P} (?:(?:more|extra|in|of|an|mehr|weitere|zusaetzliche|dollar) )*${MARGIN}(?: (?:more|mehr|nach|drauf|rein|dazu|nachschiessen|to|on|in|into|zu|zum|zur|auf|for|fuer|hinzu|hinzufuegen|hinterlegen|nachlegen))*`,
  (hit, _b, _before, after) =>
    / (?:off|out|raus|weg|abziehen|from|aus)(?= |$)/.test(after)
      ? [act('margin', { way: 'out' }), { k: 'size', fig: lastFig(hit)! }]
      : [act('margin', { way: 'in' }), { k: 'size', fig: lastFig(hit)! }],
);
rule(`(?:more|mehr|extra|add|increase|noch) ${MARGIN}`, act('margin', { way: 'in' }));

// Twice as big, half as big.
rule(
  `${WISH}(?:double(?: up| down)?(?: on)?|doubling(?: down| up)?(?: on)?|verdoppel(?:e|n)?|verdopple|verdoppelst|make (?=Z\\d+ (?:twice|double)))`,
  act('double'),
);
rule(
  '(?:doppelt so gross|doppelt so viel|twice (?:as big|the size|as much)|double (?:the )?size|aufs doppelte|auf das doppelte)(?: (?:machen|erhoehen))?',
  act('double'),
);
rule(`${WISH}(?:halve|halving|halbier(?:e|en|t|st)?|cut(?= (?:[^ ]+ ){1,4}in half))`, (_h, b) => {
  b.taken.figures.push({ is: 'S', v: 5n * 10n ** 17n, or: [] });
  return [act('close'), { k: 'part', fig: b.taken.figures.length - 1 }];
});
rule('in half|in die haelfte', { k: 'skip' });

// "Cut btc down to 20 %", "reduzier Solana auf 10": what stays.
rule(
  `${WISH}(?:reduce|trim|cut|shrink|scale|lighten|lower|get|take|bring|pare|slim|reduzier(?:e|en)?|verkleiner(?:e|n)?|verringer(?:e|n)?|kuerz(?:e|en)?|senk(?:e|en)?|fahr(?:e|en)?|bring(?:e|en)?|trimm(?:e|en)?|stutz(?:e|en)?)((?: (?:Z\\d+|M\\d+|down|back|runter|zurueck|position|size|the|my|it|den|die|das|es|mal|bitte|ganz|groesse|trade|long|short|to|bis))*?) (?:(?:down|back|runter|zurueck|only|bis) )*(?:to|auf)(?: (?:about|only|just|a|an|ein\\w*|around|etwa|ca|circa|genau|exactly|nur|noch|the|nem|half|maybe|like))* ([SCDN]\\d+)(?! (?:stop|limit|leverage|hebel))`,
  (hit, b, before) => {
    const fig = lastOf(hit),
      held = [...hit.matchAll(/ (Z\d+|M\d+)(?= )/g)].map((m) => m[1]!);
    // "Bring it down to 45,000" is about a price, "take btc to 50,000" as well.
    if (/^(?:.* )?(?:get|take|bring|lower|senk\w*) /.test(hit) && !/ [SC]\d+$/.test(hit)) return null;
    if (!held.length && !/[ZM]\d/.test(before)) return null;
    return [`Z${b.marks.push({ k: 'act', act: 'close' }) - 1}`, ...held, `Z${b.marks.push({ k: 'left', fig }) - 1}`].join(' ');
  },
);
// More of what is there.
rule(
  `${WISH}(?:add(?: (?:on|more|some|a (?:bit|little|touch)(?: more)?|another|onto|in|to it))*|adding(?: (?:to|more))?|top up|topping up|buy more(?: of)?|get more(?: of)?|grab more(?: of)?|scale in(?:to)?|pile (?:in|into|on)|nachkaufen|nachkauf(?:e)?|nachlegen|leg(?:e)? nach|kauf(?:e)? nach|aufstocken|stock(?:e)? auf|zukaufen|dazukaufen|dazu kaufen|draufpacken|nachladen|lad(?:e)? nach|erhoehen|increase|load up more|average (?:in|down|up))(?= )`,
  act('add'),
);

// Going out.
const OUTS = [
  'buy(?:ing)? to (?:close|cover)|(?:bye(?: bye)?|goodbye|good bye|tschuess|ciao|adios|farewell)(?= (?:to )?(?:(?:the|my|den|die|das|dem|mein\\w*) )*(?:Z|M)\\d)',
  'shut(?: (?:down|off))?|get(?:ting)? (?:shot|shut|free|loose|clear)(?: of)?(?= (?:Z|M|it|them|the|my|that))|be shot(?: of)?|see the back(?: of)?|let go(?: of)?(?= (?:Z|M|it|them|the|my))|pull the plug(?: on)?|pull out(?: of)?(?= (?:Z|M|the|my))|step out(?: of)?|hop out(?: of)?|jump out(?: of)?|cash(?:e|en|st)?(?: (?:mal|mir|bitte|ma|du))*(?= (?:die |the |den )?Z)|call it (?:a day|quits) (?:on|with)|wrap(?: up)?(?= (?:Z|M|the|my|it|everything))|wind (?:down|up)(?= (?:Z|M|the|my|it|everything))|sell (?:off|out of)|abandon|terminate|release|bail(?: out)?(?: (?:on|of|from))?|pack in|walk away from|im done with|i am done with|done with',
  'mach(?:e)? schluss mit|schluss mit|schluss machen mit|abwickeln|wickel(?:e|n)? ab|liquidieren|versilber(?:e|n)?|zu geld machen|hau(?:e)? weg|schmeiss(?:e)? weg|gib(?: mal)? ab|abgeben|abgestossen|den stecker ziehen(?: bei)?|zieh(?:e)? den stecker(?: bei)?|(?:kann|soll|muss|darf|sollte|koennen|sollen|muessen)(?: (?:jetzt|bitte|dann|ma|mal|auch|endlich|sofort|gleich))* (?:weg|raus|fort|dicht|zu)(?! (?:Z|M|den|die)\\b)|fliegt raus|rauswerfen|rausschmeissen|rausschmeiss(?:e)?|rauswurf',
  'close(?: (?:out|down|off|up))*',
  'closing(?: (?:out|down))*',
  'closen|closn|closet(?= (?:Z|M))|closed(?= (?:Z|M|everything|all))|closst|verscherbel(?:e|n)?|vertick(?:e|en)?|verhoeker(?:e|n)?|vercheck(?:e|en)?|verklopp?f?(?:e|en)?|raeum(?:e|en)?(?= (?:[^ ,.]+ ){0,4}(?:ab|leer))|(?:loes(?:e|en|t)?)(?= (?:[^ ,.]+ ){1,6}auf(?= (?:[,.]|und|and|$|aber|dann)))|(?:stoss(?:e|en)?|wickel(?:e|n)?|geb(?:e|en)?|gib)(?= (?:[^ ,.]+ ){1,6}ab(?= (?:[,.]|und|and|$|aber|dann)))|(?:steig(?:e|en)?)(?= (?:[^ ,.]+ ){1,6}aus(?= (?:[,.]|und|and|$|aber|dann)))|(?:nehm(?:e|en)?|nimm|hol(?:e|en|st)?|zieh(?:e|en)?|werf(?:e|en)?|wirf|schmeiss(?:e|en)?|hau(?:e|en)?|kick(?:e|en)?|tu(?:e|n|st)?|bring(?:e|en)?|pack(?:e|en)?|kegel(?:e|n)?)(?= (?:[^ ,.]+ ){1,6}raus(?= (?:[,.]|und|and|$|aber|dann)))|(?:stell(?:e|en)?)(?= (?:[^ ,.]+ ){1,6}glatt)|(?:mach(?:e|en|st|t)?|sperr(?:e|en)?|dreh(?:e|en)?)(?= (?:[^ ,.]+ ){1,6}(?:zu|dicht)(?= (?:[,.]|und|and|$|aber|dann|bitte)))',
  'clothes(?= (?:Z|M|S|everything|all|my|the|half|alles))',
  'cloth(?= (?:Z|M|S|everything|all|my|the|half))',
  'exit(?:ing)?(?: (?:out of|from|out))?',
  '(?:get|take|pull|bail|bring|kick|yank|let|want|wants|be|getting|cash|cashing|bow|step|back|opt)(?: (?:me|us|it|myself|the (?:hell|fuck)|tf|right|just|completely|all the way))* out(?: (?:of|from))?',
  'get(?:ting)? rid(?: of)?|rid me of|be rid of|be done with|done with|do away with|say goodbye to|part with',
  'dump(?:e|en|ing)?(?! (?:[^ ]+ ){0,3}(?:into|in|on|auf|rein))',
  'ditch(?:ing)?|unload|offload|liquidate|liquidier(?:e|en)?|unwind|flatten|flog|shift|jettison|scrap|kill|nuke|axe|bin|end|finish|drop(?= Z)|lose(?= Z)|square off|square up',
  'cut(?: (?:loose|out|down))?',
  'off the table|vom tisch|off my hands|off my plate',
  'schliess(?:e|en|t|st)?|schliessts',
  '(?:mach|mache|machen|machst)(?: (?:mal|mir|bitte|du|sie|ma|doch|jetzt|endlich))* (?:zu|dicht)|zumachen|zu machen|zugemacht|dichtmachen|dicht machen|zuzumachen|zu(?= (?:[,.]|und|and|bitte|please|jetzt|dann|weil|ich|$))|(?<=mach\\w*(?: [^,. ]+){1,8} )zu(?= Z)|dicht',
  'glattstellen|glatt stellen|stell(?:e|en)?(?: (?:mal|bitte|mir))* glatt|glatt|abstossen|stoss(?:e)? ab|loswerden|beende(?:n|t)?|aufloesen|loese?(?= Z)|auflös\\w*',
  '(?:hol|nimm|zieh|bring|schmeiss|kick|werf|wirf|hau|lass)(?:e|en)?(?: (?:mich|mir|uns|mal|bitte|sie|ihn|da|es|das|die|den|du|ma))* raus(?: (?:aus|bei|mit))?',
  'raus(?:nehmen|gehen|holen|werfen|schmeissen|hauen|kicken)?(?: (?:aus|mit|bei|da|damit|hier|will ich|moechte ich))*',
  '(?:steig(?:e)?|will|aussteigen)(?: ich)? aus(?=(?: bei| mit| aus| [,.]| Z| $))|aussteigen(?: (?:bei|aus|mit))?|verabschieden|weg damit|(?:zu|raus|runter|schluss|ende) mit(?= (?:(?:the|den|dem|der|die|my|mein\\w*) )*[ZM]\\d)|weg mit|weg(?= (?:[,.]|und|and|bitte|please|$))|fort mit|cashe? (?:out|aus)|trenn(?:e|en)? (?:mich )?von',
  '(?:im |i am |were |i want |get me |just |want )?out of(?= (?:Z|M)\\d)|raus aus(?= (?:Z|M|dem|der)\\b)',
  '(?:ive |i |ich )?(?:had enough of|fed up with|sick and tired of|dont want|hab(?:e)? genug von|hab(?:e)? die nase voll von|kein(?:en)? bock mehr auf)(?= (?:the |my |den |dem |der |die |das |mein\\w* )*(?:Z|M)\\d)',
  'cover(?:n|ing|e)?|eindecken|decken|buy back|zurueckkaufen|buy to close|cash in(?: on)?|cash out(?: of)?',
];
const LESS = [
  'reduc(?:e|en|est|ing)|reduzier(?:e|en|t)?|trim(?:ming)?|trimmen|lighten(?: up)?(?: on)?|scal(?:e|ing) (?:out|down|back)(?: of)?|shave(?: off)?|pare(?: down)?|shrink|verklein(?:er|ern|ere)|verringer(?:e|n)?|abbauen|bau(?:e)? ab|runterfahren|(?:take|pull|get|nimm|hol|zieh)(?= (?:(?:me|mir|mal|bitte|about|like|the) )*(?:Z|S|C|D|N)\\d+(?: (?:worth|dollars?|coins?))? (?:off|out|from|profit|aus|raus|vom|von (?:Z|M)\\d+ (?:runter|raus|weg|ab)))|take some(?: money| profit| profits)? off|(?:nimm|hol|zieh)(?= (?:[^ ]+ ){0,4}(?:raus|ab|vom tisch))|(?:knock|chop|slice|peel|lop|skim|shave|whittle|hack)(?= (?:[^ ]+ ){0,5}off)',
];
rule(`${WISH}(?:${LESS.join('|')})`, (hit) => [
  act('close'),
  ...(/some/.test(hit) ? [{ k: 'part', fig: 'some' } as const] : []),
  { k: 'less' } as const,
]);
rule(
  `${WISH}(?:sell(?:ing)?|sells|verkauf(?:e|en|t|st|s)?|verkaufts|abverkaufen|veraeussern|zu verkaufen)(?: (?:off|out(?: of)?|down))*(?: (?:werden|soll))?`,
  (hit, _b, before, after) =>
    /short/.test(after.slice(0, 7)) && !/^ short(?: (?:position|trade|on|in|auf))? /.test(`${after} `)
      ? null
      : /(?:who|er|sie|he|she|they) $/.test(`${before} `) && /sells|verkauft/.test(hit)
        ? null
        : act('sell'),
);
rule(
  '(?:(?:ich )?steig(?:e)? (?:ich )?aus|im bailing|i bail|bail me out|ich verabschiede mich|time to get out|ich mach feierabend)(?= (?:[,.]|$|now|jetzt|komplett))|(?:(?:im|i am|ich bin|bin|were|we are|wir sind|count me|i want|i want to be|ich will|i need|need|will|want|get me|holt? mich|hol mich) )(?:(?:to be|just|einfach|jetzt|da|hier|completely|komplett|ganz) )*(?:out|raus|done here|aussen vor)(?= (?:[,.]|good ?night|gute nacht|for (?:today|now|tonight|good)|fuer heute|thanks|danke|bye|peace|ciao|tschuess|now|completely|komplett|ganz|entirely|here|jetzt|lads|guys|leute|$))',
  { k: 'act', act: 'close', gone: true },
);
// "Half off btc", "die Hälfte runter".
rule(
  '([SCD]\\d+)(?: (?:davon|of it|of them|(?:(?:von|vom|of|from) )?(?:Z|M)\\d+))? (?:off|out|raus|weg|runter|zu|vom tisch|off the table|gone)(?! (?:my|the|of) (?:mind|my|the)?)(?: (?:waere?|sein|ist|soll|muss|kommt|kann|bitte|damit))*',
  (hit, b, before) => {
    const g = b.taken.figures[figIn(hit)!]!;
    if (g.is !== 'S' && /(?:stop|target|below|under|falls?|drops?)(?: \w+){0,3} $/.test(`${before} `)) return null;
    // "An alert for bitcoin, five percent down."
    if (
      g.is !== 'S' &&
      b.marks.some((m) => m.k === 'tell') &&
      !b.marks.some((m) => m.k === 'act' && (m.act === 'close' || m.act === 'sell'))
    )
      return / (?:off|runter|down)/.test(hit)
        ? { k: 'when', when: { coin: coinIn(hit), fig: figIn(hit)!, way: 'down', by: g.is === 'C' } }
        : null;
    const held = / ([ZM]\d+)/.exec(hit)?.[1] ?? '';
    return `Z${b.marks.push(act('close')) - 1} ${g.is === 'S' ? `Z${b.marks.push({ k: 'part', fig: figIn(hit)! }) - 1}` : `${g.is}${figIn(hit)!}`} ${held}`.trim();
  },
);
rule(
  '(?:kauf|kaufe|kaufen|buy)(?: (?:mir|mal|bitte|den|die|das|the|my|meinen?|it|ihn))* (?:((?:Z|M)\\d+) )?(?:zurueck|back)(?! (?:above|over|in|into|up|below|at))',
  (hit, b) => `Z${b.marks.push(act('close')) - 1} ${/[ZM]\d+/.exec(hit)?.[0] ?? ''}`.trim(),
);
rule('(?:ueberall|everywhere|across the board|auf der ganzen linie)', { k: 'which', which: 'all' });

// "That sol short has done its job", "von Hype hab ich die Nase voll", "take the win on btc".
rule(
  '(?:has |have |hat |haben )?(?:done (?:its|his|their) (?:job|work|thing|duty)|served (?:its|his) purpose|(?:seinen|ihren) (?:dienst|job|zweck) (?:getan|gemacht|erfuellt)|(?:genug|genuegend) (?:gemacht|gebracht|verdient|geliefert|gelaufen)|hab ich die nase voll|hab ich genug|made enough|run its course)',
  (_h, _b, before) => (/(?:Z|M)\d+ $/.test(`${before} `) ? act('close') : null),
);
rule('take (?:the|my) (?:w|win|l|loss|money(?: and run)?|gains?)(?: (?:on|from|in))?', act('close'));
// "Let half of it run": the other part goes.
rule(
  '(?:leave|let|keep|lass(?:e|en|t)?|behalt(?:e|en)?)(?: (?:just|only|nur|the|die|den|das|a|ein|mal|bitte|noch|about))* ([SC]\\d+)(?: (?:of (?:it|them)|davon|on|in|the|der|position|von|vom|Z\\d+|M\\d+))* (?:run|running|laufen|open|offen|drin|stehen|on|in|there|weiterlaufen|ride)',
  (hit, b) => {
    const g = b.taken.figures[figIn(hit)!]!,
      left = g.is === 'C' ? 10n ** 18n - g.v / 100n : 10n ** 18n - g.v,
      held = /Z\d+|M\d+/.exec(hit)?.[0];
    if (left <= 0n) return null;
    b.taken.figures.push({ is: 'S', v: left, or: [] });
    const [x, y] = [b.marks.push(act('close')) - 1, b.marks.push({ k: 'part', fig: b.taken.figures.length - 1 }) - 1];
    return `Z${x} Z${y}${held ? ` ${held}` : ''}`;
  },
);
rule(`${WISH}(?:${OUTS.join('|')})`, (hit, _b, before, after) => {
  const h = hit.trim();
  // "Zu" and "raus" alone close only where a clause ends; "to", "end", "shift", "bin" are words of their own.
  if (
    /(?:^| )(?:end|finish|shift|bin|kill|drop|cut|axe|scrap|nuke|lose|flog|dicht|glatt|weg)$/.test(h) &&
    !/^ (?:(?:[a-z]+ ){0,3}(?:Z|M|S|C)\d|(?:it|that|this|them|everything|all|alles)\b)/.test(after) &&
    !/(?:Z|M|S)\d+ (?:[a-z]+ ){0,3}$/.test(`${before} `)
  )
    return null;
  if (
    /(?:^| )bin$/.test(h) &&
    (`${before} `.endsWith('ich ') ||
      !/^ (?:(?:off|the|my|that|this|those|these|half|all|of|whole) )*(?:[ZMSC]\d|it|that|them|this|everything|all)(?= |$)/.test(after))
  )
    return null;
  // "Close" is an adjective as well: what follows has to be something one can close.
  if (
    /(?:^| )close$/.test(h) &&
    !/^ (?:[ZMSCDN]\d|(?:it|my|the|that|this|them|these|those|all|any|both|half|every\w*|what\w*|which\w*|out|down|off|up|now|please|mal|ma|mir|bitte|den|die|das|der|dem|mein\w*|ein\w*|a|at|if|when|once|some|about|like|just|for|on|in|jetzt|doch|einfach|alle\w*|our|his|sofort|direkt|mit|erst|schnell|please|and|und|then|dann|bei|beim|von|vom|auf|around)\b|[,.!?]| ?$)/.test(
      after,
    )
  )
    return null;
  // "Take 300 dollars out of it", "im out".
  return act('close');
});

// A bet that it goes up or down.
const RISE =
    '(?:going (?:up|higher|north|to the moon|to moon)|goes? (?:up|higher)|to go (?:up|higher)|gonna go (?:up|higher)|is going (?:up|higher)|rising|rises|rise|to rise|will rise|climbing|pumping|to pump|pumps|mooning|steigt|steigen|steigend(?:e[nrsm]?)?(?: kurse?)?|geht (?:hoch|rauf)|hoch ?geht|hochgeht|raufgeht|nach oben(?: geht)?|gehts? (?:hoch|rauf|nach oben)|long|up)',
  FALL =
    '(?:going (?:down|lower|south|to zero|to crash|to dump)|goes? (?:down|lower)|to go (?:down|lower)|gonna go (?:down|lower)|is going (?:down|lower)|falling|falls|fall|to fall|will fall|dropping|to drop|drops|crashing|to crash|dumping|to dump|tanking|faellt|fallen|fallend(?:e[nrsm]?)?(?: kurse?)?|sinkt|sinken|sinkend(?:e[nrsm]?)?(?: kurse?)?|geht (?:runter|unter)|runter ?geht|runtergeht|nach unten(?: geht)?|gehts? (?:runter|nach unten)|short|down)';
const BET =
  '(?:bet|betting|bets|wager|punt|gamble|wette?n?|wettet|setze?n?|setzt|tippe?n?|spekulier(?:e|en)?|speculate|zock(?:e|en)?|put|stick|chuck|bung|throw|drop)';
for (const [side, WAY] of [
  ['long', RISE],
  ['short', FALL],
] as const) {
  rule(
    `(?:${WISH})?(?:a |ne |eine |my |make a |place a |mach ne |mach eine |mach mal ne )*${BET}(?= (?:[^ ,.]+ ){0,9}?(?:on|that|auf|dass|fuer|for|against)? ?(?:[^ ,.]+ ){0,6}?${WAY} )`,
    (hit, _b, _before, after) => {
      const clause = after.split(/ [,.] /)[0]!;
      // Only where the way stands beside the market: "put 200 bucks on eth going up".
      return new RegExp(
        `(?:on|that|auf|dass|mit|with|in)(?: (?:the|a|den|die|das|der|einen?|dem))* (?:(?:M|Z)\\d+(?: (?:price|kurs|preis|to|wird|wieder|jetzt|is|will|gonna))* ${WAY}|${WAY}(?: (?:kurs|preis|kurse|price|prices))?(?: (?:im|beim|vom|von|bei|in|of|on|for|auf|des|der|dem|the))* (?:M|Z)\\d+)(?= |$)`,
      ).test(`${clause} `) || new RegExp(`^ (?:[^ ]+ ){0,3}${WAY} (?:im|beim|vom|von|bei|in|of|on|for) `).test(clause)
        ? act(side)
        : /(?:put|stick|chuck|bung|throw|drop|setz\w*)$/.test(hit)
          ? null
          : null;
    },
  );
  rule(
    `(?:(?:auf|on|for|fuer|with|mit) )?(?:${side === 'long' ? 'steigende[nrsm]?|rising' : 'fallende[nrsm]?|sinkende[nrsm]?|falling'})(?: (?:kurse?n?|preise?n?|prices?|markt))?(?= )`,
    act(side),
  );
  rule(
    `(?<=(?:on|auf|in|bei) (?:Z|M)\\d+ )(?:${side === 'long' ? 'steigend' : '(?:fallend|sinkend)'}(?:e[nrsm]?)?|${side === 'long' ? '(?:going|gehend) (?:up|hoch)' : '(?:going|gehend) (?:down|runter)'})(?: (?:zu )?(?:setzen|wetten|tippen|setz|put))?(?= )`,
    act(side),
  );
  rule(`(?<=(?:on|auf|dass|that|in|the) (?:Z|M)\\d+ )(?:${WAY.replace(/\|(?:long|short|up|down)\)$/, ')')})`, (_h, b, before) =>
    b.marks.some((m) => m.k === 'act' && m.act === side) || new RegExp(`(?:^| )${BET} `).test(before) ? act(side) : null,
  );
}
rule(`(?:${WISH})?(?:bet(?:ting)?|wette?n?|setze?n?|tippe?n?) (?:against|gegen)`, act('short'));
// "Alles zu außer bitcoin."
rule('(?<=(?:Z\\d+|alles?|longs|shorts|trades|positionen|rest) )zu(?= Z\\d)', (_h, b, _before, after) =>
  b.marks[Number(/^ Z(\d+)/.exec(after)?.[1])]?.k === 'but' ? { k: 'act', act: 'close' } : null,
);
rule(`${WISH}(?:fade|fading|leerverkaufen?|leer verkaufen|sell short|short sell|short selling)`, act('short'));

// "Close btc short", "sell half eth long": the trade that is there.
rule(
  '((?:Z|M)\\d+) (long|short)(?! (?:(?:the|on|in|for|with|mit|auf|den|die|some|a) )*(?:[MNDS]\\d|unlisted))(?=(?: |$))',
  (hit, b, before, after) => {
    const next = /^ (?:(?:the|on|in|for|with|mit|auf|den|die|some|a) )*Z(\d+)/.exec(after);
    if (next && !/^(?:limit|level|part|market|when|exit|skip|each)$/.test(b.marks[Number(next[1])]!.k)) return null;
    const clause = before.split(/ (?:[,.!?]|and|und|then|dann|but|aber) /).at(-1)!,
      last = [...clause.matchAll(/Z(\d+)/g)]
        .map((m) => b.marks[Number(m[1])]!)
        .filter((m) => m.k === 'act')
        .at(-1),
      coin = /M(\d+)/.exec(hit),
      was = coin ? null : b.marks[Number(/Z(\d+)/.exec(hit)![1])]!;
    if (
      !last ||
      last.k !== 'act' ||
      !(last.act === 'close' || last.act === 'sell' || last.act === 'flip' || last.act === 'cancel') ||
      (was && was.k !== 'held')
    )
      return null;
    return {
      k: 'held',
      side: / long/.test(hit) ? 'long' : 'short',
      coin: coin ? Number(coin[1]) : was!.k === 'held' ? was!.coin : null,
      sure: true,
    };
  },
);
// "I want 500 of eth gone", "i'll take 2 eth off".
rule(
  '(?<=(?:Z|M)\\d+ )(?:gone|sold|closed|liquidated|verkauft|geschlossen|zugemacht|weghaben|loswerden|off|out|off my (?:hands|books)|off the (?:books|table))(?= (?:[,.!]|$|please|bitte|now|jetzt|asap|today|quick|completely|altogether))',
  act('close'),
);
// Long and short.
const OPENS =
  '(?:(?:open|opening|start|enter|go|going|goes|went|get|take|make|place|put|do|build|run|throw|chuck|stick|slap|set up|oeffne|oeffnen|eroeffne|eroeffnen|mach|mache|machen|machs|machst|geh|gehe|gehen|gehn|starte?|starten|bau|baue|gib|gimme|give|hau|nimm|setz|setze|leg|lege|leg an|hol|pack|platzier|platziere|stell|want|need|will|a|an|the|in|on|rein|nen|n|ne|einen|ein|eine|einem|einer|nem|neuen|new|little|small|kleinen|kleine|big|grossen|dicken|fetten|quick|schnellen|cheeky|another|noch|nochmal|limit|market|mit|with|full|lets|mal|ma|mir|me|bitte|please|in einen|ganz|fat|nice|swing|scalp|position|trade|naechsten|leveraged|gehebelten) )*';
rule(
  `${WISH}${OPENS}(?:long(?:ing|e|en|s|st)?|longposition|long ?trade)(?: (?:position|trade|rein|on|auf|in|gehen|machen|eroeffnen|oeffnen|aufmachen|perp|bitte|please|mal|the|den|die|das|bei|going|play|gehn|einen|with|mit))*`,
  (hit, _b, _before, after) => {
    // "How long", "so long", "long time", "as long as", "long term".
    if (/(?:^| )so long$/.test(hit) && /^ (?:M|Z|D|N)\d/.test(after)) return act('long');
    if (
      /(?:^| )(?:as|so|too|how|no|all|not|very|before|wie|zu|night|day|week|year) (?:\w+ )?long/.test(hit) ||
      /^ (?:time|term|ago|enough|day|night|story|shift|week|way|shot|run|weekend|run)\b/.test(after)
    )
      return null;
    return act('long');
  },
);
rule(
  `(?:mach|mache|geh|gehe|nen|einen|n|kauf|kaufe)(?: (?:mir|mal|ma|nen|einen|n|bitte|jetzt))* lang(?: (?:auf|bei|mit))?(?= )`,
  act('long'),
);
rule(
  `${WISH}${OPENS}(?:short(?:ing|e|en|et|s|st)?|shortposition|short ?trade)(?: (?:position|trade|rein|on|auf|in|gehen|machen|eroeffnen|oeffnen|aufmachen|perp|bitte|please|mal|the|den|die|das|bei|going|play|gehn|einen|with|mit|wir))*`,
  (hit, _b, _before, after) =>
    /^ (?:squeeze|term|on (?:cash|time)|story|answer|version|notice|while|and sweet)\b/.test(after) || /(?:^| )(?:im|in) short$/.test(hit)
      ? null
      : act('short'),
);

// Going in.
rule(
  `${WISH}(?:buy(?:ing)?(?: (?:in|into|up))?|purchase|purchasing|acquire|order(?= (?:me |some |a |[NDSM]\\d))|grab|scoop(?: up)?|snag|cop|pick(?: me)? up|(?:(?:put|place|leave|stick|throw|get|set)(?: me)?(?: in)? )?(?:a |an |my )?bid(?: (?:in|out|there))?(?: (?:for|on))?(?= (?:(?:some|a|the) )?[NDM]\\d)|stack|accumulate|load(?:ing)? up(?: on)?|ape(?: (?:in|into|rein|on))*|aping(?: (?:in|into))*|yolo(?= (?:[^ ]+ ){0,3}(?:in|on|into))|invest(?:ing|ier|iere|ieren|iert)?|dca|get me|gimme|give me|get us|get into|get in(?: on)?|getting into|snap up|bag(?= (?:me|some|[NDS]\\d))|hook me up with|hit me (?:up )?with|treat me to|sort me out with|let me have|kaufauftrag|kauf(?:e|en|t|st|s|ts)?|holen?|hols?|holst|besorg(?:e|en|st|t)?|erwerben|erwerb(?:e)?|anlegen|zulegen|anschaffen|zuschlagen|gekauft|reingehen|einsteigen|steig(?:e)? ein|geh(?:e)?(?: ich)? rein|rein(?:gehen|stecken|packen|hauen|schmeissen|legen|buttern)?|gib(?: mir| uns| ma| mal| ma mir| mir ma| mir mal)|zu kaufen|shoppen|goenn(?:e|en)?(?: ich)?(?: mir)?)`,
  (hit, _b, before, after) => {
    const h = hit.trim();
    if (/^(?:stack|bag|order|rein|holen?|hols?)$/.test(h) && !/[NDSM]\d/.test(after.split(/ [,.] /)[0]!) && !/[NDSM]\d/.test(before))
      return null;
    return act(
      'buy',
      /(?:rein\w*|gib\b.*|give me|gimme|get me|get us|get in.*|hol\w*|gekauft|bag|stack|order)$/.test(h) ? { weak: true } : {},
    );
  },
);
// "By eth for two hundred dollars", "bye 200 of sol", taken down from speech.
rule(`(?:by|bye|bai|bi|buy it)(?= (?:(?:me|some|a|the|more|like|about|just|up|another) )*(?:[NDS]\\d+|M\\d+))`, (_h, b, before) =>
  [...(before.split(/ [,.] | and | und /).at(-1) ?? '').matchAll(/Z(\d+)/g)].some((z) => {
    const m = b.marks[Number(z[1])]!;
    return m.k === 'less' || m.k === 'level' || m.k === 'lev' || (m.k === 'act' && !/^(?:sell|close|cancel|buy)$/.test(m.act));
  })
    ? null
    : /(?:^|[,.] |(?:to|please|ill|just|and|then|wanna|lets|me|can you|now|ok|okay|yeah|hey|um|uh|so|you|gonna|also|Z\d+) )$/.test(
          `${before} `.replace(/^ /, ''),
        )
      ? act('buy')
      : null,
);
rule(
  `${WISH}(?:put(?:ting)?|stick|chuck|bung|drop|throw(?:ing)?|toss|slap|sling|whack|pop|dump(?:ing|e)?|place|park|stuff|shove|pump|go in|im in|in for|want|need|like|take|taking|have|having|open|start|enter|get|getting|do|doing|try|add|allocate|send(?:ing|e|en)?|full send|go|going|make|pack(?:e|en|st)?|steck(?:e|en|st|t)?|hau(?:e|en|st)?|schmeiss(?:e|en|t)?|tu(?:e|n)?|mach(?:e|en|st|t|s)?|setz(?:e|en|t)?|schieb(?:e|en)?|schick(?:e|en)?|leg(?:e|en)?|nimm(?:t|st)?|nehm(?:e|en)?|will|wollen|moechte|moecht|brauch(?:e|en)?|haette|haett|wuerde|wuerd|geh(?:e|en|n)?|ballern?|baller|knall(?:e|en)?|butter(?:e|n)?|werf(?:e|en)?|wirf|oeffne|starte|probier(?:e|en)?|stell|gern|gerne|let me|lemme|lets|would like|id like|want to|versuch(?:e|en)?|tust|tut|legst|steckst|packst|haust|holst|gehst|give|sleng|spend|spending|ausgeben|risk it on|treat myself to|swing|commit|deploy|blow|splash)(?: (?:me|mir|uns|us|mal|ma|bitte|please|down|up|over|noch|also|auch|myself|in|rein|into))*(?= )`,
  act('buy', { weak: true }),
);
// "… i dont wanna think about it during exams", "ich will da nicht mehr drüber nachdenken": a remark behind the wish.
rule(
  '(?:i|im|ive|id|ich|we|wir|he|she|it|its|es|he|you|du|and|und|am|have|hab(?:e)?) (?:(?!(?:i|ich|and|und|dont|nicht)\\b)[a-z]+ ){0,4}(?:dont|cant|couldnt|wont|havent|hasnt|didnt|never|not|nicht|nie|kein\\w*)(?: [a-z]+){2,14}(?= (?:[,.!?]|$))',
  (hit) => {
    const rest = hit.replace(/^.*? (?:dont|cant|couldnt|wont|havent|hasnt|didnt|never|not|nicht|nie|kein\w*) /, '');
    return /\b(?:think so|do it|do that|do this|want (?:it|that|this|to do)|mean (?:it|that)|machen|kaufen|verkaufen|buy|sell|close|open|trade|short|long|yet)$/.test(
      rest,
    ) || /\b(?:except|unless|ausser|without|ohne|instead|statt|sondern)\b/.test(rest)
      ? null
      : { k: 'skip' };
  },
);
rule(
  '(?:(?:i )?(?:dont|do not) (?:really |even )?(?:know|care|mind)|idk|dunno|(?:ich )?weiss (?:ich |auch )*nicht(?: (?:genau|so genau))?|keine ahnung|not sure|k a|who knows)(?: (?:how much|wie viel|wieviel|what|why|really|exactly|yet|noch))*',
  { k: 'skip' },
);
// Sizes are "small" or "a bit": nobody knows how much.
rule('(?:the|my) (?:whole |entire )?lot', { k: 'which', which: 'all' });
rule(
  '(?:(?:a|an|the|ein|ne|nen|n|so|just|only|nur|very|ganz) )*(?:little|bit|tiny bit|touch|some|bisschen|few|paar|kleines bisschen|little bit|small amount|kleinen betrag|kleine summe|etwas|chunk|bunch|ordentlich|viel|lot|lots|loads|most|mostly|grossteil|groesste[nr]? teil|(?:small|big|decent|kleine|grosse) (?:portion|part|teil|menge))(?: (?:of|von|vom|more|mehr|bit))*',
  (hit, _b, _before, after) =>
    /^(?: (?:the|my|of|meine\w*|den|die|das|dem|der|it|davon|Z\d+|M\d+)| [,.]| $)/.test(after) ||
    /(?:chunk|most|teil|bit|little|bisschen|paar|few)/.test(hit)
      ? { k: 'part', fig: 'some' }
      : { k: 'skip' },
);
rule('(?:more|mehr|another|extra|noch|nochmal|weitere[nrsm]?|zusaetzlich(?:e[nrsm]?)?|dazu|additional|obendrauf|on top|again|wieder)', {
  k: 'more',
});
// "Half my free cash in gold and the other half in silver."
rule(
  '(?:the |die |den )?(?:other|andere\\w*|second|zweite\\w*|rest\\w*|remaining) (S\\d+)(?= (?:in|into|on|of|goes|for|auf|fuer|to|ins) )',
  (hit, b) => {
    const first = b.marks.findLast((m) => m.k === 'size' && m.free),
      n = Number(/S(\d+)/.exec(hit)![1]);
    return first && first.k === 'size' && b.taken.figures[first.fig]!.v === b.taken.figures[n]!.v
      ? { k: 'size', fig: n, free: true }
      : null;
  },
);
rule(
  '(?:the rest|den rest|der rest|dem rest|remainder|remaining|rest|whats left|the other half|die andere haelfte|other half|andere haelfte)',
  { k: 'part', fig: 'rest' },
);
rule(
  `(?:komplett|vollstaendig|completely|fully|entirely|ganz|gaenzlich|totally|in full|full position|restlos|entire|whole|ganze[nrsm]?|gesamte[nrsm]?|zu gaenze|all the way|altogether)`,
  { k: 'part', fig: 'all' },
);
rule(`${ALL_OF}`, { k: 'which', which: 'all' });

/** Rules in their order, over a sentence that `take` took apart. */
/** Marks that may leave a figure out: what is told, taken back or asked. */
const LETS: ReadonlySet<Mark['k']> = new Set([
  'skip',
  'idle',
  'fix',
  'talk',
  'total',
  'have',
  'said',
  'reset',
  'gone',
  'cant',
  'odd',
] as Mark['k'][]);
export function read(taken: Taken): Board {
  const b: Board = { text: taken.text, marks: [], taken: { ...taken, figures: [...taken.figures] }, eaten: new Set() };
  for (const r of rules) {
    let gap = false;
    b.text = b.text.replace(r.re, (...a: unknown[]) => {
      const hit = a[0] as string,
        whole = a.at(-1) as string,
        at = a.at(-2) as number,
        made = r.make(hit, b, whole.slice(0, at).trimEnd(), ` ${whole.slice(at + hit.length + 1)}`.trimEnd());
      if (made === null) return hit;
      if (typeof made === 'string') {
        if (!made.trim()) gap = true;
        return made.trim();
      }
      // A figure that went into a mark which doesn't hold it: "bei 78 mit Gewinn" as "the winning one".
      if (!(Array.isArray(made) ? made : [made]).some((m) => LETS.has((m as Mark).k))) {
        const kept = JSON.stringify(made);
        for (const m of hit.matchAll(/(?<= |^)[NDCSXR](\d+)(?= |$)/g))
          if (!new RegExp(`"(?:fig|at|part)":${m[1]}(?=[,}])`).test(kept)) b.eaten.add(Number(m[1]));
      }
      const kinds = hit.split(' ').flatMap((w) => kindOf(w) ?? []);
      const list = ((Array.isArray(made) ? made : [made]) as Mark[]).map((m) =>
          m.k === 'which' && kinds.some((g) => !m.also?.includes(g)) ? { ...m, also: [...new Set([...(m.also ?? []), ...kinds])] } : m,
        ),
        // "… and put a stop on it": the pause before it still parts two thoughts.
        lead =
          (list.some((m) => m.k === 'act') && !/ Z\d+ ?$/.test(whole.slice(0, at))
            ? /^(?:(?:and|und|,|then|dann|but|aber|plus|so|also|deshalb|deswegen|darum|drum|therefore) )+/
            : /^(?:(?:and|und|,|then|dann|but|aber|plus) )+/
          ).exec(`${hit} `)?.[0] ?? '';
      return (lead.length > hit.length ? '' : lead) + list.map((m) => `Z${b.marks.push(m) - 1}`).join(' ');
    });
    if (gap) b.text = b.text.replace(/ {2,}/g, ' ');
  }
  return b;
}
