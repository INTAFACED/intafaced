/**
 * The words the covering reader knows, each with what it does in a sentence about a trade. The list is closed on purpose: a word that isn't in it is a
 * word nobody accounted for, and then that reader says nothing at all. `take` has already put figures and names of markets aside.
 */
import { patterned } from './patterns';
import { take, type Coin, type Figure } from './talk-words';
import type { Market } from '../../plug';
import { MORE } from './cover-more';

export type Sort =
  /** Deeds. `do`: a verb that says nothing by itself, such as "put" or "mach". */
  | 'buy'
  | 'sell'
  | 'close'
  | 'do'
  | 'cancel'
  | 'move'
  | 'flip'
  | 'alert'
  | 'add'
  | 'out'
  | 'halve'
  | 'double'
  /** What it is about. */
  | 'long'
  | 'short'
  | 'up'
  | 'down'
  | 'coin'
  | 'trade'
  | 'trades'
  | 'order'
  | 'stop'
  | 'target'
  | 'lever'
  | 'margin'
  | 'free'
  | 'account'
  | 'steps'
  | 'risk'
  | 'loss'
  | 'gain'
  | 'worth'
  | 'unit'
  | 'proceeds'
  | 'none'
  | 'entry'
  | 'limit'
  | 'each'
  | 'rest'
  | 'some'
  | 'plain'
  /** Which of theirs. */
  | 'win'
  | 'lose'
  | 'oldest'
  | 'newest'
  | 'biggest'
  | 'smallest'
  | 'best'
  | 'worst'
  | 'toplever'
  | 'lowlever'
  | 'stock'
  | 'crypto'
  | 'goods'
  | 'bound'
  | 'index'
  | 'nostop'
  | 'withstop'
  | 'only'
  | 'both'
  | 'all'
  | 'except'
  | 'keep'
  | 'other'
  /** How it hangs together. */
  | 'when'
  | 'at'
  | 'to'
  | 'of'
  | 'under'
  | 'over'
  | 'by'
  | 'and'
  | 'end'
  | 'fix'
  | 'not'
  | 'statt'
  | 'it'
  | 'fill'
  | 'fig'
  | 'market'
  | 'unknown';

const LIST: readonly (readonly [Sort, string])[] = [
  [
    'buy',
    'buy|by me|buying|purchase|kauf|kaufe|kaufen|kaufst|gekauft haben|grab|gimme|get me|get us|get|give me|gib mir|hol|hole|holen|hol dir|besorg|besorge|pick up|scoop up|scoop|snag|invest|investier|investiere|investieren|nehm|stock up on|einkaufen|get into|einsteigen|steig ein|rein in',
  ],
  [
    'sell',
    'sell|selling|sell off|verkauf|verkaufe|verkaufen|verkaufst|verkauft werden|verkauft|verkloppen|verkloppe|abstossen|unload|offload|vertick|verticke|abverkaufen',
  ],
  [
    'close',
    'close|closen|closing|close out|close down|shut|shut down|exit|exiting|get me out of|get out of|get me out|get out|get rid of|take me out of|take me out|pull me out of|pull me out|im out of|i want out of|out of|schliess|schliesse|schliessen|schliesst|zumachen|zu machen|zugemacht|dichtmachen|dicht machen|dicht|glattstellen|glatt stellen|stell glatt|glatt|beende|beenden|kill|kill off|dump|dumpen|ditch|cash out|cash in|cash me out of|liquidate|flatten|loswerden|los werden|aussteigen|steig aus|raus aus|raus mit|weg mit|zu mit|unwind|settle|bail on|bail out of|take profits on|take profit on|take the profit on|nimm die gewinne mit|gewinne mitnehmen|gewinn mitnehmen|mitnehmen|realisier|realisiere|realisieren|aufloesen|abstossen',
  ],
  [
    'do',
    'ladder into|scale into|scale in|put|set|place|open|opening|go|geh|gehe|gehen|going|make|mach|mache|machen|macht|leg|lege|legen|stell|stelle|stellen|setz|setze|setzen|throw|stick|chuck|ape|ape me|pack|packe|packen|steck|stecke|stecken|stick|slap|drop|enter|start|starte|starten|eroeffne|eroeffnen|aufmachen|mach auf|use|nutz|nutze|bet|betting|wette|wetten|wett|do|tu|tue|give|gib|run|take|nimm|nehme|nehmen|nehm|schmeiss|hau|knall|ballern|baller|schiess|spend|allocate|size|fahr|fahre|bau|baue|bauen|size it|get me in|bring me|zock|spiel',
  ],
  [
    'cancel',
    'cancel|cancell|canceln|cancle|scrap|delete|loesch|loesche|loeschen|stornier|storniere|stornieren|storno|streich|streiche|streichen|withdraw|call off|zurueckziehen|zieh zurueck|kick|abbrechen|brich ab',
  ],
  [
    'move',
    'move|raise|raising|lower|change|changing|shift|slide|adjust|aender|aendere|aendern|zieh|ziehe|ziehen|hochziehen|nachziehen|runterziehen|bump|bump up|bring|push|pull|verschieb|verschiebe|verschieben|anpassen|pass an|heb|hebe|heben|senk|senke|senken|tighten|crank|crank up|dial|erhoeh|erhoehe|erhoehen|reduzier den|increase|decrease|stufe',
  ],
  [
    'flip',
    'flip|flippe|flippen|reverse|reversing|turn around|turn round|turn|umdrehen|umkehren|dreh um|drehe um|dreh|drehe|drehen|swing|switch|around',
  ],
  [
    'alert',
    'alert|alerts|alert me|alarm|alarmier|alarmiere|tell me|let me know|ping me|ping|notify me|notify|notification|sag bescheid|sag mir bescheid|gib mir bescheid|gib bescheid|bescheid|benachrichtige|benachrichtig|benachrichtigung|meld dich|melde dich|give me a shout|heads up|warn me|warn mich|remind me|sag mir|wake me|weck mich|price alert|preisalarm|erinner mich',
  ],
  [
    'add',
    'add|adding|add to|add another|more|another|noch|nochmal|noch mal|extra|on top|on top of|drauf|draufpacken|drauflegen|obendrauf|dazu|nach|nachschiessen|nachlegen|nachkaufen|aufstocken|stock auf|stock up|top up|zusaetzlich|weitere|weiteren|weiterer|mehr|increase my position|further|additional',
  ],
  [
    'out',
    'vom tisch|off the table|out|raus|rausnehmen|raus nehmen|herausnehmen|rausziehen|weg|wegnehmen|weg nehmen|off|away|trim|trimme|trimmen|reduce|reduziere|reduzier|reduzieren|verkleinere|verkleiner|cut|cutte|cut down|shave|take off|take out|take|abbauen|bau ab|entfern|entferne|entfernen|remove|abziehen|entnehmen|entnimm',
  ],
  [
    'halve',
    'halb so gross|so gross|so klein|as big|the size|halve|halbier|halbiere|halbieren|cut in half|in half|in haelfte|auf die haelfte|zur haelfte',
  ],
  ['double', 'double|double up|double down on|verdoppel|verdopple|verdoppeln|doppelt so viel'],
  ['long', 'steigende kurse|auf steigende kurse|rising prices|long|longs|longe|longen|longing|long position|go long|bullish|aufwaerts'],
  [
    'short',
    'fallende kurse|sinkende kurse|auf fallende kurse|auf sinkende kurse|falling prices|short|shorts|shorte|shorten|shorting|shorted|short position|leerverkauf|leerverkaufen|bearish|bet against|wette gegen|against|gegen|abwaerts',
  ],
  [
    'up',
    'going up|goes up|go up|to go up|to rise|rising|rises|rise|climbs|climb|climbing|up|upwards|hoch|hochgeht|hoch geht|geht hoch|nach oben|rauf|steigt|steigen|steigend|steigende|steigenden|steigendes|gestiegen|higher|hoeher|pumps|moons',
  ],
  [
    'down',
    'going down|goes down|go down|to go down|to fall|to drop|falling|fall|drops|drop to|drop|dropping|drops to|dips|dip|dips to|down|downwards|lower than|faellt|fallen|fallend|fallende|fallenden|sinkt|sinken|sinkende|runtergeht|runter geht|geht runter|runter|nach unten|tiefer|rutscht|crashes|tanks|slides|sinks|slips|abstuerzt',
  ],
  [
    'coin',
    'not a trade|not the trade|not a leveraged trade|nicht den trade|nicht als trade|kein trade|keinen trade|no trade|actual|coin|coins|spot|the actual coins|actual coins|actual coin|the coin itself|coin itself|echte coins|echten coins|richtige coins|richtig die coins|real coins|as a coin|as coins|als coin|als coins|muenzen|muenze|token|tokens|spot wallet|to hold|zum halten|zum liegenlassen|zum liegen lassen|outright|bag|bags|physical',
  ],
  [
    'trade',
    'not the coin|not the coins|nicht den coin|nicht die coins|keine coins|not coins|trade|position|posi|perp|perpetual|future|futures|leveraged|leveraged trade|leveraged position|hebeltrade|gehebelten|gehebelte|margin trade|bet|wette|one|einen|thing|ding|sache|play',
  ],
  [
    'trades',
    'trades|positions|positionen|posis|perps|bets|wetten|ones|open trades|offenen trades|offene trades|offenen positionen|offene positionen|open positions|things|sachen',
  ],
  [
    'order',
    'order|orders|bid|bids|limit order|limit orders|limitorder|kauforder|kauforders|verkaufsorder|verkaufsorders|verkaufs order|kauf order|buy order|sell order|buy limit|sell limit|waiting order|waiting orders|wartende|wartenden|wartende order|waiting|resting|pending|open order|open orders|offene order|offenen order|offene orders|offenen orders|limit kauf|limit verkauf|limitkauf',
  ],
  [
    'stop',
    'stop|stops|stopp|stopps|stop loss|stoploss|stopploss|stopp loss|stop losses|sl|auto sell|auto close|notbremse|verlustlimit|absichern|absicherung|sicher ab',
  ],
  [
    'target',
    'target|targets|tp|take profit|take profits|takeprofit|profit target|ziel|kursziel|gewinnziel|gewinnmitnahme|zielkurs|price target|aim|aim for|aiming for|zielpreis',
  ],
  ['lever', 'leverage|lever|lev|hebel|hebeln|gehebelt|geared|hebelwirkung|times leverage|fach|er hebel'],
  [
    'margin',
    'margin|marge|einsatz|collateral|stake|own money|of my own money|eigenes geld|eigenem geld|eigenen geld|eigenkapital|echtes geld|sicherheit|sicherheiten|down payment|margin of my own|of my own|meines eigenen geldes',
  ],
  [
    'free',
    'frei|noch frei|spare|available|free|free cash|free money|free balance|free funds|available cash|available money|available funds|available balance|spare cash|spare money|cash|freies geld|freien geld|freiem geld|freien geldes|freies guthaben|freien guthaben|freiem guthaben|freien cash|freiem cash|freies cash|freies kapital|freien kapital|freien mittel|freien mitteln|verfuegbaren geld|verfuegbares geld|what i have free|buying power|dry powder|was frei ist',
  ],
  [
    'account',
    'account|konto|portfolio|depot|total account|whole account|gesamtes konto|gesamten konto|total balance|net worth|bankroll|kontos',
  ],
  ['risk', 'risk|risking|riskier|riskiere|riskieren|risiko|at risk|willing to lose|ready to lose|im risiko'],
  [
    'loss',
    'dont let it lose more than|dont let me lose more than|let me lose|soll verlieren|gegen mich|against me|goes against me|gegen mich laeuft|hab verloren|verloren|i lose|i lost|if i lose|losing|lose|loses|loses me|lose me|loss|loss of|losses|max loss|maximum loss|minus|im minus|in the red|under water|verlust|verluste|verlier|verliere|verlieren|verlierst|kostet|costs me|weg ist|weg sind|weg|hinten|i am down|im down|down by|if im down|miese',
  ],
  ['bound', 'max|maximal|maximum|hoechstens|at most|no more than|not more than|more than|nicht mehr als|mehr als'],
  [
    'gain',
    'plus|gewinn|gewinne|profit|profits|i make|i am up|im up|up by|if im up|im plus|in the green|verdiene|verdient|verdienen|gains|gain|gemacht hab|made',
  ],
  [
    'worth',
    'size it at|size at|sized at|size of|groesse von|worth|worth of|wert|im wert von|in total|insgesamt|total|gesamtwert|position size|groesse|volumen',
  ],
  [
    'unit',
    'aktie|share|shares|aktien|ounce|ounces|oz|unze|unzen|barrel|barrels|fass|faesser|unit|units|stueck|stk|contract|contracts|kontrakt|kontrakte|lot|lots|piece|pieces|einheiten|einheit',
  ],
  [
    'proceeds',
    'proceeds|the proceeds|erloes|dem erloes|vom erloes|that money|the money|this money|das geld|dem geld|with that|whatever that brings in|whatever it brings in|whatever that brings|whatever it brings|whatever it fetches|whatever that fetches|what it brings|what i get|whatever i get|was rauskommt|was dabei rauskommt|was reinkommt|was das bringt|was ich kriege|was ich dafuer kriege|dafuer|damit|money from it|money from that|cash from it|cash from that|the cash from that',
  ],
  ['none', 'without|ohne|no|kein|keine|keinen|keinem|not any|zero|null'],
  [
    'entry',
    'break even|breakeven|entry|my entry|entry price|einstieg|einstiegspreis|einstiegskurs|einstand|einstandspreis|cost|cost basis|where i got in|where i get in|where i go in|where i enter|wo ich einsteige|wo ich reingehe|where i bought|be|kaufpreis|what i paid',
  ],
  ['limit', 'limit|limits|as a limit|als limit|limitiert'],
  ['each', 'each|apiece|je|jeweils|per step|pro stufe|pro stueck|every step'],
  [
    'steps',
    'steps|equal steps|step|tranchen|tranche|stufen|schritte|schritten|ladder|leiter|treppe|staffel|gestaffelt|parts|teile|teilen|even parts|chunks',
  ],
  ['rest', 'rest|the rest|den rest|remaining|remainder|uebrigen|restlichen|whats left|what is left'],
  [
    'some',
    'some|a bit|a bit of|a little|bisschen|ein bisschen|bissl|etwas|paar|ein paar|a few|part of|a part of|einen teil|teil|was|a chunk of|a chunk',
  ],
  [
    'win',
    'winning|winner|winners|gewinner|gewinnern|gewinnertrade|gewinnertrades|winning trade|profitable|in profit|im gewinn|im gruenen|green|gruen|gruene|gruenen|making money|gut laeuft|gut laufen|verlustfrei|im plus sind|im plus ist|im plus|in the green|in plus',
  ],
  [
    'lose',
    'losing|loser|losers|verlierer|verlierern|verlierertrade|verlierertrades|in the red|red|rote|roten|rot|im roten|im minus sind|im minus ist|im minus|in minus|im verlust|under water|underwater|verlust|losing money|schlecht laeuft|schlecht laufen|bleeding',
  ],
  [
    'oldest',
    'oldest|aelteste|aeltesten|aeltester|aeltestes|longest running|opened first|zuerst aufgemacht|first trade|ersten trade|am laengsten offen|am laengsten',
  ],
  [
    'newest',
    'newest|neueste|neuesten|neuester|neustes|neuste|neusten|latest|most recent|juengste|juengsten|last trade|letzten trade|letzte position|last position|last one|last|letzten|letzte|opened last|i opened last|i just opened|zuletzt aufgemacht|zuletzt eroeffnet|zuletzt',
  ],
  ['biggest', 'biggest|largest|groesste|groessten|groesster|dicksten|dickste|main'],
  ['smallest', 'smallest|tiniest|kleinste|kleinsten|kleinster'],
  ['best', 'best|bester|beste|besten|best performing|am besten laeuft|am besten|top|strongest'],
  ['worst', 'worst|schlechteste|schlechtesten|worst performing|am schlechtesten laeuft|am schlechtesten|schlimmste|schlimmsten|weakest'],
  [
    'toplever',
    'highest leverage|highest leveraged|most leveraged|hoechsten hebel|hoechstem hebel|am hoechsten gehebelt|am hoechsten gehebelten|hoechstgehebelten|with the most leverage|biggest leverage|groessten hebel',
  ],
  ['lowlever', 'lowest leverage|lowest leveraged|least leveraged|niedrigsten hebel|kleinsten hebel|am niedrigsten gehebelten'],
  [
    'stock',
    'stock|stocks|aktie|aktien|stock trade|stock trades|stock position|stock positions|aktientrade|aktientrades|aktienposition|aktienpositionen',
  ],
  ['crypto', 'crypto|cryptos|krypto|kryptos|kryptotrades|kryptotrade|kryptopositionen'],
  ['goods', 'commodity|commodities|rohstoff|rohstoffe|rohstoffen|metal|metals|metall|metalle'],
  [
    'nostop',
    'without a stop|without a stop loss|without stops|without stop|that dont have a stop|that dont have a stop yet|dont have a stop|dont have a stop yet|that have no stop|have no stop|with no stop|ohne stop|ohne stopp|ohne stop loss|noch keinen stop haben|keinen stop haben|die keinen stop haben|noch ohne stop|ungesichert|ungesicherten|unprotected',
  ],
  [
    'withstop',
    'with a stop loss|mit stop loss|mit stopp loss|with stop loss|with a stop|that have a stop|have a stop|mit stop|mit stopp|die einen stop haben',
  ],
  ['only', 'only|einzige|einzigen|einziger|einziges|nur'],
  ['both', 'both|beide|beiden|die zwei'],
  [
    'all',
    'alles was|allem was|everything thats|everything that is|everything that|whatever is|allem|every one of|jeder|all|all of|alle|allen|aller|alles|everything|every|every single|saemtliche|saemtlichen|jeden|jede|whole|the whole|entire|full|fully|komplett|komplette|kompletten|completely|ganz|ganze|ganzen|gesamt|gesamte|gesamten|vollstaendig|all of it|all of them|the lot|whatever|alles davon',
  ],
  [
    'except',
    'except|except for|except my|ausser|bis auf|apart from|besides|other than|but not|aber nicht|nicht aber|nur nicht|bar|minus my|but',
  ],
  [
    'keep',
    'lass den laufen|lass die laufen|let it run|let that run|let it be|leave it be|keep|keep holding|leave|leave alone|leave it alone|leave them alone|dont touch|do not touch|behalt|behalte|behalten|lass|lasse|lassen|halt|halte|laufen lassen|lass laufen|bleibt|bleiben|soll bleiben|sollen bleiben|let|fass nicht an|not the|nicht den|nicht die|nicht das|nicht der|dont close|dont sell',
  ],
  ['other', 'other|others|andere|anderen|anderer'],
  ['when', 'if|when|once|as soon as|whenever|the moment|wenn|sobald|falls er|falls es|should|sollte|until|bis er|bis es|in case'],
  [
    'at',
    'at|bei|@|around|ab|erst ab|zum preis von|for a price of|at a price of|price|preis|kurs|zum kurs von|hits|hit|touches|touch|reaches|reach|gets to|erreicht|beruehrt|knackt|breaks|is at|steht bei|steht|liegt|crosses',
  ],
  ['under', 'under|below|beneath|unter|unterhalb|underneath|less than|drunter|darunter'],
  ['over', 'over|above|ueber|oberhalb|past|drueber|darueber'],
  ['to', 'to|auf|zu|into|onto|towards|down to|up to|runter auf|hoch auf|rauf auf|to around|gen'],
  ['of', 'of|von|vom|from|aus|davon|of it|unter den|among'],
  ['by', 'mehr luft|more room|weiter weg|further away|um|by|um'],
  [
    'and',
    'and|und|then|and then|und dann|dann|danach|anschliessend|afterwards|after that|also|as well|sowie|plus also|ausserdem|gleichzeitig|at the same time|and also|und auch|auch|plus',
  ],
  ['end', ',|.|;|!|:'],
  [
    'fix',
    'oder|vielleicht doch|well|no|nope|nah|nee|ne|nein|noe|sorry|sorry i mean|i mean|i meant|meine ich|mein ich|ich meine|ich mein|actually|actually no|wait|wait no|no wait|warte|moment|hold on|hang on|scratch that|scratch|strike that|correction|korrektur|quatsch|ach quatsch|ach ne|ach nee|ach nein|ach|make that|or make that|make it|doch|doch lieber|lieber|lieber doch|rather|instead|stattdessen|besser|oops|ups|my bad|statt dessen|nein warte|eh ne|aeh ne',
  ],
  ['not', 'not|nicht|dont|do not|never|nie|niemals'],
  ['it', 'it|its|that|this|them|those|these|he|er|es|ihn|sie|dies|diese|diesen|dem|the one|der|which|der da|he|him|his'],
  [
    'do',
    'put me down|put me down for|put us down for|mark me down for|jot me down for|note me down for|set me up|set me up with|set up|line up|line me up|line me up with|hook me up|hook me up with|sign me up|sign me up for|fix me up with|sort me out with|stell mir auf|trag mich ein mit',
  ],
  [
    'fill',
    'me down for|us down for|me down as|calm down|settle down|slow down|sit down|sitting down|lie down|lying down|down here|down there|breaks down|broke down|break down|feeling down|come down|coming down to|down for that|down for it|im down for|im down with that|whats up|fed up|wake up|waking up|woke up|messed up|mess up|end up|ended up|ending up|end up with|grow up|heads up|shut up|up for it|im up for|up to you|wound up tight|cheer up|make up my mind|made up my mind|listen up|hurry up|give up smoking|speed up|follow up|warm up|catch up|get up|got up|stand up|dress up|clean up|tidy up|show up|showed up|look up|looked up|hoch und heilig|komm mal runter|komm runter|runterkommen|the size of|usual|the usual',
  ],
  [
    'target',
    'profit taken at|the profit taken at|profits taken at|gains taken at|take the profit at|take the profits at|gewinn mitnehmen bei|gewinne mitnehmen bei|den gewinn mitnehmen',
  ],
  ['buy', 'buy the dip|buy the dip on|buying the dip|buy that dip|buy dips on|kauf den dip|den dip kaufen|dip kaufen'],
  ['target', 'take the money at|take my money at|den gewinn nehmen bei'],
  [
    'stop',
    'sicher mich|sichere mich|sicher mich ab|sicher das|sicher den|sicher die|sicher ihn|sicher es|sichere das|sichere den|sichere ihn|sicher das ab|sicher den ab|sicher ihn ab',
  ],
  [
    'when',
    'wait for|wait for it to|wait until|wait till|wait until it|warte auf|warte bis|wart bis|warte bis er|warten bis|but wait for|but wait until|hold off until|hold off till',
  ],
  [
    'short',
    'fallendes|fallendem|fallender|rueckgang|kursrutsch|kursrueckgang|absturz|kursverlust|kursverfall|abschwung|downturn|slump|crash|sell off in|plunge in|dive in the price',
  ],
  ['long', 'steigendes|steigendem|steigender|anstieg|kursanstieg|aufschwung|kursgewinne|upswing|uptick|rally|rallye|erholung|recovery'],
  ['short', 'take the downside|taking the downside|play the downside|playing the downside|bet on the downside|on the downside in'],
  ['long', 'take the upside|taking the upside|play the upside|playing the upside|bet on the upside|on the upside in'],
  ['buy', 'eindecken|deck mich ein|decke mich ein|eingedeckt'],
  ['keep', 'brauch ich noch|brauche ich noch|brauch ich doch noch|die brauch ich noch|still need|i still need|still want to keep'],
  ['out', 'feierabend|ist feierabend|dann feierabend'],
  [
    'fill',
    'at the current price|at current price|at the market price|at market price|zum aktuellen kurs|zum aktuellen preis|zum jetzigen kurs|zum jetzigen preis|zum marktkurs',
  ],
  ['target', 'bis runter auf|bis hoch auf|bis rauf auf|all the way down to|all the way up to'],
  [
    'close',
    'buy it back|buy them back|buy that back|kauf ihn zurueck|kauf es zurueck|kauf sie zurueck|pull the pin|pull the rip cord|pull the ripcord',
  ],
  [
    'stop',
    'im wrong|i am wrong|ive been wrong|im proven wrong|lieg ich falsch|liege ich falsch|ich falsch liege|ich falsch lieg|cut the loss at|cut my loss at|cut the losses at|cut my losses at|cut losses at|cut it at',
  ],
  ['buy', 'put in a bid for|put in a bid on|put a bid in for|place a bid for|place a bid on|bid for|leave a bid for'],
  ['risk', 'aufs spiel|auf das spiel'],
  ['fix', 'lets say|let us say|edit|korrektur|correction|on reflection|on second thought|on second thoughts'],
  ['fill', 'to cut a long story short|long story short|cut a long story short|kurz gesagt|kurzum|kurz und knapp'],
  ['fill', 'one more thing|another thing|one other thing|noch was|noch eins|und noch was|noch eine sache|noch etwas anderes|und noch eins'],
  ['when', 'fuer den fall dass|fuer den fall|im fall dass|im falle dass|in the event that|in the event'],
  ['keep', 'leave out'],
  ['fill', 'the same|das gleiche|dasselbe|selbe|genauso|ebenso|ditto'],
  ['out', 'fade out|fades out|fading out|reduced|tone down|ease out of|knock off|hand in|take back out'],
  ['it', 'they|they are|em|them|those'],
  [
    'fill',
    'where they are|wenn das geht|wenns geht|if thats ok|if thats okay|if possible|if you can|if you could|if that works|wenn moeglich|if its no trouble|if its not too much trouble|if thats possible|if you dont mind|if you would|if you please|wenn du magst|wenn du so lieb bist|if i may|wenn ich darf|falls moeglich|once and for all|for the record|thats all|thats it|das wars|das wars schon|fertig|idea|new idea|neue idee|encore|scho|energy|soft energy|vibes|do it|do it now|lets do it|lets do this|make it happen|kommt|geschichte|sache|the needful|do the needful|situation|kram|zeug|gesamte|gesamten|unsere|unserem|unserer|unsern|ma|dat|dit|ick|icke|meim|ner|inc|corp|the board|aufzuheben|but only|aber nur|a total of|that ones|that one|bounces back|bounces|bounce|roll|rolling|split nothing|retten|also gut|haette|haette gern|needed|needs|alone|back|zurueck|erst|zuerst|first|natuerlich|of course|einmal|too|tisch|allein|doing|fine|than|bin|nervoes|noch mal eben|mal eben|eben|draus|daraus|equal|gleich grosse|jetzt gleich|luft|park|liegt|both of them|loose|quite|really|wirklich|bissel|total|genau|exactly|exakt|laufend|laufende|laufenden|running|live|grosse|grossen|i|ich|me|mir|mich|us|uns|you|du|dir|my|mein|meine|meinen|meinem|meiner|meines|mine|the|das|die|den|des|a|an|ein|eine|einem|einer|eines|nen|ne|nem|ner|n|please|pls|bitte|bitteschoen|mal|kurz|einfach|einfach so|just|simply|ok|okay|okey|hey|hi|hallo|yo|yeah|yep|ja|jo|so|like|about|roughly|circa|ca|ungefaehr|etwa|now|right now|right away|jetzt|gleich|sofort|direkt|immediately|today|heute|asap|straight away|at market|at the market|zum marktpreis|market|will|want|want to|wanna|would|would like|would like to|id|id like|id like to|ill|im|i am|we|wir|lets|let us|lass uns|moechte|moecht|wuerd|wuerde|wuerd gern|wuerde gern|gern|gerne|can|can you|could you|kannst|kannst du|koenntest du|koennen wir|need|need to|brauch|brauche|soll|sollen|sollst|gonna|going to|got to|gotta|muss|thanks|thank you|thx|danke|cheers|mate|man|bro|dude|alter|digga|for|fuer|with|mit|on|in|im|am|an|as|als|is|ist|are|sind|be|sein|have|has|hab|habe|haben|hat|ive|there|da|here|hier|up on|per|via|gerade|grad|gerad|aktuell|currently|offen|offene|offenen|offener|opened|yet|still|noch offen|immer|total|hm|hmm|um|uh|uhm|aeh|aehm|eh|oh|also gut|na|na gut|honestly|ehrlich|bloss|somewhere|automatisch|automatically|auto|wieder|again|schon|already|that are|die gerade|which are|that is|thats|where|das ist|der ist|die ist|new|neuen|neue|neuer|neues|small|kleine|kleinen|kleiner|nice|schoen|schoene|schoenen|quick|schnell|sized|deal|geld|money|dollar|dollars|usd|bucks|zusammen|together|in one go|auf einmal|at once|reicht|enough|passt|richtig|right|away from|entfernt|setze ich|someone|sleeping|darauf|drauf dass|dass|that it|its price|the price|der kurs|der preis|kurse|chart|rein|zum|zur|beim|ans|aufs|geht|gehts|goes|gets|get to|werden|wird|liegen|steht das|i have|die ich habe|ich habe|i own|i hold|die ich halte|owned|then',
  ],
  ['index', 'index|index trade|index trades|index position|indices|indizes|indextrade|indextrades|indexposition'],
  // What else people say for the same things.
  ['statt', 'statt|instead of|anstatt|anstelle von|rather than|and not|und nicht'],
  [
    'buy',
    'pick me up|pick us up|nibble|nibble on|snap up|load up on|collect|erwerben|einsammeln|zulegen|leg mir zu|anschaffen|bestellen|bestell|order me|buy up|reinkaufen|rein mit|punt on|get myself|hol mir|besorgen|besorg mir|goenn mir|goenn|deck mich ein mit',
  ],
  ['sell', 'sale|verkaufen will|veraeussern|losschlagen|flog|get shot of|sell down|abgeben|gib ab|vk'],
  [
    'close',
    'lock in|bail|bail out|cover|buy back|buy to cover|zurueckkaufen|kauf zurueck|zurueckkauf|eindecken|deck ein|einsacken|sack ein|einstreichen|streich ein|aufheben|wrap up|get flat|go flat|be done with|bin raus aus|ich will raus aus|will raus aus|raus aus meinem|raus aus meiner|weghauen|abschliessen|wickel ab|abwickeln|beend|beende|schluss mit|cash|trennen|verabschiede|pull the plug on|call it a day on|glattgestellt|close up|shut off|shutdown|exitt|clos|schliess ab|weg damit|loese auf|aufgeloest|verkauf komplett',
  ],
  [
    'do',
    'knock|chop|probier|probiere|try|wirf|schick|schicke|schmeisse|haue|reinhauen|reinstecken|einsetzen|setz ein|setze ein|anlegen|leg an|allocate|arrange|einrichten|richte ein|richte|initiate|execute|platziere|platzier|platzieren|hinlegen|hinstellen|eintragen|trag ein|trag|erfassen|erfasse|vormerken|lay|whack|bung|slam|plonk|dump in|put on|lets go|go with|geh mit|pack rein|versehen|versieh|verpass|einbauen|bau ein|have|want in|deploy|commit|assign|spekulier|spekuliere|spekulieren|zock|zocken|punt|gamble|lass uns|verwende|verwenden|benutz|benutze|lauf|starten',
  ],
  [
    'cancel',
    'storniern|canceled|cancelle|cancell|rausloeschen|zuruecknehmen|nimm zurueck|abblasen|blas ab|bin it|scrap|revoke|rescind|pull|vergiss|kill off|streichen|verwerfen|verwirf|remove|loeschen',
  ],
  [
    'move',
    'hochsetzen|setz hoch|setze hoch|runtersetzen|setz runter|setze runter|raufsetzen|setz rauf|raufziehen|rauf ziehen|hochschieben|schieb|schiebe|schieben|runterschieben|vorziehen|nudge|reprice|revise|amend|edit|update|anheben|absenken|herabsetzen|heraufsetzen|umstellen|stell um|abaendern|nachziehn|ziehn|drag|scoot|shove|reset|korrigiere|korrigieren|justier|justiere|versetz|versetze|verlege|verleg|verlegen|enger ziehen',
  ],
  [
    'flip',
    'wechseln|wechsel|wechsel die seite|andersrum|flipping|swap sides|go the other way|other way round|umschwenken|umdreh|drehen um|turn it around|turn it round',
  ],
  [
    'alert',
    'lmk|shout|holler|give me a ping|buzz me|buzz|text me|message me|schreib mir|schreib|schick mir|schick mir ne nachricht|sag bitte bescheid|kursalarm|kurswecker|nachricht|push|pushnachricht|melden|meld|melde|warn|warne|warnen|reminder|erinnere mich|erinner|erinnere|klingel|klingeln|pieps|piepsen|bimmeln|say something|hinweis|tell|signal|signalisier|informier mich|informiere mich|call out|sing out|mitteilung|benachrichtigen|einen alarm|set an alarm|alarm mich',
  ],
  [
    'add',
    'topup|addier|addiere|addieren|dazupacken|pack dazu|leg nach|lege nach|zuschiessen|schiess zu|obendrauf packen|pack drauf|packe drauf|leg drauf|lege drauf|dazulegen|dazukaufen|kauf dazu|kaufe dazu|hinzufuegen|fueg hinzu|fuege hinzu|vergroessere|vergroesser|vergroessern|aufstockung|beef up|bulk up|double down|weitern|zusaetzliche|zusaetzlichen|extra auf|noch was|noch mehr|noch einmal|noch einen|noch eine|noch ein',
  ],
  [
    'out',
    'gone|knock off|peel off|peel|chop off|shave off|skim|skim off|slice off|lighten|lighten up|scale out|scale down|kuerze|kuerz|kuerzen|runterfahren|fahr runter|verkleinern|abstossen|abschneiden|schneid ab|zieh ab|hol raus|hole raus|nimm raus|nehm raus|zieh raus|ziehe raus|rausholen|herausholen|raushaben|rauszuziehen|rauswerfen|wirf raus|schmeiss raus|rausschmeissen|get rid|minimier|trimm|weghaben|abzwacken|freimachen|let go of|come off|ausbuchen|abknapsen',
  ],
  ['halve', 'halfen|halve it|in der mitte teilen|half the size'],
  [
    'long',
    'buying the dip on|going higher|go higher|will go up|wird steigen|on the long side|long side|longseite|longposition|longpositionen|longtrade|longtrades|longe|bull|auf steigend|nach oben gehen|geht hoch|zulegt|pops|to pop|rallies|to rally|to the moon|on the upside',
  ],
  [
    'short',
    'kurz gehen|geh kurz|kurz auf|short side|shortseite|shortposition|shortpositionen|shorttrade|shorttrades|bear|fade|auf fallend|wird fallen|will go down|will drop|going lower|go lower|nach unten gehen|baisse|on the downside|leerverkaeufe|sell short|short sell',
  ],
  [
    'up',
    'pop|popping|jumps|jump|moves up|comes up|climbing to|hochkommt|hochlaeuft|raufgeht|rauf geht|klettert|zieht an|anzieht|springt|waechst|gains|rallye|rallying|bounces|rebounds|steig|zulegen|raufkommt|raufklettert|hochklettert|aufwaerts|spikes|ueberschreitet|uebersteigt|hoehergeht',
  ],
  [
    'down',
    'falls|pulls back|comes down|runterkommt|runter kommt|zurueckkommt|zurueckfaellt|nachgibt|dippt|dumpt|dumps|einbricht|absackt|sackt|rutscht ab|sinks|sinking|tumbles|collapses|craters|abrutscht|faellt|abstuerzen|dip below|unterschreitet|gets down|tanking|plunges|runterrutscht|crashing|crash|drunter faellt|to drop to|dropped to',
  ],
  [
    'coin',
    'real|echte|echten|echter|echtes|echt coins|the real thing|the real coin|the real coins|real coin|richtigen coins|actual|itself|muenzbestand|to keep|zum behalten|coinmaessig|coins davon|hodl|spot coin|spot coins|spotwallet|spotkauf|im spot|am spot|in spot|on spot',
  ],
  [
    'trade',
    'geschaeft|deal|leveraged one|the leveraged one|gehebeltes|gehebelter|contract trade|futures trade|futures position|perp trade|perp position|hebelposition|hebelprodukt|derivat|margin position|setup|bet on|wette auf',
  ],
  ['trades', 'geschaefte|holdings|bestaende|leveraged trades|hebeltrades|hebelpositionen'],
  [
    'order',
    'auftrag|auftraege|auftraegen|kaufauftrag|kaufauftraege|verkaufsauftrag|verkaufsauftraege|kauflimit|verkaufslimit|limitauftrag|bestellung|bestellungen|unfilled|unfilled order|unfilled orders|unausgefuehrte|unausgefuehrten|queued|in the queue|outstanding|ausstehend|ausstehende|ausstehenden|gebot|gebote|offer|offers|parked|still open|still pending|noch wartet|noch offen ist|die wartet|der wartet|limitorders|sell offer|buy offer|thats waiting|that is waiting|that hasnt filled|not filled yet|wartet',
  ],
  [
    'stop',
    'invalidation|invalidated|cut loss|cut losses|cut my losses|safety net|reissleine|verlustbegrenzung|verlustgrenze|stopkurs|stoppkurs|stopppreis|stop price|stopmarke|stoplevel|stop level|protective stop|protect|protection|schutz|schutzstop|untergrenze|stop order|ausstieg im verlust|notstopp|notstop|stopplinie|exit stop|losscut|stopps setzen',
  ],
  [
    'target',
    'profit goal|goal|take profits at|cash out at|profits at|verkaufsziel|profitziel|gewinnmarke|zielmarke|zielwert|objective|gewinn mitnehmen bei|gewinne mitnehmen bei|take gains|take gains at|tps|tp1|upside target',
  ],
  ['lever', 'leveraged|levered|hebelt|hebeln|times|x leverage|mal hebel|geared up|gearing|hebels'],
  [
    'margin',
    'what i put in|of what i put in|what ive put in|what i paid in|my stake|of my stake|my own cash|my own money|own cash|of my money|of my cash|von meinem geld|von meinem eigenen|eingesetztes|eingesetzten|eingesetztem|was ich eingesetzt habe|was ich reingesteckt habe|was ich reinstecke|vom eingesetzten geld|vom eingesetzten|eingesetztes geld|eingesetzten geldes|dem eingesetzten geld|hinterlegt|sicherheitsleistung|als einsatz|als margin|skin in the game|own funds',
  ],
  [
    'free',
    'what ive got spare|what ive got free|what i got free|what ive got left|what i got left|whats left over|what is left over|what i have spare|whats spare|whats available|whats free|what is available|was noch frei ist|was frei ist|was ich frei habe|was ich frei hab|was ich noch frei hab|was ich noch hab|was ich noch habe|was uebrig ist|was noch da ist|guthaben|guthaben das frei ist|freie|freien|freies|freiem|freies|verfuegbar|verfuegbare|verfuegbaren|verfuegbares|available cash|unused cash|unused money|unused|idle cash|leftover|uebriges geld|restgeld|remaining cash|uninvested|cash balance|cashbestand|barbestand|kohle|loose change|spending money',
  ],
  [
    'account',
    'gesamtkapital|kapital|gesamtvermoegen|vermoegen|equity|account value|kontowert|kontostand|total capital|capital|whole portfolio|total portfolio|everything i have|allem was ich habe|allem was ich hab',
  ],
  [
    'loss',
    'am down|gets to minus|if im losing|lose no more than|losing more than|wehtut|kosten|verlier ich|verliere ich|kursverlust|abschreiben|drawdown|down by|im down by|draufzahle|its down|weg waeren|weg wegen',
  ],
  [
    'gain',
    'win|gewonnen|gewinne ich|mach ich|im plus bin|verdient hab|verdient habe|verdient|einbringt|bringt|up by|i win|make me|makes me|ill make|its up|einspielt|earn|in profit by|im gewinn bin|gut gemacht',
  ],
  [
    'bound',
    'maximum of|a maximum of|a max of|max of|up to a maximum of|bis zu|hoechstens noch|allerhoechstens|limit it to|limit the loss to|cap it at|cap the loss at|cap|begrenz|begrenze|begrenzen|begrenzt auf|not a penny more than',
  ],
  ['worth', 'in value|gross|big|fuer insgesamt|in der hoehe von|in hoehe von|amounting to|for a total of'],
  [
    'unit',
    'stuecke|bars|tokens worth|barrel oil|pieces of|anteile|anteil|stk|aktien davon|ounces of|barrels of|shares of|shares in|unzen von|fass von|aktien von|stueck von',
  ],
  [
    'proceeds',
    'what comes back|whatever comes back|what comes out|whatever comes out|what comes in|whatever comes in|what that gives|what it gives|what that gives me|was zurueckkommt|was da rauskommt|was dabei rumkommt|was dadurch frei wird|was frei wird|the cash you get|the cash i get|the money i get|the winnings|winnings|die einnahmen|einnahmen|der erloes|den erloes|dem ganzen geld|the cash from it|dem geld davon|geld daraus|money out of it',
  ],
  ['none', 'forget the|skip the|not a|never mind the|null komma|kein bisschen'],
  [
    'entry',
    'where i entered|where i came in|purchase price|buy price|buyin|buy in price|breakeven price|einstandskurs|kaufkurs|wo ich eingestiegen bin|wo ich rein bin|wo ich gekauft hab|wo ich gekauft habe|wo ich reingegangen bin|null linie|nulllinie|plus minus null|plusminus null|cost price|dahin wo ich eingestiegen bin',
  ],
  ['limit', 'limitpreis|limit price|limitkurs|not more than|for no more than'],
  ['each', 'each one|for each|each time|at each|per order|pro order|pro stueck|pro kurs|je order'],
  [
    'steps',
    'rungs|rung|legs|slices|orders at|scaled|scaling|staffeln|haeppchen|portionen|stuecken|equal parts|gleichen teilen|gleichen stuecken|evenly|equally|gleichmaessig|zu gleichen teilen',
  ],
  ['rest', 'whatevers left|whats left of it|whats left of them|was uebrig bleibt|uebrig|den uebrigen|restliche|vom rest'],
  [
    'some',
    'some of|bit|a tad|a tiny bit|a small bit|a small part|ein stueck|ein stueckchen|ein klein wenig|ein wenig|wenig|einige|ne handvoll|a handful|a couple|a couple of|a load of|a pile of|a ton of|jede menge|viel',
  ],
  [
    'win',
    'that made me money|that is making me money|thats making me money|making me money|that are up|that is up|thats up|are up|that made money|making profit|die im plus sind|der im plus ist|die gewinn machen|der gewinn macht|in the money|running well|doing well|gut laufende|gut laufenden|gewinntrade|gewinntrades|gewinnbringend|gewinnende|gewinnenden|profitablen|profitable|profitabel|in den gruenen zahlen|that wins|die laufen|gewinner trade|gewinner trades|up money',
  ],
  [
    'lose',
    'that is losing|thats losing|that are losing|thats losing money|that are down|that is down|thats down|are down|that lost|der gerade verliert|die gerade verlieren|der verliert|die verlieren|die im minus sind|der im minus ist|losing money|verlustbringer|verlusttrade|verlusttrades|verlustposition|verlustpositionen|verlustreich|verlustreichen|minus trade|minus trades|minustrade|minustrades|schwachen|hurting|bleeding money|that hurts|in den roten zahlen|loser trade|loser trades|den bach runter|verlierende|verlierenden',
  ],
  [
    'oldest',
    'the first one|first one|i opened first|that i opened first|erstes aufgemacht|als erstes aufgemacht|was ich als erstes aufgemacht hab|was ich als erstes aufgemacht habe|zuerst eroeffnet|the one ive had longest|had the longest|that ive had the longest|ive held longest|open the longest|been open longest|been running longest|laengsten laeuft|am laengsten laeuft|erster trade|allerersten|longest open|longest held',
  ],
  [
    'newest',
    'i opened most recently|opened most recently|most recently opened|last opened|the last thing i opened|freshest|the one i just opened|i just put on|gerade aufgemacht hab|gerade erst aufgemacht|gerade eroeffnet|zuletzt aufgemacht hab|zuletzt aufgemacht habe|letzter|juengster|the latest one|latest one|frischesten|frischeste',
  ],
  ['biggest', 'fattest|heaviest|chunkiest|gewichtigsten|groesstem|groesstes|teuersten|largest one|biggest one'],
  ['smallest', 'littlest|kleinstem|kleinstes|tiniest one|smallest one|winzigsten'],
  [
    'best',
    'most profitable|that made the most|making the most|with the most profit|am meisten gewinn|mit dem meisten gewinn|am meisten im plus|profitabelsten|biggest winner|best performer|biggest gain|groessten gewinner|groesster gewinner|groessten gewinn|dicksten gewinner|most in profit|up the most|gewinnbringendsten|am besten dasteht',
  ],
  [
    'worst',
    'most losing|losing the most|with the most loss|biggest loser|worst performer|biggest loss|groessten verlierer|groesster verlierer|groessten verlust|dicksten verlierer|am meisten verlust|am meisten im minus|am meisten verliert|down the most|hurting the most|hurts the most|am schlechtesten dasteht',
  ],
  [
    'toplever',
    'riskiest|highest geared|most leverage|the highest leverage|with the highest leverage|mit dem hoechsten hebel|mit dem groessten hebel|mit dem meisten hebel|mit am meisten hebel|staerksten gehebelt|am staerksten gehebelten|am staerksten gehebelt|highest levered',
  ],
  [
    'lowlever',
    'with the lowest leverage|with the least leverage|least leverage|mit dem niedrigsten hebel|mit dem kleinsten hebel|mit dem geringsten hebel',
  ],
  ['stock', 'share trade|share trades|share position|boersentrade|aktien trade|aktien trades|aktien position|aktien positionen'],
  [
    'crypto',
    'crypto trade|crypto trades|crypto position|crypto positions|krypto trade|krypto trades|krypto positionen|kryptowaehrung|kryptowaehrungen|cryptocurrency|cryptocurrencies|coin trades|coin trade',
  ],
  [
    'goods',
    'commodity trade|commodity trades|rohstofftrade|rohstofftrades|rohstoff trade|rohstoff trades|metal trade|metals trade|edelmetall|edelmetalle',
  ],
  [
    'nostop',
    'that has no stop|has no stop|thats missing a stop|missing a stop|missing stops|no stop on it|no stop on them|still without a stop|noch keinen stop hat|keinen stop hat|die noch keinen stop haben|der noch keinen stop hat|ohne absicherung|nicht abgesichert|unabgesicherten|naked',
  ],
  ['withstop', 'that has a stop|has a stop|with stops|einen stop hat|der einen stop hat|abgesicherten|abgesichert'],
  ['only', 'the only|just the one|sole|einzig|bloss den|bloss die|ausschliesslich'],
  [
    'all',
    'every last|every last one|every last bit|every bit of|jeden letzten|the whole lot|whole lot|the whole thing|whole thing|the full|alles komplett|saemtliches|alles raus|completly|totally|restlos|the entire|vollstaendige|komplettes|bis auf null|100 prozent|every one|each and every|all my',
  ],
  [
    'except',
    'excluding|ohne den|ohne die|with the exception of|mit ausnahme von|abgesehen von|alles andere als|not counting|bar the|save for|aber ohne',
  ],
  [
    'keep',
    'stay|stays|stay open|stay on|stays on|stays open|bleib|weiterlaufen|weiter laufen|laeuft weiter|laufen weiter|soll weiterlaufen|soll weiter laufen|keep it open|keep them open|keep it|keep that|keep those|keep them|keep the rest|leave the rest|behalt den|behalte ich|behalt ich|will behalten|hang on to|hold on to|bleibt drin|bleibt offen|bleibt so|unberuehrt|nicht anfassen|finger weg von|hands off',
  ],
  [
    'when',
    'assuming|provided|falls|wenns|should it|if it|if they|wenn er|wenn es|wenn sie|erst wenn|only if|only when|nur wenn|nur falls|bis|till|til|the second|the minute|the day|in dem moment',
  ],
  [
    'at',
    'for a price of|fuer einen preis von|triggers at|trigger|kurs von|preis von|level|marke|marke von|mark|the mark of|zu einem preis von|zum kurs|strike|bei rund|bei etwa|at around|at about|at roughly',
  ],
  ['under', 'underneath|drunter liegt|unterm|beneath|south of|knapp unter|just under|just below|tiefer als|niedriger als|lower than'],
  ['over', 'north of|ueberm|knapp ueber|just over|just above|hoeher als|higher than|jenseits von|beyond|more than'],
  ['to', 'runter zu|bis zu|bis auf|all the way to|back to|zurueck auf|auf ungefaehr|hin zu|nach'],
  ['by', 'enger|tighter|closer|by another|um weitere|loosen|widen|looser|weiter'],
  [
    'and',
    'followed by|additionally|darueber hinaus|zudem|noch dazu|erstens|zweitens|drittens|firstly|secondly|next|as well as|sowie auch|und zwar|and then also|plus noch|with it|while youre at it|wenn du schon dabei bist|anschliessend',
  ],
  [
    'fix',
    'on second thought|on second thoughts|second thoughts|or rather|bzw|beziehungsweise|vielmehr|let me rephrase|not that|falsch|wrong|mist|shit|damn|verdammt|oh no|oh wait|uh no|ah no|ah ne|aeh nein|aeh nee|my mistake|mein fehler|ich korrigiere|correct that|i take that back|typo|vertippt|nochmal von vorn|start over|pardon|verzeihung|entschuldigung|excuse me|falsch gesagt|ich wollte sagen|i meant to say|i should say|eigentlich|rethink|hmm no|hm nee|ach was|ach komm|aendere das|nah wait|nono|no no|nein nein|umm no',
  ],
  ['not', 'aint|not going to|wont|wouldnt|shouldnt|didnt|cant|cannot|niemals|keinesfalls|auf keinen fall|refuse to|without me'],
  ['it', 'hes|itll|its|dessen|diese da|den da|die da|das da|das ding|the thing|that thing|jenen|dieser|dieses|selbst'],
  [
    'fill',
    'das ist mir zu weit|das ist zu weit|zu weit|zu weit weg|zu nah|zu eng|zu viel|zu wenig|zu hoch|zu tief|too far|too close|too tight|too much|too little|too high|too low|thats too much|thats too far|thats too close|das ist zu viel|das ist mir zu viel|real quick|bitte echt|grosse|reckon|i reckon|i think|i guess|ich glaub|ich glaube|glaub|glaube|glaub ich|denk|denke|denke ich|ich denke|meiner meinung nach|imo|feel like|i feel like|ich hab das gefuehl|irgendwie|mal wieder|egal|whatever|kindly|quickly|schnell mal|rasch|flott|flugs|tiny|little|klitzekleine|klitzekleinen|winzig|winzige|winzigen|ganz klein|ganz kleinen|klein|kleines|crazy|verrueckten|verrueckter|wild|fancy|safe|sicher|to be safe|just to be safe|zur sicherheit|sicherheitshalber|vorsichtshalber|baby steps|cheeky|nette|netten|netter|solid|solide|soliden|decent|ordentlich|ordentliche|ordentlichen|dicke|dicken|fette|fetten|braucht|brauchts|will ich|ich will|ich moechte|ich haette gern|haett|haett gern|haett ich gern|i need|i want|i want a|i wanna|i would|would you|will you|could you please|kannst du mir|kannst du mal|mach mir|lemme|let me|ey|moin|servus|gruess dich|hello|hi there|hey there|good morning|guten morgen|guten tag|guten abend|good evening|haha|lol|ha|ah|aha|na ja|naja|tja|also dann|na dann|alright|alrighty|right then|okie|sure|klar|genau so|perfekt|danke dir|dankeschoen|vielen dank|thanks a lot|ta|pal|buddy|mein freund|freund|chef|boss|alda|bruder|kumpel|sir|computer|app|thing|dings|fresh|frisch|frische|frischen|another one|brand new|nagelneu|own|eigene|eigenen|eigener|self|bestehende|bestehenden|existing|current|aktuelle|aktuellen|jetzige|jetzigen|momentan|im moment|at the moment|momentane|momentanen|of mine|von mir|meins|das von mir|on it|on them|on that|darin|drin|drinnen|inside|the market|markt|am markt|zum markt|market price|marktpreis|for now|erstmal|erst mal|fuers erste|vorerst|for the moment|today|heute noch|heut|this morning|heute morgen|a small|a little|a quick|ein kleiner|einen kleinen|einen schnellen|ein schneller|also nur|only just|insgesamt|overall|all in all|together|in summe|alles zusammen|once|one time|einmalig|again please|wie gesagt|as i said|as said|you know|weisst du|weisste|oder so|or so|or something|irgendwas um|so um die|so etwa|so circa|so ungefaehr|in etwa|rund|knapp|gut|or thereabouts|give or take|same|the same|gleiche|gleichen|dieselbe|denselben|side|seite|richtung|direction|position size|amount|betrag|summe|sum|number|zahl|wert von|price of|kurs von|auf den|auf die|auf das|an den|an die|bei meinem|bei meiner|bei meinen|bei der|bei den|bei dem|in my|on my|to my|for my|of my|from my|with my|at my|vorhin|earlier|von vorhin|von eben|von heute|gerade eben|just now|see|look|schau|guck|hoer zu|listen|pass auf|gehoert|stock|kindly|if you can|if possible|wenn moeglich|wenns geht|geht das|passt das|if thats ok|when you can|when you get a chance|wenn du kannst|good|gute|guter|guten|great|fine|super|cool|toll|sweet|awesome|voll|echt jetzt|yes|yup|jep|jup|jawohl|yessir|los|los gehts|go go|go on|come on|komm|komm schon|auf gehts|vamos|the full thing',
  ],
];
interface Known {
  readonly sort: Sort;
  readonly words: readonly string[];
}
let book: Map<string, Known[]> | null = null;
/** Every phrase under its first word, the longest first. */
function shelf(): Map<string, Known[]> {
  if (book) return book;
  book = new Map();
  for (const [sort, list] of [...LIST, ...MORE])
    for (const phrase of list.split('|')) {
      const words = phrase.split(' ');
      const row = book.get(words[0]!);
      if (row) row.push({ sort, words });
      else book.set(words[0]!, [{ sort, words }]);
    }
  for (const row of book.values()) row.sort((a, b) => b.words.length - a.words.length);
  return book;
}
const DEEDS: ReadonlySet<Sort> = new Set(['buy', 'sell', 'close', 'do', 'cancel', 'move', 'flip', 'add', 'out', 'halve', 'double', 'keep']);
function formOf(w: string): Sort | null {
  if (w.length < 5) return null;
  const stems = [/^(.{3,}?)(?:st|en|ste|e|n|t)$/.exec(w)?.[1], /^(.{3,})ing$/.exec(w)?.[1]].filter((x): x is string => !!x);
  for (const stem of stems)
    for (const end of ['', 'e', 'en', 'n']) {
      const row =
        shelf()
          .get(stem + end)
          ?.filter((k) => k.words.length === 1 && DEEDS.has(k.sort)) ?? [];
      if (row.length && !/^(?:sold|bought|closed)$/.test(w)) return row[0]!.sort;
    }
  return null;
}
/** Names of markets that are ordinary words, in small letters. */
const PLAIN =
  /^(?:people|usual|meme|alt|sand|virtual|stable|mega|snow|bird|cost|prove|nu|smh|arm|pump|baby|super|net|app|move|me|be|now|not|gram|hyper|lite|gas|near|dot)$/;
export interface Word {
  readonly sort: Sort;
  /** All that this word can do. The parts of the sentence around it decide. */
  readonly can: ReadonlySet<Sort>;
  readonly said: string;
  readonly fig?: Figure;
  readonly coin?: Coin;
  /** Nobody knew it, and it was passed over. */
  readonly odd?: true;
  /** A number that counts the coins or shares behind it. */
  readonly counts?: true;
}
export interface Sentence {
  readonly words: readonly Word[];
  readonly text: string;
  readonly figures: readonly Figure[];
}
/** The sentence in the words of the list. What isn't in it stands there as `unknown`. */
export function wordsOf(sentence: string, all: readonly Market[]): Sentence {
  const { text, figures, coins } = take(sentence, all),
    given = text.trim().split(/\s+/).filter(Boolean),
    out: Word[] = [];
  for (let i = 0; i < given.length;) {
    const w = given[i]!,
      sign = /^([NDCXRSFT])(\d+)$/.exec(w),
      coin = /^M(\d+)$/.exec(w);
    if (sign) {
      out.push({ sort: 'fig', can: new Set(['fig']), said: w, fig: figures[Number(sign[2])]! });
      i++;
      continue;
    }
    if (coin) {
      const name = coins[Number(coin[1])]!;
      i++;
      // "The coins" alone are what they own, and no share of Coinbase.
      if (/^coins?$/i.test(name.said)) {
        out.push({ sort: 'coin', can: new Set(['coin']), said: 'coins' });
        continue;
      }
      // "Close gold, people are mad today": an ordinary word, beside a name that is one for sure.
      if (
        PLAIN.test(name.said) &&
        // "Link and Near": in a list of names it is one.
        !(
          /^(?:and|und|,)$/.test(given[i - 2] ?? '') &&
          /^M\d+$/.test(given[i - 3] ?? '') &&
          (!given[i] || /^(?:for|fuer|with|mit|je|each|coins?|at|bei|[.,]|please|bitte|kaufen|long|short|and|und)$/.test(given[i]!))
        ) &&
        !(/^M\d+$/.test(given[i - 2] ?? '') && /^(?:and|und|,)$/.test(given[i] ?? '') && /^M\d+$/.test(given[i + 1] ?? '')) &&
        coins.some((k) => !PLAIN.test(k.said)) &&
        !(sentence !== sentence.toUpperCase() && patterned(`(?<!\\p{L})${name.said.toUpperCase()}(?!\\p{L})`, 'u').test(sentence))
      ) {
        out.push({ sort: 'unknown', can: new Set(['unknown']), said: name.said });
        continue;
      }
      out.push({ sort: 'market', can: new Set(['market']), said: w, coin: name });
      // A name that swallowed the word behind it.
      if (/(?:trades?|position|posi)$/i.test(name.said)) out.push({ sort: 'trade', can: new Set(['trade']), said: 'trade' });
      if (/(?:link|sui|ada|sol|eth|btc) ?coins?$/i.test(name.said) || / coins$/i.test(name.said))
        out.push({ sort: 'coin', can: new Set(['coin']), said: 'coins' });
      continue;
    }
    // "Half the link": an ordinary word elsewhere, and the name of a market in a sentence whose other words are all known.
    if (!shelf().has(w)) {
      const ms = all.filter((m) => m.base.toLowerCase() === w);
      if (ms.length) {
        out.push({ sort: 'market', can: new Set(['market']), said: w, coin: { said: w, ms } });
        i++;
        continue;
      }
    }
    const row = shelf().get(w) ?? [],
      fits = row.filter((k) => k.words.every((x, n) => given[i + n] === x)),
      long = fits[0]?.words.length ?? 1,
      same = fits.filter((k) => k.words.length === long);
    // "Verkaufst", "steckst", "closing": another form of a verb that is known.
    if (!same.length) {
      const verb = formOf(w);
      if (verb) {
        out.push({ sort: verb, can: new Set([verb]), said: w });
        i++;
        continue;
      }
    }
    out.push(
      same.length
        ? { sort: same[0]!.sort, can: new Set(same.map((k) => k.sort)), said: given.slice(i, i + long).join(' ') }
        : { sort: 'unknown', can: new Set(['unknown']), said: w },
    );
    i += long;
  }
  return { words: out, text, figures };
}
