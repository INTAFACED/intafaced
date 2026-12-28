/**
 * Other ways to say what the rules already know. A line is read only where the sentence, as it was said, left a word or a figure over, and its result has to
 * leave nothing over. In a line `-` is nothing at all, `#` is a figure, `@` a market, `a|b` one of them, and a word with `?` may be missing. Words that only fill, such as "just" or
 * "mal", may stand anywhere in between. `*` is a word that nobody here knows, and `$` the end of a thought.
 */
const LINES = `
nimm|nehm|nehme bei|von|beim @ den|die|meinen|mal|bitte? gewinn|gewinne|profit|profite mit => take profit on @
nimm|nehm|nehme den|die|meinen|mal|bitte? gewinn|gewinne|profit|profite bei|von|beim @ mit => take profit on @
teilverkauf|teilschliessung|teilverkaufen|teilschliessen @ # => verkauf # von @
# riskieren|risiko|risk => riskier #
# einsatz => fuer #
@ all|completely|fully out|off please|bitte|now? $ => close @
throw|chuck|kick|toss|boot|yeet out my|the? @ => close @
sell|close|dump|exit my|the? @ if|when|once|either it gets|goes|rises|climbs|hits|reaches|is|either up? to|at? # or if|when? it? drops|falls|dips|goes|sinks|gets|back|down|below|under down|back? to|below|under|at? # => @ target #1 stop #2
verkauf|verkaufe|schliess mein|meinen|den? @ wenn|falls|sobald er|es|sie? bei|auf|ueber|die? # ist|steigt|erreicht|geht|kommt? oder auf|unter|bei|wieder # faellt|ist|sinkt|geht|rutscht? => @ target #1 stop #2
all in|into|on @ => buy @ with all my cash
once|when|if|sobald|wenn|falls|as soon? as? @ is|gets|goes|comes|ist|kommt|geht back|wieder|zurueck? to|at|on|auf|bei|am breakeven|entry|einstand then|dann? just|einfach? sell|close|dump|raus|out|verkauf|verkaufen|schliess it|them|es|ihn|das? => @ target at entry
once|when|if|sobald|wenn|falls|as soon? as? @ is|gets|goes|comes|ist|kommt|geht back|wieder|zurueck? to|at|auf|bei what|dem|das i|was|wo paid|ich for|bezahlt? it|habe|hab? then|dann? just|einfach? sell|close|dump|raus|out|verkauf|verkaufen|schliess it|them|es|ihn|das? => @ target at entry
cancel|kill|scrap|bin|loesch|loesche|storniere|stornier|streich that|the|my|den|die|das? @ thing|one|ding|teil|buy|bid|order|teilchen thats|which|that|das|die|der is|ist? still|noch|just? waiting|open|pending|sitting|there|wartet|offen there|ist|is? => cancel @ order
aendern|aender|aendere|change|edit|update|move|set|setz|setze|stell|leg|verschieb|verschiebe sie|du? bitte|mal? my|meine|die|the? offene|wartende|pending|open|waiting|existing|resting @ order|buy|bid|kauforder|limit|auftrag price|preis? auf|to|at # => change my @ order to #
aendern|aender|aendere sie|du? bitte|mal? my|meine|die|the? @ order|buy|bid|kauforder|limit|auftrag price|preis? auf|to|at # => change my @ order to #
change|move|set|update|adjust the? price|limit on|of|for my|the|that pending|open|waiting|resting? @ buy|order|bid to|auf|at # => change my @ order to #
bei|an der|meiner|die|meine order|kauforder fuer|von|auf|bei @ geh|geht|gehen mal|bitte? mit dem|den preis|limit auf # runter|hoch|rauf? => change my @ order to #
kauforder|kaufauftrag|limitorder @ fuer|ueber|for? # bei|at|zu # => kauf @ fuer #1 bei #2
get|gets|go|goes|come|comes|climb|climbs|move|moves|is back|right above|over => goes above
get|gets|go|goes|come|comes|fall|falls|move|moves|is back|right below|under => goes below
ach|nee|no|na|actually|oder|doch|ne ,? # reichen|reicht|genuegen|genuegt|langen|langt|tuts|tun => , nein , lieber #
actually|no|nah|oh|well ,? # is|are|will|would enough|do|plenty|fine => , no make that #
ab # bei|fuer @ bitte? einmal|mal? melden|meld|melde|bescheid dich|geben|sagen? => sag bescheid wenn @ # erreicht
if|when i|we can|could? get|have|grab|buy them|it|those|some for|at # each|apiece|a|per? piece|coin|pop? => at #
wenn|falls ich|wir sie|die|das|den|welche fuer|zu|um # das|pro? stueck? krieg|kriege|bekomm|bekomme|bekommen|kriegen => bei #
meldung|nachricht|signal|info|hinweis|benachrichtigung|push|mitteilung wenn|sobald|falls => sag bescheid wenn
meldung|nachricht|signal|info|hinweis|benachrichtigung|push|mitteilung bei|ab @ # => sag bescheid wenn @ # erreicht
sicher|sichere|sichern|schuetz|schuetze mich|mir|das|es|ihn|die|sie? bei # ab|runter? => stop bei #
bei|beim|an|auf meinem|meiner|dem|der? @ long|short? fehlt|fehlen noch? ein|der|nen|einen? stop|stopp|stoploss loss? mach|setz|leg|pack den|ihn|einen? mal? auf|bei # => @ stop auf #
take|bank|nimm|grab the|den|my? win|winnings|gewinn|gewinne at|bei # => target #
how|what about a heads|headsup|nudge|ping|shout|text up? if|when|once => tell me when
kann|koennte|koennt|duerfte ich bitte? eine|ne|nen|einen|n? benachrichtigung|nachricht|info|meldung|alarm|hinweis|push|mitteilung bekommen|kriegen|haben ,? sobald|wenn|falls sich? der|die? kurs|preis? von|vom? => sag bescheid wenn
can|could i get|have a|an? alert|message|ping|text|notification|heads|nudge up? when|if|once => tell me when
fueg|fuege|fuegen sie? bei|beim|zu|zum @ noch? # margin|marge|sicherheit hinzu|dazu => add # margin to @
top|bump up? the|my? margin|collateral on|for|of|behind|to my|the? short by|with|for # => add # margin to my short
top|bump up? the|my? margin|collateral on|for|of|behind|to my|the? long by|with|for # => add # margin to my long
top|bump up? the|my? margin|collateral on|for|of|behind my|the? @ by|with # => add # margin to @
bei|beim @ bitte|noch? # mehr margin|marge => add # margin to @
bei|beim @ bitte|noch? # margin|marge mehr|dazu|drauf|extra => add # margin to @
clear|wipe|kill|remove|delete|scrap|bin|pull out|up? any|all|the|every orders|order that|which? havent|arent|hasnt|didnt gone|filled|executed|been|triggered|done|go|fill through|filled|executed|triggered? yet? => cancel all orders
ich|i will|moechte|brauche|brauch|want|need die|den|meine|the|my|that order|kauforder|auftrag|bid fuer|for|bei|on|auf @ doch? nicht mehr drin|offen|stehen|laufen? haben? => cancel @ order
ich|i will|moechte|brauche|brauch|want|need die|den|meine|the|my|that @ order|kauforder|auftrag|bid doch? nicht mehr drin|offen|stehen|laufen? haben? => cancel @ order
i? dont want|need the|my|that @ order|bid anymore => cancel @ order
nimm|nehm|hol bei # den|meinen|die? gewinn|gewinne|profit mit? => ziel bei #
bei|on|for|fuer @ den|the? stop|stopp und|and den|the? ziel|target|tp beide|both? loeschen|weg|raus|off|entfernen|rausnehmen => @ kein stop , kein ziel
lass|lasst uns|us short gehen|go auf|in|bei|mit? den|die|das|the? => short
lass|lasst uns|us long gehen|go auf|in|bei|mit? den|die|das|the? => long
no more shorts for me? ,? close|kill them all => close all shorts
no more longs for me? ,? close|kill them all => close all longs
keine shorts mehr ,? mach|schliess|verkauf alle|sie zu? => close all shorts
keine longs mehr ,? mach|schliess|verkauf alle|sie zu? => close all longs
kannst|koennt|koennen du|ihr|sie? mich bei|ab # fuer|bei @ benachrichtigen|informieren|warnen|erinnern und bei|ab # fuer|bei @ => sag bescheid wenn @1 #1 erreicht und wenn @2 #2 erreicht
kannst|koennt|koennen du|ihr|sie? mich bei|ab # fuer|bei @ benachrichtigen|informieren|warnen|erinnern => sag bescheid wenn @ # erreicht
die|den|the? order|kauforder unten|da|darunter auch|gleich|direkt|noch? loeschen|weg|raus|stornieren|streichen => order loeschen
drehs|drehe|dreh das|es|den? bei|mit @ mal? um ich will da|dort|dann? jetzt? short|long sein|gehen|haben => flip @
drehs|drehe|dreh das|es|den? bei|mit @ mal? um => flip @
die|the winner|winners|gewinner|gruenen lass|lasse|let ich|i? laufen|run|weiterlaufen => -
limit entry|einstieg|order bei|at # fuer|for a|an|nen|einen|ein? @ long => long @ bei #
limit entry|einstieg|order bei|at # fuer|for a|an|nen|einen|ein? @ short => short @ bei #
make|turn|switch|change|mach|convert my|mein|meinen|the|aus? meinem? @ short into|to|in|zu? a|nen|einen|ne? long instead|daraus|stattdessen? => flip @
make|turn|switch|change|mach|convert my|mein|meinen|the|aus? meinem? @ long into|to|in|zu? a|nen|einen|ne? short instead|daraus|stattdessen? => flip @
i|ive|weve had this|that|the|my|some @ for|since ages|years|weeks|months|forever|long , => my @ ,
ich hab|habe das|den|die|mein|meinen|diese|diesen? @ jetzt? schon|seit ewig|ewigkeiten|jahren|monaten|wochen|lange|langem , => my @ ,
a? # stop on|auf|for|bei|fuer my|mein|meine|meinem|the? @ und|and my|mein|meine|meinem|the? @ $ => @1 stop #1 und @2 stop #1
a? stop at|bei|von|of|mit|auf? # on|auf|for|bei|fuer my|mein|meine|meinem|the? @ und|and my|mein|meine|meinem|the? @ $ => @1 stop #1 und @2 stop #1
ich? hab|habe? keine lust|bock|nerven|geduld mehr auf|mit den|die|das|dem|mein|meinen? @ long|short? ,? mach|schliess|verkauf|hau|nimm den|ihn|das|es|die? zu|weg|raus|dicht? => schliess @
ich|i will|want|wanna|moechte|wuerd to|heute|today? mal|jetzt? was|etwas|something riskieren|wagen|probieren|ausprobieren|risk|try , => -
let it|him|her run|ride|go|climb|rise up? to|until|till # and? then|before? you|we|i? sell|selling|close|closing|dump|cash my|the? @ => @ target at #
let|lass|hold|keep|halt|halte|leave my|the|mein|meine|meinen|den|die? @ run|ride|go|open|running|laufen|offen? until|till|til|bis i|im|ich up|made|make|earned|ahead # => @ target # profit
let|lass|hold|keep|halt|halte|leave my|the|mein|meine|meinen|den|die? @ run|ride|go|open|running|laufen|offen until|till|til|bis # => @ target at #
protect|secure|cover|safeguard|insure my|the|mein|meine|meinen? @ $ => put a stop on @
sicher|sichere|schuetz|schuetze mal|bitte? mal|bitte|mein|meine|meinen|den|das? mein|meine|meinen? @ ab? $ => put a stop on @
protect|secure|cover|safeguard|insure my|the? @ against|from a|any? drop|fall|dip|crash|move|slide? down? to|below|under # => put a stop on @ at #
i|ich dont|do|trau|traue|mag not? trust|like|believe|buy|dem|diesem|den|diesen this|the|that|in? @ pump|rally|move|bounce|spike|jump|run|dip|drop|anstieg|nicht? nicht? , => @ ,
# now|jetzt|today|heute|rightaway|gleich|sofort in|into|on|auf|ins @ => buy @ for #
dont|do|never not? let @ fall|drop|go|slip|sink below|under|beneath|to # => @ stop #
never|dont|do not? let me|us lose|drop|go|be down? more|over than # on|with|in @ => @ stop #
@ must|should|may|can|darf|soll not|never|nicht|nie fall|drop|go|slip|sink|fallen|rutschen|gehen? below|under|beneath|unter # fallen|rutschen|gehen? => @ stop #
protect|secure|cover|guard|insure|shield my|the? @ $ => stop on @
move|bring|put|set|take|zieh|setz|stell everything|all|alles|them all? to|auf breakeven|entry|einstand|einstieg => all stops to breakeven
@ darf|kann|soll|may|can|should|could|is|bleibt to? bleiben|laufen|stay|remain|run|offen|open|drin|weiterlaufen => ,
secure|lock|sicher|sichere|bank in? the|my|die|meine? gains|gewinne|profits|gewinn on|bei|beim|from|of @ long|short? ,|and|und? stop|stopp|sl => @ stop
switch|alter|tweak|reset|amend|modify|correct|revise|adjust|update my|the? @ stop|sl => change my @ stop
switch|alter|tweak|reset|amend|modify|correct|revise|adjust|update my|the? @ target|tp => change my @ target
switch|alter|tweak|reset|amend|modify|correct|revise|adjust|update my|the? stop|sl on|for|of @ => change my @ stop
switch|alter|tweak|reset|amend|modify|correct|revise|adjust|update my|the? target|tp on|for|of @ => change my @ target
limit? sell limit? order? on|for|of my? @ at # => sell @ at #
limit? buy limit? order? on|for|of @ at # => buy @ at #
secure|lock|sicher|sichere|bank|book|realise|realize in? the|my|die|meine? gains|gewinne|profits|gewinn|profit|win on|bei|beim|from|of|von|vom my|the|dem|der|meinem? @ long|short|trade|position? $ => close @
auf|bei|in @ rauf|hoch|up|nach|going oben|up? mit|with => long @ mit
auf|bei|in @ runter|down|nach|going unten|down? mit|with => short @ mit
kauf|kaufe|hol|buy|get fuer|with|for|von den|dem|the ganzen? rest|remainder von|of|vom? meines|meinem|my? geldes|geld|guthaben|guthabens|money|cash @ => buy @ with all my free money
kauf|kaufe|hol|buy|get @ fuer|with|for|von den|dem|the ganzen? rest|remainder von|of|vom? meines|meinem|my? geldes|geld|guthaben|guthabens|money|cash => buy @ with all my free money
ich hab|habe meine? meinung zu|ueber|bei @ geaendert => @
ich hab|habe meine meinung geaendert => ,
ich will # riskieren|risiko bei|auf|mit|fuer @ long => long @ risiko #
ich will # riskieren|risiko bei|auf|mit|fuer @ short => short @ risiko #
alles|alle zu|weg|raus|dicht bis auf|ausser @ => alles schliessen ausser @
@ is making|makes|making|made me nervous|sick|anxious|worried|sweat|mad|tired|angry => @
@ macht|machen mich|mir nervoes|krank|angst|sorgen|wahnsinnig|muede|fertig => @
nimm|nehme|nehm|take was|etwas|some|something|a|ein bit|bisschen? off|vom the? table|tisch => take some profit off
i|ich am|bin|im on|bei|with|mit @ im|in|up|down the? plus|minus|green|red|gruenen|roten? ,|and|und? take|nimm|nehm|sell|verkauf some|was|etwas|a money? bit|bisschen? off|vom|weg|raus? the? table|tisch? => take some profit off @
zieh|ziehe|schieb|schiebe|setz|setze|leg|lege|mach|move|raise|lift|bring|push|nimm den|the|my|meinen? stop|stopp|sl bei|von|vom|on|for @ # hoch|hoeher|rauf|nach|up|higher oben? => stop bei @ um # hoeher
zieh|ziehe|schieb|schiebe|setz|setze|leg|lege|mach|move|lower|bring|push|nimm den|the|my|meinen? stop|stopp|sl bei|von|vom|on|for @ # runter|tiefer|down|lower => stop bei @ um # tiefer
take profit|profits on|bei|of|from? @ at|bei|when? it? hits? # , only|nur|just|but? only|nur? on|with|for? # => sell #2 of @ at #1
is|feels|seems|looks|ist|wirkt far|way|a|bit|viel|etwas|bisschen? too|zu tight|close|wide|far|loose|near|eng|nah|weit|knapp|low|high for|to? me|comfort? => ,
@ and|und|& @ to|auf|zu|at breakeven|entry|einstand|einstieg => stop on @ to breakeven and stop on @ to breakeven
@ to|auf|zu|at breakeven|entry|einstand|einstieg => stop on @ to breakeven
@ stop|stopp|sl # and|und|, @ and|und|, @ to|auf|zu|at? breakeven|entry|einstand|einstieg => @ stop # and stop on @ to breakeven and stop on @ to breakeven
ziel|target|tp offen|open|egal|spaeter|later|whatever => kein ziel
stop|stopp|sl offen|egal|spaeter => kein stop
buy|long|short|get|kauf|kaufe|hol @ with|for|using|mit|fuer everything|all|alles|allem i|ive|ich|was|that|have? have|got|own|habe|hab|ich|left|geht|da? hab|habe|got|is|ist? => buy @ with all my free money
buy|get @ with|for|using all? of? my money|cash|funds|savings|balance => buy @ with all my free money
kauf|kaufe|hol @ mit|fuer meinem|mein? ganzen|gesamten|ganzes|gesamtes|kompletten? geld|guthaben|kohle => buy @ with all my free money
auf|bei|zu|um null wieder? raus|aussteigen|rausbringen|raushauen|ausstoppen => stop auf einstand
bring|bringe|hol|hole mich|uns bei|von|aus @ => @
gonna|going|goes|geht|will|is|s to|gonna? tank|crater|plummet|nosedive|implode|collapse|tumble|plunge|sink|baden => gonna drop
gonna|going|goes|will|is|s to|gonna? skyrocket|soar|explode|surge|climb|rocket|moon => gonna rise
i|id want|like|take the upside => go long
i|id want|like|take the downside => go short
play|take|trade|work|bet the|on downside|down|short side? on|of|in|for? => short
play|take|trade|work|bet the|on upside|up|long side? on|of|in|for? => long
on the downside => short
on the upside => long
auf|von der? shortseite|verkaufsseite|short seite? dabei? sein? => short
auf|von der? longseite|kaufseite|long seite? dabei? sein? => long
auf einen|nen|n anstieg|aufschwung|zuwachs von|bei? spekulieren|setzen|wetten|hoffen => long
auf einen|nen|n rueckgang|fall|absturz|abschwung von|bei? spekulieren|setzen|wetten|hoffen => short
auf einen|nen|n? fallenden|sinkenden @ kurs|preis? wetten|setzen|spekulieren|gehen => short @
auf einen|nen|n? steigenden @ kurs|preis? wetten|setzen|spekulieren|gehen => long @
den|die anstieg|aufschwung|rally|bewegung|move nach|oben? mitnehmen|reiten|spielen => long
den|die absturz|abschwung|abverkauf|rutsch mitnehmen|reiten|spielen => short
gegen @ wetten|wette|setzen|setze|spekulieren|spekuliere|gehen|halten => short @
wette|setz|setze|geh|gehe|wetten gegen @ => short @
mit|fuer # gegen @ => short @ mit #
geh|gehe mit # gegen @ => short @ mit #
# gegen @ => short @ mit #
# against it|that => # short on it
# against @ => short @ with #
bet|betting|wager|go|going|be|play against @ => short @
wager|stake|gamble|punt|lay # on that|it|this => put # on it
wager|stake|gamble|punt|lay # => put #
wager|gamble on @ => buy @
will|gonna|going|to|should be? cheaper|lower by? => will fall
will|gonna|going|to|should be? dearer|higher|pricier by? => will rise
beteiligen an @ mit # => kauf @ fuer #
mit # an|bei @ beteiligen|einsteigen|reingehen|mitmachen => kauf @ fuer #
an|bei @ mit # beteiligen|einsteigen|reingehen|mitmachen => kauf @ fuer #
deck|decke mich|uns mit @ ein => kauf @
mit @ eindecken|zudecken => kauf @
deck|decke bei @ # ein? => cover # of @
deck|decke # von|vom|bei? @ ein? => cover # of @
los jetzt|gehts|geht|komm $ => ,
was red|rede|sag|sage|erzaehl|erzaehle|schreib|schreibe ich => nein ,
mach|mache|machen|make it? # draus|daraus|instead => warte , #
mach|mache|machen|make it? # @ draus|daraus|instead => warte , # @
schmeiss|wirf|hau|pack|kick # raus => verkauf #
bau|baue|baun ne|eine|a? position in|im|bei|on @ auf? => kauf @
bau|baue @ position auf => kauf @
build|start|open a|an|me position in|on @ => buy @
ordere|ordern|bestell|bestelle|bestellen|order # of|von? @ => kauf # @
ordere|ordern|bestell|bestelle|bestellen @ fuer|for|mit? # => kauf @ fuer #
# drueber|darueber => # ueber dem kurs
# drunter|darunter => # unter dem kurs
unter|unterm jetzt|hier|aktuell|now|here|current|aktuellem? => unter dem kurs
ueber|ueberm jetzt|hier|aktuell|now|here|current => ueber dem kurs
unterm aktuellen|jetzigen|momentanen kurs|preis|stand => unter dem kurs
ueberm aktuellen|jetzigen|momentanen kurs|preis|stand => ueber dem kurs
spaetestens bei|at # wieder? raus|schluss|weg|out|zu => stop bei #
unten bei # wieder? raus|schluss|weg|zu|dicht|stop|absichern => stop bei #
oben bei # wieder? den|die? raus|schluss|weg|zu|dicht|gewinn|sichern|mitnehmen|verkaufen|absahnen? => ziel bei #
nach unten bei|um|mit? # raus|schluss|weg|luft|raum|absichern|stop => stop bei #
nach oben bei|um|mit? # raus|schluss|weg|luft|raum|sichern|mitnehmen|gewinn|ziel => ziel bei #
bei # den|die? gewinn|gewinne|kasse|kohle|profit machen|sichern|mitnehmen|nehmen => ziel bei #
bei # nehm|nehme|nimm|nehmen|hol|hole ich|wir|i? den|die|meinen|meine|unsern? gewinn|gewinne|profit|kohle mit? => ziel bei #
bei # kasse machen => ziel bei #
mach|mache kasse bei # => ziel bei #
bei # im? minus|verlust|miesen|miese raus|weg|schluss|zu damit? => stop bei #
bei # im? plus|gewinn raus|weg|schluss|zu|auch|ebenfalls damit? => ziel bei #
soll|sollen bei # mit gewinn|plus|profit raus|rausgehen|weg|verkauft werden? => ziel bei #
bei # mit gewinn|plus|profit raus|rausgehen|weg|verkaufen|zumachen|schliessen => ziel bei #
bei # mit verlust|minus raus|rausgehen|weg|verkaufen|zumachen|schliessen => stop bei #
wenn|wenns|falls ich|wir # verlier|verliere|verloren|verlieren|minus|hinten hab|habe|haben|mache|bin|liege? raus|weg|schluss|zu|dicht da|damit? => hoechstens # verlieren
if|when i|we lose|lost|am|im|are|were down? # get|pull|take|cut|out|bail|close|sell|stop me|it|out? out? => lose at most #
riskier|riskiere|riskieren # => risiko #
steig|steige bei @ ein|long|short ein? => @
steig|steige bei @ => kauf @
scalp|scalpe|scalpen @ hoch|rauf|up|nach oben? => long @
scalp|scalpe|scalpen @ runter|down|nach unten? => short @
scalp|scalpe|scalpen @ long|short => @
versuch|versuche|probier|probiere mein|unser glueck mit|bei => kauf
try my luck with|on => buy
eroeffne|eroeffnen|oeffne @ long => long @
eroeffne|eroeffnen|oeffne @ short => short @
bin|waer|waere|ware ich|wir? bei|in @ mit # dabei|drin => kauf @ fuer #
mit # bin|waer|waere ich|wir? bei|in @ dabei|drin => kauf @ fuer #
bei|in @ waer|waere|bin ich|wir? mit # dabei|drin => kauf @ fuer #
ich|i? will|moechte|mag|want nicht mehr|laenger @ long|short sein|gehen? bitte|, stoppen|beenden|raus => schliess @
ausser am|an|bei|beim|vom|in|im @ => ausser @
meine|alle|die? positionen|trades mit verlust|minus => alle verlierer
meine|alle|die? positionen|trades mit gewinn|plus => alle gewinner
ein? ende machen|mach|mache mit|damit|bei? => schliessen
mach|mache ein? ende mit|bei => schliess
bei|von|vom @ die? # einsacken|mitnehmen|einstreichen|abraeumen|abgeben|abstossen => verkauf # von @
handel|geschaeft|deal mit|in|bei|von @ => @ trade
abschliessen|beenden|beende => schliessen
# plus|gewinn bei @ reichen|reicht|genuegen|langen mir|uns => schliess @
, her damit => schliessen
wenn da|der|die|das? @ auf|bei|ueber|unter # is|ist|steht|kommt|geht dann? weg|raus mit der|die|da|dem? # => verkauf #2 von @ bei #1
killen|killt|kill|killn|abschiessen => schliessen
stopp|stop|sl bei|von? @ auf|zu # und|and mach|setz|stell|leg bei @ einen|auch|one? bei|auf|at # => @ stop # und @ stop #
melden|melde|meldet sie|dich|euch sich? => sag bescheid
gib|gebt mir|uns ein|es|das|a|nen? signal|zeichen|laut|alarm|info|hinweis|bescheid|notiz wenn|falls|sobald => sag mir wenn
push|pushe|pushen|pling|pinge|nachricht mich|mir|an? mich? wenn|falls|sobald => sag mir wenn
behalt|behalte|hab @ im auge|blick und sag|melde|meld mir|dich|was|bescheid? bescheid|was? bei|ab # => sag mir wenn @ # erreicht
can|could i|we|you get|have|give|send me? a? buzz|ping|shout|heads up|text|message|nudge|bell|ding|alert up? if|when|once => tell me when
get|have|want|need|like a buzz|ping|shout|heads|text|message|nudge|alert up? if|when|once => tell me when
advise|notify|inform|alert|text|msg|buzz|ping|nudge|poke|holler|shout|yell|bell me|us|at? me? when|if|once|as? soon? as? => tell me when
@ fuer|zu|bei # einsammeln|mitnehmen|abholen|schnappen => kauf @ bei #
fuer|zu|bei # @ einsammeln|abholen|schnappen => kauf @ bei #
, betrag|summe|einsatz|groesse # => fuer #
geben sie bitte? ein? buy|kaufgebot|kauforder|kaufauftrag|gebot => buy
geben|gib sie|mir|mal? bitte? ein? kaufgebot|kauforder|kaufauftrag|gebot|limit fuer|auf|ueber @ zu|bei|von|mit # ab|auf|ein? => buy @ at #
stop|stopp|sl von|vom|bei @ nimm|nimmst|nehm|nimmt|kannst|koennen|kann weg|raus|entfernen => @ kein stop
den|an|der? stop|stopp|sl von|vom|bei|beim @ bitte? weg|raus|entfernen|loeschen|streichen => @ kein stop
den|an|das? ziel|tp|target von|vom|bei|beim @ bitte? weg|raus|entfernen|loeschen|streichen => @ kein ziel
beim|bei|zum|zu @ long|short leg|lege|legst|leg|pack|tu|gib # drauf|dazu|nach|obendrauf|hin => add # to my @
beim|bei|zum|zu @ leg|lege|legst|leg|pack|tu|gib # drauf|dazu|nach|obendrauf|hin => add # to my @
beim|bei|zum @ long|short # dazu|drauf|nach|mehr => add # to my @
dass @ steigt|faellt|hochgeht|runtergeht|sinkt , dreh|drehe|dreht das|den|es|ihn|meinen? bitte? um => flip @
book|bank|harvest the|my|our? winners|winning|greens => close all winning
book|bank|harvest # of? my|the @ => sell # of @
book|bank|harvest @ at # => take profit on @ at #
fade this|the|that? @ rally|pump|pop|spike|bounce|run|move|rip|squeeze|jump => short @
fade this|the|that rally|pump|pop|spike|bounce|run|move in|on|of @ => short @
buy|play|take the @ dip|pullback|breakout|bounce => buy @
bei # wieder? glattstellen|glatt|ausstoppen|abstossen => raus bei #
square|squared me|it|us? up|off|away? on|in|of|out? @ => close @
square|squared me|it|us? up|off|away? on|in|of|out? the|my => close my
keep|keeping it|things tight|simple|small|light|clean => ,
# of one|it $ => #
one of these|my|the|those trades|positions|things => a trade
bail|leave|quit|run if|when it|its|hes goes|is|moves|falls|drops # against|below|under|lower me|entry? => stop at #
cash|cashing in|out at # profit|gain|up|win? => target #
# zu|fuer|at|a je|jeweils|each # => # bei #
zu je # => zu #
stell|stelle mir? nen|einen|ein kauf|kaufauftrag|order fuer|ueber # @ zu|bei|fuer je? # rein|ein? => buy exactly # @ at #
mit # auf der? longseite => long mit #
mit # auf der? shortseite => short mit #
ziel # vom|des|fuers|vom risiko|risikos|stops => ziel #
max|maximum|maximal|maximaler|maximalen|hoechster loss|verlust|drawdown|pain of|von|at|bei? # => lose at most #
forget|vergiss|drop|scrap|skip|ditch|kill|lose|pull|scratch the|my|that|die|den @ order|bid|kauforder|auftrag sitting|sat|thats|waiting|die|there|resting|parked? there|still|out? at|bei|for|um # => cancel my @ order at #
knock the|my|that|this @ order|bid|buy|trade|position|one on the head => cancel my @ order
knock the|my|that|this @ on the head => close @
knock it|that|this on the head => cancel it
the|die one|ones|die sat|sitting|sits|waiting|thats|that|which|is|parked|resting? there|out? at|bei|for|um # => at #
leave|keep|spare|hold @ alone|be|open|on|running? beim|mit|den|vom rest ich|will|moechte|mach|komplett|ganz|bitte? will|ich|moechte? ich? komplett|ganz|alles? raus|zu|weg|schliessen|verkaufen => close everything except @
stornier|storniere|loesch|loesche|streich|streiche|cancel mir|bitte? den|die|das|the kauf|order|buy|kauforder|auftrag|gebot bei|auf|um|zu|von|at # => cancel the order at #
wenn|falls|sobald der|sein|dessen? kurs|preis # hoeher|drueber|darueber|teurer steht|ist|geht|liegt bin|will|geh|gehe ich|wir raus|weg|draussen => stop # ueber dem kurs
wenn|falls|sobald der|sein|dessen? kurs|preis # tiefer|drunter|darunter|niedriger|billiger steht|ist|geht|liegt bin|will|geh|gehe ich|wir raus|weg|draussen => stop # unter dem kurs
# als|as|for|fuer|zum|a? ziel|target|tp|goal => ziel #
# als|as|for|a? stop|stopp|sl|stoploss => stop #
protect|cover|guard|shield my|the|this? @ trade|position|long|short? if|when|in|should case? it|he? drops|falls|slips|loses|dips|goes another|by|down|a|further|more? # more|further|lower|from|down? here|now? => @ stop # under the price
wuerd|wuerde|taet|taete|daad|wuerden ich|wir|i @ nehmen|kaufen|holen => kauf @
fuer # wuerd|wuerde|taet|taete|daad ich|wir|i @ nehmen|kaufen|holen => kauf @ fuer #
trim|cut|reduce|shave|knock|take|sell|slash each|every|all of? my|the|open? longs|long by|down? # => close # of all longs
trim|cut|reduce|shave|knock|take|sell|slash each|every|all of? my|the|open? shorts|short by|down? # => close # of all shorts
trim|cut|reduce|shave|knock|take|sell|slash each|every|all of? my|the|open? trades|trade|positions|position|bets by|down? # => close # of everything
trim|cut|reduce|shave|knock|take|sell|slash # off|of|from each|every|all of? my|the|open? open? trades|trade|positions|position|bets => close # of everything
trim|cut|reduce|shave|knock|take|sell|slash # off|of|from each|every|all of? my|the|open? longs|long => close # of all longs
trim|cut|reduce|shave|knock|take|sell|slash # off|of|from each|every|all of? my|the|open? shorts|short => close # of all shorts
auf|unter keinen|keinem fall|umstaenden mehr als|wie # riskieren|verlieren|minus => risiko #
let|lass @ run|ride|go|climb|laufen|rise|fly up? to|till|until|bis # => @ target at #
pull the plug|ripcord|chute at|around|if it hits? # => stop at #
waer|waere|passt|passte mir|uns ein|der|das|nen? stop|stopp|sl bei|auf # lieber|recht|lieb|gut? => stop bei #
waer|waere|passt|passte mir|uns ein|der|das|nen? ziel|target|tp bei|auf # lieber|recht|lieb|gut? => ziel bei #
load me|up|us up|me? on|with|auf => buy
loading|load|lade|stack|stacke|stacking|scoop|scooping|accumulate|snag|cop up|on? => buy
stack|stacke|stacking|buy some|more|a|few? few? sats|satoshis|satoshi => buy btc
, # of btc => , #
zock|zocke|zocken|zocks # => setz #
zock|zocke|zocken @ => kauf @
@ nach unten , stop|stopp|sl => short @ , stop
@ nach oben , stop|stopp|sl => long @ , stop
tar|tarr|tart get|gets|git => target
all in|into|rein on|in|into|auf|bei @ $ => buy @ with all my free money
geh|gehe|go|going all in|into|rein on|in|into|auf|bei @ $ => buy @ with all my free money
cut|kill|end|stop|take the|my @ loss|losses|bleeding => close @
out|raus aus => raus aus
drop|ditch|dump|lose|cut|kill @ and|& @ both|too|as? well? => close @ and @
drop|ditch|dump @ $ => close @
@ dagegen|hingegen|wiederum|on|meanwhile the? other? hand? => @
stop|stopp|sl und|and|& ziel|target|tp fuer|for|bei|on|von @ ,|: # und|and|,|/|& # => @ stop # ziel #
target|ziel|tp und|and|& stop|stopp|sl fuer|for|bei|on|von @ ,|: # und|and|,|/|& # => @ ziel # stop #
ill|id take|grab|have|nab @ at|for # => buy @ at #
ill|id take|grab|have|nab # of? @ at|for # => buy # @ at #2
catch|snipe|get|grab|nab @ down? at|bei|um|around|near # with|for|mit|fuer # => buy @ at #1 for #2
breakout|breakdown|swing|momentum|scalp|trend|reversal play|trade|setup|idee|idea? ,|: => ,
no stop|sl|stoploss on|for @ anymore|any|now more? => @ no stop
no target|tp|goal on|for @ anymore|any|now more? => @ no target
@ braucht|needs|wants|gets|bekommt|kriegt|soll|should|deserves? have|get|haben? a|an|nen|einen|n|ein? stop|stopp|sl bei|at|of|auf|von? # bekommen|kriegen|haben? => @ stop #
@ braucht|needs|wants|gets|bekommt|kriegt|soll|should|deserves? have|get|haben? a|an|nen|einen|n|ein? target|ziel|tp bei|at|of|auf|von? # bekommen|kriegen|haben? => @ target #
margin|sicherheit|collateral bei|auf|on|for|in|zu @ plus|um|by|mit? # rauf|hoch|mehr|dazu|up|more? => add # margin to @
trade|trading @ => enter @
safety net|catch => stop
sicherheitsnetz|notausgang|auffangnetz => stop
my? protection => stop
# feels|feel|is|was|seems|looks|fuehlt|war|ist|waren sich? far|way|a|bit|viel|etwas|bisschen? too|zu tight|close|wide|far|loose|near|eng|nah|weit|knapp an? => ,
i|we? dont|do|never not? want to? lose|risk|drop more|over than? # of|on that|it|this? => lose at most #
i? wouldnt|would not? mind having|getting|buying? # worth? => buy #
if|when it climbs|rises|goes|gains|jumps|pops up|by? # take|grab|bank|book|pocket the|my|that? money|profit|win|gains|cash|it => target #
if|when its|it is? # down|under|lower|below call|calls it quits|a|day day? => stop at #
if|when its|it is? # down|under|lower|below get|pull|take|sell|close|dump|bail|cut|kick|bin me|it|out|that? out? => stop at #
call it quits|a|off day? at|if|when|by it|its|hits? # => stop at #
call it quits|a day? => stop
on top of the|my|what # ive|i|we have? got|have|own|hold already? => ,
the|that|die|der @ one|ones|thing|trade|long|short? scares|worries|annoys|bores|frightens|terrifies|bothers|nervt|stresst me|mich|us => ,
could|can|would|do i|we make|earn|win|get money|cash|profit|something if|when it|that|he goes|falls|drops|sinks down|lower? => short it
could|can|would|do i|we make|earn|win|get money|cash|profit|something if|when it|that|he goes|rises|climbs up|higher? => long it
i|id? like|want to win|earn|profit|make|gain money|cash? when|if @ goes|falls|drops|sinks down|lower? => short @
i|id? like|want to win|earn|profit|make|gain money|cash? when|if @ goes|rises|climbs up|higher? => long @
if|when|should it goes|go|went wrong|south|bad|sour|badly|pearshaped by|more|over? more? than? # pull|close|sell|cut|bin|dump|kill|get|stop it|me|out? out? => stop at #
cash|cashing it|that|them|this|me in|out $ => close it
happy|good|fine|satisfied|content|done|chuffed|glad|zufrieden|gluecklich with|mit|at|bei # => target #
forget|scrap|ditch|drop|lose|remove the|that|my sell|target|tp|limit|exit at # on|for|of me|my|the? @ => @ no target
im|i am? not|only|just even? joking|kidding|messing|playing => ,
get|bring|take out with|for a win|profit|gain => take profit
# my|in way|favour|favor|direction and? im|i? am? good|happy|out|done|satisfied|sorted? => target #
i|id|ive had|have? meant => i mean
i|id? would rather|prefer not|no have|want|to? a|any stop|sl|protection on|for the|my? @ at|full all|stop? => @ no stop
do? please? remove|delete it|that $ => ,
everything|anything|all|whatever that|thats|which? has|have earned|made|gained|won something|money|anything|profit|a|any profit? => all winning trades
everything|anything|all|whatever that|thats|which? has|have lost|cost something|money|anything|me money? => all losing trades
may|can|should|could|might|must|shall|to now? be sold|closed|liquidated|shut|ended|exited => close
the others|other|rest i|we shall|will|ll|want|would keep|hold|retain|to like? to? keep? => leave the rest open
see|make to|sure it|that? that? => ,
@ trade|position|long|short? is|gets|be ended|closed|sold|shut|exited|stopped if|when|once the|its? price|it|kurs? reaches|hits|touches|gets|falls|drops|goes|is to|at? # => close @ at #
my neighbour|neighbor|friend|brother|son|sister|wife|husband|mate|colleague|nephew|dad|kid|daughter|boss|barber|cousin keeps|keep|always|wont|never|is|has|constantly stops|stop|been|shut? mentioning|recommending|talking|raving|banging|on|going|swears|praising|up about|on|by? about? => ,
i require|need|want # , take|get|pull it|that from|out|of of? the|my? @ => sell # of @
i|id? should|would|be? be? glad|happy|grateful|pleased of|for|with|to have? # => id like #
to be sold|closed again|out? if|when|once they|it|the price? lose|loses|fall|falls|drop|drops by? # or|and gain|gains|rise|rises|climb|climbs by? # => stop # target #
to be sold|closed again|out? if|when|once they|it|the price? gain|gains|rise|rises|climb|climbs by? # or|and lose|loses|fall|falls|drop|drops by? # => target # stop #
to be sold|closed again|out? at # => target #
to be sold|closed again|out? if|when|once they|it|the price? lose|loses|fall|falls|drop|drops|hits|reaches to|by? # => sell if it falls to #
in to => into
if|when|once|and|wenn it|that|the price? gets|goes|rises|falls|drops|hits|moves|climbs|reaches to|up|down? to? # im|i am? wrong|toast|dead => stop at #
if|when|once|and|wenn it|that|the price? gets|goes|rises|falls|drops|hits|moves|climbs|reaches to|up|down? to? # im|i am? out|done|gone|finished => out at #
stop|stoploss|sl loss? should|must|to? be|sit|go|sein at|to|bei|auf? # => stop at #
target|tp should|must|to? be|sit|go|sein at|to|bei|auf? # => target at #
stop|stopp|sl soll|sollte|muss auf|bei # sein|stehen|liegen? => stop bei #
ziel|target|tp soll|sollte|muss auf|bei # sein|stehen|liegen? => ziel bei #
# , ne|na|nee|noe|hm|ah|no , # => # nein #2
bei|at|ab # wieder|again raus|out|weg => raus bei #
not|nicht|no @ ,? i|ich mean|meant|meinte|meine @ => @2
not|nicht|no @ i|ich mean|meant|meinte|meine @ => @2
and|und then|dann|afterwards|danach? # in|into|ins|auf|to|on @ $ => and buy @ for #
if|when|once|sobald|wenn @ does|has|makes|macht a|n|nen|einen? # pop|pump|jump|rise|rally|spike|anstieg|sprung => if @ rises by #
if|when|once|sobald|wenn @ does|has|makes|macht a|n|nen|einen? # drop|dump|fall|dip|slide|crash|absturz|rutsch => if @ falls by #
# is as far|low|high|much as ill|i|id will|would|can? let|allow|tolerate|stomach|take|go|accept|stand it|that? slide|go|fall|drop|run|slip? => stop at #
# is the? most|max|maximum ill|i|id|im will|would|can|willing? let|allow|tolerate|stomach|take|go|accept|stand|to|lose it|lose|risk? => stop at #
flog|shift|hawk => sell
what|whit|was i|ich paid|zahlte|bezahlt|spent|got|gave|gezahlt|bought|eingestiegen for|it|in|hab|habe|bin? it|at? for|at|in? => my entry
if|when|once|wenn @ makes|gets|comes|climbs it? up|back|down? to # it|its|they can|may|has|should|might|could go|leave|be|off|to sold|go? => sell @ at #
# is when it|they can|should|may|has go|to go? => sell at #
and|then? quit|bail|leave|exit|jump|hop|walk|scram|stop|bounce off|out|away|ship? if|when|once it|its|it is|hes slides|drops|falls|goes|over|above|under|below|past|slips|loses|gets|to|dips|dives to|down|over|above|under|below|past|by? # => stop at #
yall|you|we can|could|may|should pull|scrap|kill|cancel|bin|drop|remove|delete it|that => cancel it
that|the|my order|bid|buy|limit at|for # , cancel it => cancel the order at #
i|im|am? willing|ready|prepared|happy|okay|ok|fine|good to|with risk|risking|lose|losing => risk
id|i|would be? be? tickled|happy|delighted|thrilled|glad|pleased|chuffed|over if|to the? we|i|moon? if? we|i? could|can|get? get|have|grab|buy => buy
use|invest|spend|devote|allocate|commit # for|on|in|into|to|towards @ => buy @ for #
remove|take|get my hand|hands from|off => close
cut|limit my|the loss|losses for|on|in @ at # => @ stop #
let|lets|help me|us? collect|bank|pocket|take|book|get|cash my|the|some? profit|profits|win|gains|money at # => target #
move|shift|switch|rotate|push|transfer # from|out|of of? my|the? @ into|to|in|over|onto to? @ => sell # of @ and buy @ for #1
sell|close|dump|cash my|the|all|out my|the? @ but|and|just leave|keep|save|hold|except # for? me|back|there|coins? => reduce @ to #
verkauf|verkaufe|schliess mein|meine|die|den|alle @ aber|und|nur lass|behalt|behalte|lasse|ausser # mir|uebrig|drin|stehen|da|zurueck? => reduce @ to #
i|we? dont|do|no not? want|need the|that|my? order|bid|buy of|on|for|in the|my? @ anymore|any|more|which|that? waits|waiting|more? => cancel my @ order
the|my @ , i|we dont|do not? want|need|like it? anymore|any|no more? => close @ ,
the|my @ i|we dont|do not? want|need|like it? anymore|any|no more? => close @ ,
only? what|whatever|those makes|make|is|are|shows|in|that minus|losing|losses|down|red => all losing trades
only? what|whatever|those makes|make|is|are|shows|in|that plus|winning|profit|gains|up|green => all winning trades
trades|positions of|in|with|going down|falling|short direction|side? => shorts
trades|positions of|in|with|going up|rising|long direction|side? => longs
end|finish|kill|shut|terminate them|those|these all|both => close all
finish|end if|when|at # minus|down|loss|lower => stop at #
finish|end if|when|at # plus|up|profit|gain|higher => target #
a? position|trade|bet for up|rise|higher in|on? => long
a? position|trade|bet for down|fall|lower in|on? => short
@ l # => long @ #
@ s # => short @ #
long|l @ # => long @ #
, cut|cutting|kill|invalid|invalidation|inv # => , stop #
, cover|cov # => , target #
, out # => , out at #
# pt|pts|point|points|bucks|handle|handles stop|sl => stop # away
# on the|my short => # to my short
# @ on|to|onto|zum|auf the|my|den|meinen? short => add exactly # @ to my short
# @ on|to|onto|zum|auf the|my|den|meinen? long => add exactly # @ to my long
rest|remainder at|to|on|auf|bei be|breakeven|entry|einstand => stop to breakeven
@ out|raus|weg , # @ in|rein => close @ and buy @2 for #
# @ in|rein $ => buy @ for #
steht|stehen auf|bei # und soll|muss|kann => ,
to|for begin|start with|off with? $ => ,
arrange|organise|organize|see|sort for|to|out? to? => ,
my|the break|shift|lunch|bus|train|stop|class|lesson|meeting|flight is|s|breaks|starts? is|s? nearly|almost|about over|done|here|up|to|starting|due|leaving start|end|begin|leave|go? => ,
what i|ive|weve have|got|ve? left|free|available|spare|over|remaining => my free money
what i|ive|weve still? have|got still? left|free|available|spare|over|unused => my free money
what is|s|whats still? left|free|available in|on? my? account|wallet? => my free money
whats still? left|free|available => my free money
whatever is|s|i|ive have|got? left|free|available => my free money
the cash|money|funds|balance ive|i|thats have|got|is? free|left|available|over => my free money
my|the available|free|remaining|unused|spare|leftover cash|money|funds|balance|capital|buying power? => my free money
vom|von freien|verfuegbaren|freiem|verfuegbarem|uebrigen|restlichen guthaben|geld|kapital|konto|cash => von freien geld
von dem|meinem freien|verfuegbaren|uebrigen|restlichen guthaben|geld|kapital|konto|cash => von freien geld
von dem|den was ich|noch|mir noch? frei|uebrig|verfuegbar|da habe|hab|ist|bleibt? => von freien geld
was ich|noch|mir noch? frei|uebrig|verfuegbar|da habe|hab|ist|bleibt => freies geld
stop me out|off at|on|by? # => stop at #
get|take|pull|kick|cut|bail|yank me out at|around|near|if? it? hits|reaches|touches|goes to? # => stop at #
cut|kill|dump|drop|close|sell it|that|this if|when it|its|hes is|goes|gets|falls|drops? down|below|under|against me? # => stop at #
cut|kill|dump|drop|close|sell it|that|this if|when it|its goes|falls|drops|loses|is? # down|lower|in the red|against me => stop #
cut my? losses|loss at|by|around|if it hits? # => stop at #
cut the? loss|losses at|by # => stop at #
bail at|if it hits # => stop at #
bail if it|its is|goes|falls|drops|down? to|below|under? # => stop at #
protect|cover|secure|insure it|that|this at|with|by # => stop at #
with protection at # => stop at #
take the|my|a win|profit|profits|gains|gain|winnings|money at|by|when|around|on? # => take profit at #
cash|cashing it? in|out at # => take profit at #
cash in|out the? profit|profits|gains at # => take profit at #
bank the|my|some? profit|profits|gains|win at # => take profit at #
grab|collect|book|realise|realize|secure|lock the|my|in? profit|profits|gains|win in? at # => take profit at #
happy|good|fine|satisfied|content with # profit|gain|up => target #
happy|good|fine|satisfied|content at # => target #
ill|i take|be # for it => take profit at #
im|ill|id be? out at|if|when it? hits|reaches|touches|goes to? # => stop at #
im|ill be? out if it|its drops|falls|goes|is|dips down|under|below|to? # => stop at #
im done at # => stop at #
its over at # => stop at #
no|without|skip|leave|forget the|a|any? take? profit|target|goal|tp needed|necessary? => no target
no|without|skip a|the|any? stop|sl|stoploss|protection needed|necessary|please? => no stop
kein|keinen|ohne|keine stop|stopp|stoploss|absicherung|sl noetig? => kein stop
kein|ohne|keine|keinen festes|bestimmtes? ziel|take profit?|gewinnziel|tp|target noetig? => kein ziel
nach oben kein|keine|offen|ohne festes? ziel|limit|grenze? => kein ziel
nach oben offen|frei => kein ziel
bei # ist|ists|is schluss|ende|feierabend|vorbei => stop bei #
bei # gegen mich ist|raus|weg schluss|raus? => stop bei #
bei # verlust|minus|miese raus|schluss|weg|ende|zumachen|aussteigen|verkaufen|dicht => stop bei #
bei # verlust|minus|miese bin|will ich raus|weg|draussen => stop bei #
bei # gewinn|plus raus|schluss|weg|ende|zumachen|aussteigen|verkaufen|mitnehmen => ziel bei #
bei # gewinn|plus auch|wieder? raus|auch => ziel bei #
bei # gewinn|plus|profit auch|genauso|ebenso|raus => ziel bei #
bei # verlust|minus auch|genauso|ebenso => stop bei #
bei # raus|zumachen|weg wenn|wenns|falls es? schief|schiefgeht|daneben|dumm geht|laeuft? => stop bei #
bei # raus wenns|falls|wenn es? schiefgeht|schieflaeuft|danebengeht => stop bei #
bei # den|die|meinen? gewinn|gewinne|profit|kohle mitnehmen|einsacken|einstreichen|nehmen|holen|sichern|realisieren => ziel bei #
bei # gewinn|gewinne|profit mitnehmen|einsacken|einstreichen|sichern|realisieren => ziel bei #
den|die gewinn|gewinne|profit bei # mitnehmen|einsacken|einstreichen|nehmen|holen|sichern|realisieren => ziel bei #
gewinn|gewinne|profit mitnehmen|einsacken|einstreichen|nehmen|holen|sichern|realisieren bei|ab # => ziel bei #
gewinn|gewinne|profit bei # mitnehmen|einsacken|einstreichen|nehmen|holen|sichern|realisieren => ziel bei #
nimm|nehme|nehm|hol bei # den|die gewinn|gewinne|profit mit => ziel bei #
nimm|nehme|nehm|hol den|die gewinn|gewinne|profit bei # mit => ziel bei #
die|eine? reissleine|notbremse bei # ziehen|zieh|setzen => stop bei #
bei # die reissleine|notbremse ziehen|zieh => stop bei #
zieh|ziehe die reissleine|notbremse bei # => stop bei #
absichern|abgesichert|sicher bei|mit # => stop bei #
bei # absichern|abgesichert|absicherung => stop bei #
nach unten bei # absichern|raus|dicht|schluss => stop bei #
nach oben bei # raus|mitnehmen|verkaufen|schluss => ziel bei #
auf einstand|einstieg|breakeven absichern|sichern|ziehen|setzen|stellen|legen => stop auf einstand
den? rest auf einstand|einstieg|breakeven absichern|sichern|ziehen|setzen|stellen => stop auf einstand
secure|protect|cover the? rest at breakeven|entry|cost => stop to breakeven
auf fallende|sinkende kurse|preise setzen|wetten|spekulieren|gehen => short gehen
auf steigende kurse|preise setzen|wetten|spekulieren|gehen => long gehen
auf fallende|sinkende kurse|preise => short
auf steigende kurse|preise => long
auf fallende|sinkende kurse|preise bei|von|in @ => short @
auf steigende kurse|preise bei|von|in @ => long @
bei @ auf fallende|sinkende kurse|preise => short @
bei @ auf steigende kurse|preise => long @
was|die auf fallende|sinkende kurse|preise setzt|setzen|wettet|wetten => short sind
was|die auf steigende kurse|preise setzt|setzen|wettet|wetten => long sind
alles was short ist|sind => alle shorts
alles was long ist|sind => alle longs
alles dicht was short sind => alle shorts zu
alles dicht was long sind => alle longs zu
whatever|everything|anything|all thats|that|is|s|what|whats|are? is|s|are|sits|sitting? in the? green|profit|plus|black => all winning trades
whatever|everything|anything|all thats|that|is|s|what|whats|are? is|s|are|sits|sitting? in the? red|minus|loss|losses => all losing trades
whatever|everything|anything thats|that|is|s|what|whats? is|s? up|winning|green|profitable|making money => all winning trades
whatever|everything|anything thats|that|is|s|what|whats? is|s? down|losing|red|underwater|bleeding|losing money|negative => all losing trades
alles was im|in minus|rot|verlust|roten|miesen ist|sind|steht|liegt|haengt => alle verlierer
alles was rot|negativ ist|sind|steht => alle verlierer
alles was im|in plus|gruen|gewinn|gruenen ist|sind|steht|liegt => alle gewinner
alles was gruen|positiv ist|sind|steht => alle gewinner
alles weg|raus was im|in minus|verlust|roten ist|steht|liegt => alle verlierer schliessen
alles weg|raus was im|in plus|gewinn|gruenen ist|steht|liegt => alle gewinner schliessen
alles glatt|platt|zu|dicht was im|in minus|verlust|roten ist|steht|liegt => alle verlierer schliessen
alles glatt|platt|zu|dicht was im|in plus|gewinn|gruenen ist|steht|liegt => alle gewinner schliessen
stell|stelle|stellen|mach|mache alles glatt|platt => alles schliessen
flatten everything|all|it all => close everything
flatten my|the|this|that|our => close my
go|get|be|im flat on|in @ => close @
flatten @ => close @
get rid of => close
i want|need|wanna be? out of => close
i|id|ill want|need|like|wanna|have to? get? out of => close
want out of => close
im out of => close
done with => close
i|im am? sick|tired|fed up? of|with @ get rid|close|dump of? it => close @
let|leave the? stop alone|be|as is|where it is|there => -
leave the? stop where it is|sits|stands => -
dont|do not touch|move|change the? stop|target => -
stop|stopp|sl bitte? bleibt|lassen|lass wo|wie|so|da|stehen? er|es|der? ist|steht|sitzt? => -
stop|stopp|sl bei # bitte? bleibt|lassen|lass so|da|stehen? => -
den|der? stop|stopp|sl lass|lassen|bleibt|bleib|laesst so|stehen|da|dort|wie|liegen er|es? ist? => -
lass|lasse den|die stop|stopp|order so|stehen|liegen|drin|da|in ruhe? => -
let|have|leave|keep the|that|my rest|others|remaining|other|remainder|ones|trades|positions #? => leave the rest open
let|have|leave|keep the|that|my other|remaining|rest #? trades|positions|ones|longs|shorts? run|running|ride|open|alone|be|stay|go|as on|is? => leave the rest open
let|have|leave the|that|my rest|others|remaining|other|remainder run|running|ride|open|alone|be|stay|go on? => leave the rest open
die|der|den|das rest|anderen|andere|uebrigen lass|laesst|lasse|lassen|bleibt|bleiben|behalt|behalte ich|du|mir? bitte? laufen|liegen|stehen|offen|drin|so? => rest laufen lassen
make|change|switch|move|bring|put|set|amend|update|edit|bump|raise|lower|push|shift|drop the|that|my|this @ buy|bid|order|limit to|at|up|down|into|from? to|at? # => move my @ order to #
make|change|switch|move|bring|put|set|amend|update|edit|bump|raise|lower|push|shift|drop the|that|my|this buy|bid|order|limit on|for|in|of @ to|at|up|down? to? # => move my @ order to #
pull|yank|scrap|bin|kill|drop|remove|take|get|delete|ditch|nix|cancel the|that|my|this @ buy|bid|order|limit off|out|down|away? => cancel my @ order
pull|yank|scrap|bin|kill|drop|remove|take|get|delete|ditch|nix|cancel the|that|my|this buy|bid|order|limit on|for|in|of @ off|out|down|away? => cancel my @ order
cancel everything|all|whatever thats|that|is|s still? waiting|pending|open|unfilled|not filled|resting => cancel all orders
cancel anything|everything|whatever|all that? ive|i|weve have|got? still? waiting|pending|open|sitting|unfilled|resting there? to? get? fill|filled|be? => cancel all orders
cancel all open|pending|waiting|resting|unfilled|outstanding? orders|bids => cancel all orders
cancel open|pending|waiting|resting|unfilled|outstanding orders => cancel all orders
loesch|loesche|streich|streiche|storniere|stornier|cancel alle|alles was|die offenen|noch|wartenden? noch? offen|wartet|warten|nicht ausgefuehrt ist|sind? => alle orders loeschen
loesch|loesche|streich|streiche|storniere|stornier alle orders|auftraege|order die noch nicht ausgefuehrt|gefuellt|durch sind|wurden => alle orders loeschen
die order|kauforder|auftrag bei|auf|fuer|von @ raus|weg|loeschen|streichen => @ order loeschen
nimm|nehm die order|kauforder|den|auftrag raus|weg => order loeschen
more margin|collateral on|for|behind|to|into => margin to
put|throw|add|stick|chuck|toss|shove # more|extra|another? margin|collateral on|to|behind|in|into|for @ => add # margin to @
put|throw|add|stick|chuck|toss|shove another|an? extra? # of? margin|collateral behind|on|to|into|in|for|under @ => add # margin to @
put|throw|add|stick|chuck|toss|shove another|an? extra? # on|to|into|in|behind the? margin for|of|on @ => add # margin to @
put|throw|add|stick|chuck|toss|shove another|an? extra? # in|into|on|to the|my? @ margin => add # margin to @
add # to|on my|the? @ margin => add # margin to @
# mehr margin|sicherheit bei|fuer|auf|in @ => # margin zu @
bei @ # mehr margin|sicherheit => # margin zu @
# in|auf die margin|sicherheit von|vom|fuer|bei meinem|meiner|dem? @ => # margin zu @
bump|crank|raise|lower|change|set|put|turn|bring|take|drop|get|dial|push the|my leverage|lev on|for|in|of my|the|that? @ to|up|down|back? to? # => set @ leverage to #
bump|crank|raise|lower|change|set|put|turn|bring|take|drop|get|dial|push the|my leverage|lev on|for my|the short to|up|down? to? # => my short trade leverage to #
bump|crank|raise|lower|change|set|put|turn|bring|take|drop|get|dial|push the|my leverage|lev on|for my|the long to|up|down? to? # => my long trade leverage to #
bei @ hebel|leverage runter|rauf|hoch|hoeher|tiefer auf # => @ hebel auf #
hebel|leverage bei|auf|von|fuer|vom @ runter|rauf|hoch|hoeher|tiefer auf # => @ hebel auf #
in profit => winning
instead of short => and not short
trim => reduce
slash => reduce
knock # off|out => sell #
shave # off|from => sell # of
take # off the table on|in|from|with @ => close # of @
ditch|offload|unload|dump|scrap|bin|chuck|axe|nuke|liquidate => close
i want|need|have|wanna|must to? take # out of @ => close # of @
a|one? couple of @ => 2 @
a pair of @ => 2 @
steig|steige bei @ aus => @ schliessen
steig|steige aus @ aus => @ schliessen
raus aus @ => @ schliessen
raus bei @ => @ schliessen
aussteigen bei|aus @ => @ schliessen
trenn|trenne mich|dich von @ => @ schliessen
stoss|stosse @ ab => @ verkaufen
hau @ raus|weg => @ verkaufen
schmeiss @ raus|weg => @ verkaufen
werf|wirf @ raus|weg => @ verkaufen
loswerden => schliessen
glattstellen => schliessen
bei # gegen mich ist|raus|weg schluss|raus|ende? => stop bei #
mehr is|ist|gibts|gibt|geht|hab|habe|kann ich? es? grad|gerade? diesen|diese|dieses|heute? monat|woche|jahr? nicht|net drin|moeglich|da|uebrig|her? => -
thats|that all? i? can? afford|got|spare|have? this? month|week|today? => -
everything|all|whatever|alles was? i|ive|ich have|got|hab|habe? free|frei|available|left|uebrig have|hab|habe|got? => all my free money
von|from|aus|of dem|den|the|my|meinem geld|money|cash|guthaben das|that|thats|was|whats? ich|i? noch|is|still|ist? frei|free|left|uebrig|available habe|hab|have|ist|is? ,? put|buy|kauf|steck|pack|stick|invest # in|into|on|auf|of? @ => buy @ for # of my free money
schrei|bruell|ruf|pieps|piepse|klingel|bimmel|pling|blink|hup|hupe wenn|sobald|falls => tell me when
bei @ # margin|sicherheit|marge|collateral add|dazu|drauf|nachlegen|drauflegen|reinlegen|nachschiessen|hinzufuegen|aufstocken => add # margin to @
bei # will|moechte|wuerd|wuerde|wuerds ich? den|die|meinen|meine? gewinn|gewinne|profit mitnehmen|einsacken|einstreichen|sichern|nehmen => ziel bei #
bei # will|moechte|wuerd|wuerde ich? raus|aussteigen|verkaufen => raus bei #
at # i want|wanna|would|like to? take|bank|book the|my? profit|profits|gains => target #
hedge|hedging me|my|mich? stuff|portfolio|positions|bags|book|everything|rest|it? a? bit|little? ,|with|by? => -
leave|keep|let the|my|all? positions|trades|longs|shorts|bags as|where? they|it? are|is? alone|open|running|run|be|untouched? => leave the rest open
go|get|be|im? flat|flatten across the board|everywhere|completely|totally|now|please|pls => close everything
flat across the board => close everything
lock|bank|cash|book|realise|realize|take in? the|my|all? winners|gewinner => close the winners
sonst|else nix|nichts|nothing => -
nothing|nix|nichts else|sonst|weiteres => -
no regrets|worries|drama|biggie => -
i? had|have fixed|set|put # as my? @ target|goal => my @ target #
i|im|i|am am? wanting to => i want to
einsatz|betrag|summe|volumen|size|positionsgroesse|investment|amount|stake|volume of|von|is|ist? # => fuer #
size|groesse # => fuer #
mit|with ganz|sehr|very|a? kleinem|kleinen|small|little|tiny einsatz|stake|size|bet => -
aber|und|but|and nicht|net|ned|not mehr|more => -
mehr nicht|net|ned => -
aber? nicht|net mehr => -
bei @ bin|lieg|liege|steh|stehe ich zwar|ja|schon? # im|in|hinten the? minus|plus|gewinn|verlust|roten|gruenen? => @
im|i am? # down|up|behind|ahead on|with @ => @ ,
steht|ist|liegt|is im|in the? minus|plus|gewinn|verlust|roten|gruenen|red|green|profit => ,
dann|then wird|gets der|the|my schnitt|durchschnitt|einstieg|average|entry besser|guenstiger|better|lower => -
@ dumpt|pumpt|crasht|laeuft|rennt|performt|dumping|pumping hart|krass|brutal|gut|schlecht|uebel|wild|hard|like|crazy? => @ ,
secure|lock|sicher|sichere|sichern|protect|bank in? die|the|my|meine|den? gains|gewinne|profits|gewinn|profit|win on|bei|beim|from|of|vom => my
lock in my? @ => my @
for|fuer # @ mitnehmen|dazunehmen|einpacken|mitgeben => kauf @ fuer #
# @ mitnehmen|dazunehmen|einpacken => kauf # @
fade|fading the|this|that pop|pump|rally|move|rip|spike|bounce in|on|of? @ => short @
kleiner|kleines|small|quick|little|als|as|a|ein|kurzer a? hedge => -
pair trade => -
risk management first|zuerst? => -
bump|crank|take|put|get|bring|move|dial|turn my|the? @ up|down|back? to|auf # => set @ leverage to #
i want|need|like|fancy a? piece|slice|bit|share of that|it|this|the action => buy it
nothing too? crazy|fancy|big|wild|major|special|serious|much => -
nichts zu? wildes|grosses|verruecktes|besonderes|krasses => -
margin|sicherheit|marge|collateral bei|fuer|auf|von|on|for @ aufstocken|erhoehen|nachlegen|nachschiessen|erhoehen|up|increase ,? um|by? # => # margin zu @
flat|flatten @ => close @
# flat|even|dead|sharp|glatt|exakt|exactly|on|the|nose dot|nose? => #
on|for the|my? runner|runners => -
had enough|genug of|von|davon that|it|this|the|dem one|thing|ding|trade? => -
the|der|die|das one that|which|der|die|das hasnt|havent|didnt|noch|nicht gone|filled|fill|gefuellt|durch through|yet|ist? => -
mach|mache|machen alles|all|everything dicht|platt|glatt|zu => alles schliessen
alles dicht|platt|glatt machen? => alles schliessen
# left|leftover|remaining|uebrig in|from|of|von my|meinem monthly|weekly? allowance|budget|salary|paycheck|savings|pocket|taschengeld|gehalt money? => #
irrespective|regardless of the? size|amount of the? gain|profit|loss|gains => -
for the? next => new
credit an? additional|extra? # of|in? margin|collateral => add # margin
ich|i pass|passe|schau|schaue|kuemmer|kuemmere mich? selber|selbst auf|drauf|drum|darum => -
sofern|wenn|falls|if sich das|es|that einrichten|machen|arrangieren laesst => -
bid|gebot|order fuer|for|on|auf # => kauf #
per limit => limit
derisken|derisk|derisking => -
de risken|risk|risking => -
ampel|traffic light|lights? wird|ist|is|turning|goes gleich|now? gruen|green => -
den|the betrag|amount|summe gebe|sage|nenne|give|tell ich|i|you|dir nachher|spaeter|gleich|noch|later|after an|durch? => -
mit|with|from|vom|von|aus dem|den|the erloes|gewinn|geld|proceeds|money|cash davon|from|of that|it|this? ,? also|so|das|sind|thats|or|roughly? # => fuer #
mit|with|from dem|den|the erloes|geld|proceeds|money|cash davon|from|of that|it|this? => -
muss|must|needs|has ja|to? nicht|not alles|ganz|immer|everything|all drin|offen|drinnen|in|open bleiben|sein|stay => -
dont|not|nicht worry about|um it|that|den|das => -
stell|stelle mir|mal|bitte alles glatt|platt , was => close alles was
auch wenn|wenns es? nur|just ein? paar dollar|euro|cent|mark|kroeten sind|ist => -
even if|though its|it|theyre is? only|just a? few|couple|bit dollars|bucks|cents|loss|small => -
flag it|that|this|them for|up me|to? => tell me
will|moechte|muss|wills|mechte ich das|es? sofort|gleich|direkt? wissen|erfahren|hoeren => sag mir bescheid
gib|gebt mir? laut|signal|alarm|nachricht|zeichen|info => sag mir bescheid
klingel|klingle|bimmel|piep|pieps|rappel|meld|melde mal|mir|bei|dich? => sag mir bescheid
i want my phone|mobile|watch to? go|ring|buzz|beep|ping|vibrate off? the? minute|second|moment|when|if|once => tell me when
make my phone|mobile|watch go|ring|buzz|beep|ping|vibrate off? the? minute|second|moment|when|if|once => tell me when
sound the|an? alarm|horn the? minute|second|moment|when|if|once => tell me when
the|die one|ones i care|look|watch about|at|for? => -
id|would|i|wuerd|wuerde|wuerd pay|zahlen|zahle|zahl i|ich? # for|fuer @ => buy @ at #
stick|put|set|place|leave a|an? limit|order|bid in? there? for # => fuer #
auf|in die falsche|andere|verkehrte richtung|seite|pferd|falsche gesetzt|gewettet|getippt => -
on|bet|backed the? wrong side|horse|way => -
while|solange|as|because theyre|its|they|it|sie|es are|is? still|noch? green|gruen|up|in|im the? profit|plus|gruen|money? sind|ist? => -
wuerd|wuerde ich # @ nehmen|kaufen|holen|wollen , stell|leg|mach|trag|richt|setz mir|das|es das|mir|mal? schon|mal? rein|ein|hin|so => kauf # @
wuerd|wuerde ich # @ nehmen|kaufen|holen => kauf # @
wuerd|wuerde ich die|the? # of|von|vom my|meinem|the|dem? @ long|short|trade|position? abgeben|verkaufen|schliessen|loswerden , stell|leg|mach|trag|richt|setz mir|das|es|bitte das|mir|mal? schon|mal? rein|ein|hin|so => verkauf # von @
that|the|my|this|die|den @ order|buy|bid i|ich put|placed|set|left|entered|made in|there? earlier|before|yesterday|this|last morning|night? can|could|please? you? kill|cancel|pull|bin|remove|scrap it|that => cancel my @ order
order|bid|auftrag|kauforder von|from vorhin|eben|earlier|before|gestern|yesterday|heute|this morgen|frueh|morning? => order
mit|with allen|all|alle # => ganz
mit|with dem kauf|order aber|bitte? bis|auf # warten => bei #
den|die|das|der|the|my mit|bei|in|auf|on|in @ aber|but? nicht|not => ausser @
but|aber not|nicht the|den|die|das|my|mein? @ one|trade|position|long|short => ausser @
get|take|drop|remove|cancel|kill|delete|pull|nimm|loesch|loesche|weg rid|mit? of|off? that|the|my|den|das|die|dem takeprofit|target|tp|ziel|kursziel|goal at|bei # raus|off|weg|away? => no target
get|take|drop|remove|cancel|kill|delete|pull|nimm|loesch|loesche rid? of|off? that|the|my|den|das|die takeprofit|target|tp|ziel|kursziel take|profit? at|bei # raus|off|weg|away? => no target
take|get|drop|remove|cancel|kill rid? of|off? that|the|my take profit at # => no target
hebel|leverage|lev bei|auf|von|fuer|on|for|of meinem|my|the|dem|dem? @ long|short|trade|position? runterdrehen|runter|hoch|rauf|hochdrehen|reduzieren|erhoehen|down|up|senken ,? auf|to|just|nur? # => set @ leverage to #
the|den|die|das|dem actual|real|echten|echte|physical @ => the coin itself @
nicht|not @ ,|sondern @ wollte|wollt|meinte|wanted|meant ich|i => @2 will ich
i dont|do not? want|need|like a|the|any? stop|sl|stoploss on|for|at my|the? @ any|anymore more|longer? => remove the stop on @
i dont|do not? want|need|like a|the|any? target|tp|takeprofit on|for|at my|the? @ any|anymore more|longer? => remove the target on @
i still|also? dont|havent|have have|got|no a|any|no? stop|sl|stoploss on|for that|the|my @ long|short|trade|position|thing? ,|so put|set|make|place|stick|add one|it at|to # => put a stop on @ at #
i still|also? dont|havent|have have|got|no a|any|no? target|tp|takeprofit on|for that|the|my @ long|short|trade|position|thing? ,|so put|set|make|place|stick|add one|it at|to # => put a target on @ at #
und|and dafuer|instead|stattdessen # in|into|auf|on|von @ => und kauf # @
dafuer|instead|stattdessen kauf|kaufe|buy|nimm|hol => kauf
setz|setze|set|put|move|bring|stell|stelle|zieh|ziehe @ auf|to|at breakeven => stop of @ to breakeven
@ auf|to breakeven setzen|ziehen|stellen|absichern|sichern|please|pls => stop of @ to breakeven
sichere|sicher|absichern|protect|secure @ auf|to|at breakeven|ab? => stop of @ to breakeven
make|do it so i? get|take out|me? of|out @ at # if|when it goes|gets|is up|higher|rises or|and|, # if|when it goes|gets|is down|lower|falls => @ target # , stop #
make|do it so i? get|take out|me? of|out @ at # if|when it goes|gets|is down|lower|falls or|and|, # if|when it goes|gets|is up|higher|rises => @ stop # , target #
i dont want|need that|the|my @ buy|order|bid sitting|waiting|in|open there|around? anymore|any more? ,|so pull|cancel|kill|bin|remove|scrap it|that => cancel my @ order
i dont want|need that|the|my @ buy|order|bid anymore|any more? => cancel my @ order
nimm|take|use # von|from|of meinem|my|the freien|free|available guthaben|geld|cash|money|balance|funds und|and,? kauf|kaufe|buy|get|put davon|with|it? @ => kauf @ fuer # von meinem freien geld
vom|von freien guthaben|geld|cash bitte? # nehmen|nimm und|and,? davon|damit|dafuer? @ kaufen|holen => kauf @ fuer # von meinem freien geld
take|use # from|of my free|available|spare money|cash|balance|funds and buy|get|grab @ with|for|using it|that? => buy @ for # of my free money
stop|stopp gern|gerne? auf|bei null ,? also|dh|quasi? da|dort? wo? breakeven => stop auf breakeven
stop|stopp gern|gerne? auf|bei null ,? also|dh|quasi? da|dort? wo ich eingestiegen|rein|gekauft|reingegangen bin|habe|hab? => stop auf breakeven
stop|stopp gern|gerne? auf|bei|at null|zero => stop auf breakeven
, also|dh|quasi|meaning|ie da|wo wo? breakeven => -
ich|i muss|must|gotta|have to? weg|los|fort|off|go|run|leave|dash|sleep|gehen|schlafen|arbeiten|pennen => -
got|gotta|need|have to go|run|leave|dash|sleep|bounce|head => -
das|the mit|with|bei @ bei|at # kannst du|you vergessen|streichen|forget|knicken => cancel my @ order ,
kannst|can du|you vergessen|streichen|knicken|forget|scrap => cancel
ich? brauch|brauche|need|will die|den|das|meine|meinen|the|my @ nicht|not mehr|nimmer|anymore|any more? ,? verkauf|verkaufe|sell|schliess|close alle|sie|alles|die|ihn|them|it|all => verkauf alle @
lass|lasst uns|mich bei|in|on @ mit|fuer # rein|einsteigen|reingehen => kauf @ fuer #
ich|i geh|gehe|go doch|lieber|dann|just? market|direkt|sofort|straight rein|in => ich kauf
zu|for|fuer market|marktpreis rein|in => kauf
exact|exactly|genau same|gleiche|gleich size|groesse => -
let|lets|lass me|us|mich know|wissen|sehen if|when|once|wenn|sobald => tell me when
shout|holler|yell|scream|poke if|when|once|wenn|sobald => tell me when
do|make the opposite|reverse on|with|for|in|of @ => flip @
no rush|hurry|stress|pressure => -
kein|keine stress|eile|hektik|hast => -
wie|as|like besprochen|gesagt|discussed|mentioned|said => -
if|when|once you|u can|could|get|have a? chance|moment|sec|minute|second? => -
i|ill|id? could|can|may|just? lose it|this|that|them => close it
lose it|this|that|them => close it
lose my|the|that|this @ => close @
wash my hands of|off @|it|this|that? => close
call it quits|a day on|for|with @ => close @
call it quits|a day => close it
im|i|am? finished|through|over|done|out with? @|it|this|that mate|now|for good? => close @
thats me|im|i|am? finished|done|out|gone with? it|that|this? => im out
get|got shot of => close
see the back of => close
say goodbye|bye|farewell to|zu|von @ => close @
part ways? with|from => close
be? content|happy|willing|prepared|ready to part with => close
dispose|disposing of => close
let go of => close
letting go of => close
let|lass|lasse my|the|that|den|die|das|meine|meinen|mein? @ go|gehen|los|sausen at|for|bei|fuer? => close @ at
let|lass|lasse my|the|that|den|die|das|meine|meinen|mein? @ go|gehen|los|sausen => close @
flog|ditch|hock|shift|offload|unload|jettison|chop|scrap|nix|bin|axe|dump|dispose|abandon|surrender|liquidise|liquidize|unwind the|my|that|this? => close my
turn|convert|change|switch|verwandle|verwandel all? my|the|meine|meinen|die|den @ back? into|to|in|zu cash|dollars|money|geld|dollar|bargeld|usd => close all my @
make dollars|money|cash from|of|out of? it|my|the => close
mach|mache|machen meine|meinen|mein|die|den|das? @ zu geld|kohle|bargeld|cash|dollar => verkauf alle @
mach|mache|machen meine|meinen|mein|die|den|das? # @ zu geld|kohle|bargeld|cash|dollar => verkauf # von meine @
geld|kohle aus @ machen => verkauf alle @
trenn|trenne|trennen dich|mich|uns? von => schliesse
mich|dich|uns von der|die|dem|den? # of|von|vom? meiner|meinem|meinen|der|dem? @ trennen => verkauf # von @
mich|dich|uns von meiner|meinem|meinen|der|dem|allen|allem? @ trennen => verkauf @
abstossen|loswerden|verscherbeln|verhoekern|veraeussern|liquidieren|abschliessen|beenden|aufloesen|wegwerfen|ausbuchen|killen|canceln => schliessen
stoss|stosse die|den|das|meine? # @ ab => verkauf # @
verscherbel|verscherbele|verhoeker|verklopp|verticker|verticke|verramsch|liquidiere => verkaufe
stopp|stoppen|stoppe|beenden den|die|das|meinen? @ long|short|trade|position => close @
cash|cashe|casht mal? @ aus|out => close @
dreh|drehe den|die|das|meinen|meine? @ ab => close @
drah|dreh|drehe den|die|das|meinen|meine? @ long|short|trade ab => close @
streich|streiche|nimm|heimse|sacke|sack die|den? gewinne|gewinn|profits|profit ein|mit bei|von|on => close
reel|pull|pack|wrap|wind|shut|roll it|them|everything|this all|everything? in|up|down => close everything
pack|wrap|reel|pull it|them|everything all? in|up => close everything
every last one|bit|thing|penny => all of it
in its|their|ihrer|seiner entirety|gaenze => all of it
clear|clean|sweep out|up? the? rest|others|remainder|lot => close the rest
get|got|have it|them|that|this gone => close it
take my? hand|hands|remove off|from|away? => close
comot|commot me? from? => close
cash it|that|them|this in|out => close it
done|did me a|my favour|favor|job|bit => ,
has|hat its|seinen dienst|job|part done|getan|erfuellt => ,
served its purpose|time => ,
had|has its day => ,
paper|panic handing|handed|selling|hands => close
im|i|am? paper|panic handing|selling => close
secure|grab|lock the|my? bag|bags on|in|from|bei|of @ => close @
take|nimm|nehm half|# off|from|of|bei|vom|von? @ => close # of @
book|bank|ring half|# of|from|on? my|the? @ long|short|trade|position? => close # of @
scale|scal|ease|peel|carve|shave|skim|siphon|whittle|knock|chop a|an? # out|off|from|of? of? my|the? @ => close # of @
scratch|kill|nuke|bin|axe my|the|that|this @ long|short|trade|position => close @
square me? up|off? on? my|the? => close
flat|flatten|square my|the|this? @ => close @
@ flat|glatt|platt|dicht machen|stellen|bitte|please|now? => close @
flat everything|all => close everything
everything|all|alles flat => close everything
cxl|cncl|canc|storno|annulliere|annullier|widerruf|widerrufe|void|rescind|revoke => cancel
withdraw it|that|this|the|my order|bid|buy? => cancel my order
storno|storniere|stornier|loesch|loesche|cancel fuer? alles|everything|all what|was|that|which? noch|still|is? wartet|waits|waiting|offen|open|pending? => cancel all orders
abbrechen => stornieren
@ bid|gebot|order|buy cxl|cancel|storno|weg|raus|off => cancel @ order
cancel @ bid|gebot|order|buy => cancel my @ order
withdraw|pull|cancel|kill|scrap|bin it|that|this , please => cancel it
knock|hit that|the|my @ order|bid|buy on the head => cancel my @ order
ive|i|have|hab|habe? changed my mind about the|that|my? @ order|bid|buy that|which? is|was? waiting|pending|open? => cancel my @ order
i|ich dont|do not|nicht|no want|need|will|brauche|brauch anymore|more|mehr the|my|that|die|den order|bid|buy of|on|for|von|bei @ which|that|die|what? waits|waiting|wartet|is|pending|open? => cancel my @ order
forget|vergiss|never mind|nevermind|scratch|drop|skip the|that|my|den|die|das @ order|bid|buy|limit|kauf|kauforder|auftrag sitting|sat|waiting|down|over|bei|at? at|bei|there? #? => cancel my @ order
forget|vergiss|never mind|nevermind|scratch|drop|skip about? the|that|my|den|die|das @ target|tp|takeprofit|ziel => no target on @
forget|vergiss|never mind|nevermind|scratch|drop|skip about? the|that|my|den|die|das @ stop|sl|stoploss => no stop on @
forget|vergiss|never mind|nevermind|scratch|drop|skip about? the|that|my|den|die|das stop|sl|stoploss on|for|bei|vom|auf my|the? @ => no stop on @
forget|vergiss|never mind|nevermind|scratch|drop|skip about? the|that|my|den|die|das target|tp|takeprofit|ziel on|for|bei|vom|auf my|the? @ => no target on @
no|without|kein|keine|keinen target|tp|goal|ziel on|for|bei|auf my|the? @ anymore|any more|mehr|longer => no target on @
no|without|kein|keine|keinen stop|sl|stoploss on|for|bei|auf my|the? @ anymore|any more|mehr|longer => no stop on @
get|take|pull|remove|nimm that|the|den|das? # stop|sl|stoploss off|away|from|out|weg|vom of|from? my|the? @ => no stop on @
get|take|pull|remove|nimm that|the|den|das? # target|tp|ziel off|away|from|out|weg|vom of|from? my|the? @ => no target on @
den|das|the take profit|takeprofit|target|ziel|tp bei|on|at|vom|fuer @ brauch|brauche|need|will ich|i nicht|not mehr|anymore|any more? => no target on @
den|das|the stop|stopp|sl|stoploss bei|on|at|vom|fuer @ brauch|brauche|need|will ich|i nicht|not mehr|anymore|any more? => no stop on @
i|ich would|do|will|wuerde? rather? not|dont|nicht have|want|keep a|the|any stop|sl on|for|bei the|my? @ at all? => no stop on @
loesch|loesche|entfern|entferne|kill|nimm bei|beim|von|vom|on @ den|das|the? stop|stopp|sl|stoploss weg|raus|los? => no stop on @
loesch|loesche|entfern|entferne|kill|nimm bei|beim|von|vom|on @ den|das|the? target|tp|ziel|takeprofit weg|raus? => no target on @
safety net|cushion|protection|guard|parachute|seatbelt|backstop|security => stop
insurance => stop
sicherung|absicherung|fallschirm|netz|sicherheitsnetz => stop
make sure i? cant|dont|never|not lose anything|money|nothing on|with? it|this|that? now|anymore? => stop at breakeven
i dont|cant|wont lose anything|money on|with? it|this|that? anymore|now => stop at breakeven
to|at|auf|up to? what|whit|was i|ah|ich paid|bezahlt|payed|gezahlt for|dafuer? it|this|hab|habe? => to breakeven
nicht|not? ins|in das|the? minus|red rutschen|laufen|go => stop auf breakeven
# is|ist as? far|das|the as|maximum|max ill|i|ich will? let|allow|go|willing? it? slide|drop|fall|to? => stop #
let|lass it? run|go|slide past|over|above|beyond|under|below # on me? => -
dont|never|nicht let|lass that|the|my|den|die|das? @ long|short|trade|deal|position|thing? run|go|slide|get|drop|fall|laufen|fallen|rutschen past|over|above|beyond|under|below|unter|ueber # on me? => stop on @ at #
dont|never|nicht let|lass it|that|this|es? run|go|slide|get|drop|fall|dip|laufen|fallen|rutschen past|over|above|beyond|under|below|unter|ueber # => stop at #
cap|limit my? loss|losses|risk|downside at|to|by|bei? # => max loss #
keep my? loss|losses|risk under|below|to|at # => max loss #
im|ill|id|i|ich|am|bin|be? wrong|falsch|toast|cooked|dead|gone|finished at|bei|above|below|over|under|if? it? hits? # => stop at #
i|ill|shall|will|id? concede|quit|surrender|fold|bail|tap out|give up|give in at|bei|if it hits|around # => stop at #
invalid|inval|invalidation|invalidated at|above|below|under|over|bei? # => stop at #
cut|cutting at|bei|above|below|over|under? # => stop at #
cover|covering|tp|cash|bank at|bei|around|near # => target at #
get rid|out at|bei|around # => stop at #
ill|i|will|shall|id? take|grab|bank|collect my|the? money|profit|winnings|cash|gains at|bei|around # => target at #
let me|us collect|take|bank my|the? profit|money|winnings at|bei # => target at #
take|move|put|set my? winnings|profits|profit|gains on|from the|my? @ at|to|from # instead of|statt # => target on @ at #
to be? sold again? at|bei|for # => target at #
sold|flogged|sell it|them? again? at|for # => target at #
# ist|is? schluss|ende|feierabend|kasse|fertig sein|machen? => # raus
oben|top bei|at # => ziel bei #
unten|bottom bei|at # => stop bei #
nach unten|down|downside #|maximal luft|spielraum|room|platz => stop #
nach unten # luft|spielraum|platz => stop #
nach oben bei|ab # schluss|ende|fertig|raus => ziel #
nach oben|upside at? # => ziel #
on the upside|upwards at? # => target #
on the downside|downwards at? # => stop #
unterm|unter dem|below|under aktuellen|jetzigen|current|the|here|jetzt|now kurs|preis|price? => below the price
drunter|darunter|below|under schluss|raus|ende => stop
gains|gain|gewinn|gewinne at|bei|of|von? # => target #
loss|losses|verlust maximum|max|maximal|limit? at|bei|of|von? # => stop #
security|sicherheit|protection # below|under|drunter => stop #
with|mit # security|protection|absicherung|schutz below|under|drunter? => stop #
rest at|to|on|auf|bei be|breakeven|entry => stop to breakeven
bring|get|move|shift|pull|tighten|ranholen|nachziehen the|my|den? stop|stopp closer|enger|ran|nach|tighter ,? to|auf|at # => move stop to #
stop|stopp vom|von|on|bei? @ ranholen|nachziehen|enger|hochziehen ,? auf|to|bei # => move @ stop to #
sichere|sicher|sichern|secure|protect|absichern sie|mir? @ enger|better|tighter|besser? ab? ,? bei|at|auf # => @ stop at #
ich|i nicht|not brauche|need|want => ,
gib|give dem|der|the|my @ a|n|ein? bisschen|bissl|bit|little? mehr|more luft|room|space|spielraum ,? stop|stopp auf|to|at # => move @ stop to #
bei @ soll|should bei|at # automatisch|automatically? schluss|ende|raus|dicht|zu|over|out sein|be|gehen? => @ stop at #
ziel vom|von|on|for|beim|bei @ kann|can|soll weg|go|off|raus => no target on @
stop vom|von|on|for|beim|bei @ kann|can|soll weg|go|off|raus => no stop on @
, den|die|das|it|ihn lass|lasse ich|i laufen|run => ,
, im|ich|i lasse|lass|letting ihn|it|sie|es run|laufen => ,
wag|wage|riskier|riskiere|versuch|probier|probieren|wager|gamble|punt|zock|zocken|zocke|wette|bet|wetten|spekulier|spekuliere ich|wir|mein|my? glueck|luck mit|with|bei|on? => put
glueck mit|with|bei # => put #
lets|ich|ill|i|wir? wager|gamble|punt|bet|zock|zocken|wette|wetten wir|mal|please|bitte? # on|auf|in @ => put # on @
bet|wager|wette|punt|gamble # that|dass|drauf|darauf ,? dass|that? @ goes|geht|is|going|will|wird|soll|gonna? go|be|gehen? up|higher|steigt|hoch|rises|climbs|rauf|rise|climb|steigen => long @ for #
bet|wager|wette|punt|gamble # that|dass|drauf|darauf ,? dass|that? @ goes|geht|is|going|will|wird|soll|gonna? go|be|gehen? down|lower|faellt|runter|falls|drops|fall|drop|fallen|cheaper => short @ for #
bet|wager|gamble|setz|setze # on|auf a|an|einen|nen|the? drop|fall|dip|decline|slide|crash|rueckgang|absturz in|of|bei|von|on @ => short @ for #
bet|wager|gamble|setz|setze # on|auf a|an|einen|nen|the? rise|rally|climb|pump|jump|anstieg|aufschwung in|of|bei|von|on @ => long @ for #
auf|on|to a|an|einen|nen|the? rueckgang|absturz|drop|fall|decline|einbruch|minus|crash bei|von|in|of|on|vom|beim @ => short @
auf|on|to a|an|einen|nen|the? anstieg|aufschwung|rise|rally|climb|kursanstieg bei|von|in|of|on|vom|beim @ => long @
auf|on|to a|an|einen|nen|the? rueckgang|absturz|drop|fall|decline|einbruch|crash => short
auf|on|to a|an|einen|nen|the? anstieg|aufschwung|rise|rally|climb|kursanstieg => long
den|the anstieg|rally|pump|move mitnehmen|reiten|ride|catch => long
rechne|rechnen|expect|erwarte|erwarten ich|i? mit|with? nem|einem|a|an|einen|nen? anstieg|rise|rally|jump => long
rechne|rechnen|expect|erwarte|erwarten ich|i? mit|with? nem|einem|a|an|einen|nen? rueckgang|drop|fall|absturz|crash => short
play|ride|trade|take|catch|want|spiel|spiele the? downside|drop|fall|way down on|of|in|bei? @ => short @
play|ride|trade|take|catch|want|spiel|spiele the? upside|rise|climb|way up on|of|in|bei? @ => long @
play|ride|take @ to? the? downside|down|lower|runter => short @
play|ride|take @ to? the? upside|up|higher|hoch|rauf => long @
on|to the? downside => short
on|to the? upside => long
want|take|play the|some? upside|up move => long it
want|take|play the|some? downside|down move => short it
auf der|on the? longseite|long seite|side => long
auf der|on the? shortseite|short seite|side => short
@ nach|to unten|down|suedwaerts => short @
@ nach|to oben|up|nordwaerts => long @
nach unten|sueden $ => short
nach oben|norden $ => long
go|get|be|geh|gehe|bin|turn|turning|werd|werde|im|i am|feeling ich|i? bearish|baerisch|negative on|auf|fuer|bei|about @ => short @
go|get|be|geh|gehe|bin|turn|turning|werd|werde|im|i am|feeling ich|i? bullish|positive on|auf|fuer|bei|about @ => long @
go|get|be|geh|gehe|bin|turn|werd|werde ich|i? bearish|baerisch => short
go|get|be|geh|gehe|bin|turn|werd|werde ich|i? bullish => long
@ bearish|baerisch => short @
@ bullish|bulli => long @
bearish|baerisch as|af|? hell|fuck|? on|auf|bei|about? => short
bullish as|af|? hell|fuck|? on|auf|bei|about? => long
gegen|against @ => short @
go|geh|gehe|trade|bet|wette|setz|setze against|gegen => short
short|sell @ short => short @
@ leer verkaufen|verkauf => short @
verkauf|verkaufe @ leer => short @
leer|leerverkaufen|leerverkauf => short
@ gonna|going to|will|is|about to|wird? gonna|going|to? tank|dump|crash|bleed|sink|drop|plummet|nosedive|implode|abschmieren|abstuerzen|absacken|fallen => @ goes down
@ gonna|going to|will|is|about to|wird? gonna|going|to? moon|pump|rip|fly|soar|rally|rocket|skyrocket|explode|run|steigen|abheben|durchstarten => @ goes up
@ looks|looking|sieht|seems|feels|is|ist heavy|weak|toppy|schwach|muede|overbought|overextended|expensive|shaky|cheap|strong|good|great aus? => @ ,
says|sagt @ goes|geht up|hoch|rauf => long @
says|sagt @ goes|geht down|runter => short @
overpriced|ueberteuert|ueberbewertet|overvalued => ,
to fall|drop|sink|tank|crash $ => short
to go down|lower $ => short
dass|that die|der|das|es|it faellt|falls|sinkt|drops|runtergeht $ => short
dass|that die|der|das|es|it steigt|rises|climbs|hochgeht $ => long
to rise|climb|moon|pump $ => long
to go up|higher $ => long
soll|wird|will steigen|rise|hochgehen|climb $ => long
soll|wird|will fallen|fall|runtergehen|drop $ => short
exposure to|on|in => buy
a|some? exposure => a long
a? position for up|upwards|higher in|on => a long on
a? position for down|downwards|lower in|on => a short on
put|stick|get me|mich? down for # on @ => put # on @
load|fill|tank|stock|hook|sort me|us up|out? on|with @ => buy @
load|loading|fill|filling|stock|stocking|stack|stacking up on => buy
* # away|down|straight? in|into|ins|onto|at|auf|on @ rein|ein|hinein|nei? => put # in @
* # out|raus? of|from|aus|von|vom @ => close # of @
* out|rid|shot of @ => close @
* my|den|die|das|meinen|meine @ off|out|away|weg|raus => close @
# in|into|ins|auf @ * $ => put # in @
# @ * $ => put # in @
fuer|mit # @ * $ => kauf @ fuer #
mir|mich # @ * $ => kauf # @
stack|stacking|grab|get|bag some|a few? sats|sat|satoshis => buy btc
bestell|bestelle|bestellen|ordere|ordern|orderst|beschaff|beschaffe|beschaffen|besorg|besorge|besorgen|erwerb|erwerbe|erwerben|akquirier|purchase|acquire|procure|obtain|secure|snag|bag|cop|scoop|nab|snatch|pocket|einsammeln|sammel|sammle|sammeln|einkaufen|zulegen|zugreifen|eindecken|mitnehmen|dazunehmen => kaufen
einsammeln|zugreifen|zuschlagen|dazunehmen|dazukaufen|mitnehmen|abstauben|abgreifen => kaufen
bestell|bestelle|ordere|beschaff|besorg|erwerb => buy
eroeffne|eroeffnen => open
deck|decke|eindecken mich mal? mit|with|ein? => kauf
beteiligen|beteilige => investieren
mich|uns mit|with # an|bei|in|on @ beteiligen|einkaufen|einsteigen => kauf @ fuer #
mit|with # an|bei|in|on @ beteiligen|einkaufen|einsteigen|dabei|rein|teilnehmen|mitmachen => kauf @ fuer #
steig|steige mit|with # bei|in|an @ ein => kauf @ fuer #
bei|in|an @ steig|steige ich? ein ,? mit|with? # => kauf @ fuer #
steig|steige bei|in|an @ mit|with # ein? => kauf @ fuer #
mit|with # bin|waer|waere|wuerd|wuerde|will ich|i bei|in|on|an @ dabei|rein|mit|drin => kauf @ fuer #
bei|in|on|an @ bin|waer|waere|wuerd|wuerde|will ich|i mit|with # dabei|rein|mit|drin => kauf @ fuer #
schlag|schlage|greif|greife bei @ zu => kauf @
schlag|schlage|greif|greife zu bei @ => kauf @
anlegen|angelegt|reinstecken|reinpacken|reinlegen|reinschieben|reinbuttern|investieren|stecken|packen|pumpen|parken|verwenden|umschichten|tauschen => investieren
butter|buttere|schieb|schiebe|pump|pumpe|knall|knalle|hau|haue|baller|ballere|schuett|kipp|kippe|steck|stecke|pack|packe|park|parke|werf|wirf|schmeiss|schmeisse|feuer|feuere|jag|jage|zieh|leg|lege|tu|tue|gib|verwende|verwenden|nutze|nutz|use|spend|blow|drop|sling|lob|hurl|funnel|pour|sink|plough|plow|bung|shove|slam|stash|squirrel|channel|allocate|assign|commit|dedicate|deploy|park|toss|fling|yeet|ram|slide|slip|feed|inject|splash|lay|whack|wang|plonk|plop|tuck|dump|chuck|throw|smash|pump sie|mir|mal|bitte|away? # away|down|straight|right|of it? in|into|ins|auf|on|at|onto|towards|toward|fuer|for|rein @ rein|hinein|ein|nei|away? => put # in @
set|put|lay aside|by|away # => take #
# goes|geht|go|wander|wandern|wandert|kommen|kommt|fliessen in|into|to|on|auf|ins|nach @ => put # in @
# should|shall|can|may|must|soll|sollen|kann|darf go|goes|gehen|wandern|fliessen|be put? to|into|in|on|nach|auf @ gehen|fliessen|wandern|rein? => put # in @
# soll|sollen|muessen|kann|darf in|auf|nach|zu|ins @ gehen|fliessen|wandern|rein|investiert werden? => put # in @
bin ich|i dabei mit|with # => kauf fuer #
wuerde|wuerd ich # auf|in @ setzen|stecken|packen|legen => put # in @
i|id|ich fancy|fancied|like|love|moechte|haette? a? punt|flutter|piece|bit|slice|go on|of|bei|an|at => buy
i|ich? fancy|fancied => buy
a|wee|little? flutter|punt|go on|bei|auf => buy
gefaellt mir|uns => ,
an|a? bull|bear? market => ,
turn|make|mach|use # into|zu|in @ => put # in @
mach|mache aus # @ => put # in @
mach|mache|make aus|of|from der|the|my|meiner|den? @ order|kauforder|bid # => move my @ order to #
bitte? einmal long|short => long
wechseln|wechsel|umstellen|setzen|stellen|aendern|anpassen|drehen zu|auf|to # => auf #
@ hebel|leverage bitte? wechseln|wechsel|umstellen|setzen|aendern|anpassen|zu|to auf|zu|to? # => set @ leverage to #
aender|aendere|aendern|change|adjust|set|switch|dial|bump|crank|schraub|schraube|dreh|drehe|stell|stelle|put|get|bring|take the|den|die|my? hebel|leverage|lev von|on|for|fuer|bei|of|beim|vom my|the|meinem|dem? @ long|short|trade|position? up|down|back|hoch|runter|rauf|over? auf|to|zu|at? # up|down|hoch|runter|rauf? => set @ leverage to #
switch|dial|bump|crank|turn|get|bring|take|put|change|move|schraub|schraube|dreh|stell my? @ leverage|hebel|lev up|down|back|over|hoch|runter|rauf? auf|to|zu # => set @ leverage to #
switch|dial|bump|crank|turn|get|bring|take|put|change|move|schraub|schraube|dreh|stell my|the|that|den|die|das|mein|meinen? @ long|short|trade|position|leverage|hebel? up|down|back|over|hoch|runter|rauf? auf|to|zu # leverage|hebel|times|umstellen => set @ leverage to #
bump|crank|dial|turn|put up|down the|my|den? leverage|hebel|lev bei|on|for|of|auf|fuer my|the? @ auf|to|zu # => set @ leverage to #
kannst|can du|you @ auf|to # hebel|leverage? umstellen|setzen|stellen|switch|drehen => set @ leverage to #
# times leverage => #
margin|marge|sicherheit|collateral bei|on|for|von|beim|auf @ #|plus => add # margin to @
fuell|fuelle|top|fill|stock die|the|my? margin|marge|sicherheit|collateral bei|on|for|von|beim|auf @ mit|by|with|um # auf|up? => add # margin to @
schiess|schiesse|schieb|schiebe|leg|lege beim|bei|on @ trade|long|short|position? # als|as|an? sicherheit|margin|marge|collateral nach|rein|drauf|dazu? => add # margin to @
die|the|my|meine? margin|marge|sicherheit von|bei|on|for|of|beim|vom my|meinem|the|dem|meiner? @ long|short|trade|position? um|by # erhoehen|erhoehe|raise|increase|aufstocken|up|hoch => add # margin to @
add|put|lege|leg|place a? further|weitere|extra? # to|zu|zur|on|of|behind|dollar? the|my|der|meiner? margin|marge|sicherheit|cushion of|from|on|for|von|bei|behind my|the|meinem? @ => add # margin to @
place|put|add a? further|extra|another? # of|in? margin|collateral behind|on|to|under|for my|the? @ => add # margin to @
add|put # to|on|in|behind the|my? cushion|buffer|puffer|polster on|of|for|bei my|the? @ => add # margin to @
so|damit it|es|er|sie|that? doesnt|dont|wont|nicht|not|cant get|gets|be|wird? closed|liquidated|liquidiert|wiped|rekt|geschlossen out|on me|wird? => -
make|mach|mache my|the|meinen|den|meine|die? @ long|short|trade|position? bigger|larger|groesser by|um|with|mit # => add # to my @
make|mach|mache bigger|larger|groesser my|the|meinen|den|meine|die? @ long|short|trade|position? by|um|with|mit # => add # to my @
make|mach|mache my|the|meinen|den|meine|die? @ long|short|trade|position? smaller|kleiner by|um|with|mit # => close # of @
@ long|short|trade|position? soll|should|must|muss um|by # kleiner|smaller|reduced|reduziert werden|be|get? => close # of @
go|lets|geh|gehe heavier|bigger|groesser|schwerer on|in|bei the|my? @ => add to my @
heavier|bigger|deeper|groesser on|in|bei|into => add to
shove|chuck|stick|throw|put|leg|lege another|noch|further|weitere? # on|auf|to|onto the|my|den|meinen @ ive|i|ich? already|schon? got|have|hab|habe => add # to my @
# more|mehr|another on|auf|to|zu top|the|my|dem|den|meinem of|von? what|was|my? i|ich? got|have|habe|hab? => #
on top of what|the|my|# half|bit|lot|? ive|i|have? got|have|already? => more
double|doubling up|down on that|my|the? => double my
let|have|leave|keep my? target|ziel|tp|stop as|where|wie it|es|er is|ist => ,
and|und? leave|lass|keep|let the|my|den|das|die? target|tp|ziel|stop|sl as|where|wie|so it|es|er? is|ist|be|alone|stehen => ,
# instead of|statt|anstatt|rather than #|# auf|on|for|bei|at the|that|my|der|die? @ order|bid|buy => move my @ order to #
change|move|shift|switch|bring|aender|aendere|verschieb|verschiebe|schieb|schiebe the|my|die|den|that? @ one|order|bid|buy|kauf from|von # to|auf|zu # => move my @ order to #2
raise|lower|drop|lift|bump|heb|hebe|senk|senke the|my|das? limit|price|preis on|of|for|bei|vom my|the|dem? pending|waiting|open? @ order|bid|buy|purchase|kauf? up|down? to|auf # => move my @ order to #
can|could|koennen|lets we|you|wir|du? do|make|mach|machen it|das? # instead of|statt # on|for|auf|bei the|my|der|die pending|waiting|open|wartenden? @ order|buy|bid|purchase => move my @ order to #
leave|lass|keep|hold the|that|my|den|die @ one|order|bid|buy waiting|stehen|there|open but|aber make|move|mach|change|put it|sie|den|ihn|? to|auf|at|a? # => move my @ order to #
keep|leave|hold the|that|my? order|bid|buy but|aber make|take|move|mach|drop|bring it down|up|to? to|auf|at? # => move my order to #
meine|my|die|the order was|which|that|die? wartet|waits|waiting|is? ist|is? zu|too tief|low|hoch|high ,? mach|make|move|change|setz it|sie|draus|? auf|to|at? # => move my order to #
schieb|shift|move|bring|verschieb|carry that|the|my|die|diese waiting|wartende|pending|open order|bid|buy go|auf|to|up to|down to|to # => move my order to #
unter|below|under # is|ist|waere @ n|a|an|ein? schnaeppchen|bargain|steal|deal|buy|geschenk ,? da|there|then? pack|put|buy|kauf|steck|leg # rein|in|drauf? => if @ falls to #1 buy #2 of @
bei|at # abwarten|warten|wait und|and? dann|then? # rein|in|kaufen|buy => at #1 buy for #2
@ bei|at|zu|for|on|in # abwarten|warten|wait und|and? dann|then? # rein|in|kaufen|buy => buy @ at #1 for #2
once|when|if|sobald|wenn|falls @ auf|to|down|billiger|# billiger|cheaper ist|is? => if @ falls
wenn|falls|sobald @ # billiger|guenstiger|tiefer|niedriger ist|wird|is|steht => wenn @ um # faellt
wenn|falls|sobald @ # teurer|hoeher ist|wird|is|steht => wenn @ um # steigt
if|when|once @ is|gets|goes # cheaper|lower => if @ falls by #
if|when|once @ is|gets|goes # dearer|higher|pricier => if @ rises by #
i|ich? wouldnt|wuerde|wuerd mind|nehmen|gern|gerne # worth|davon|of it|of that? => buy #
haette|haett|wuerde|wuerd ich gern|gerne? welche|davon|some fuer|for # => kauf fuer #
be|id|i|ich? should|would|shall be? glad|happy|grateful of|for|with|to have # worth => buy #
i|we|id? should|would|will? be? glad|happy|grateful|tickled|pleased for|if|when|with|to|we|i|could|can? a|get|have? message|note|word|heads up|heads => tell me
heads up when|if|once|as => tell me when
give|get|gimme|gib|send|drop|shoot|schick me|us|mir|mer|uns? a|an|es|ein|ne|nen? heads up|buzz|shout|bell|ring|nudge|poke|ping|alert|note|message|signal|zeichen|hinweis|nachricht|holler|text|call|word|laut|warning|reminder|wenn|when|if|once => tell me when
can|could i|we get|have a|an buzz|shout|bell|ring|nudge|poke|ping|alert|note|message|signal|holler|text|call|word|heads up|warning|reminder if|when|once => tell me when
hmu|hit me up|holla|holler|shout|buzz|advise|notify|warn|text|message|beep|ring|erinner|erinnere|erinnern|melden|meld|push|informier|informiere|benachrichtige|benachrichtig me|mich|mir|sich|us|bitte|please? when|if|once|as|wenn|falls|sobald|should|sollte|soon|bei|at|before|after => tell me when
sog|sag|sagts|gib mas|mirs|ma|mer|mir|was|es|halt? bescheid|signal? wenn|falls|sobald|bei|when => tell me when
notify|advise|warn|alert|tell|inform|message|text me should|sollte @ fall|drop|dip|sink|fallen|faellt below|under|to|unter|auf? # => tell me when @ falls to #
notify|advise|warn|alert|tell|inform|message|text me should|sollte @ rise|climb|get|go|steigen|steigt above|over|to|up to|ueber|auf? # => tell me when @ rises to #
should|sollte|if|wenn|falls @ rise|climb|steigen|steigt|jump|rises by|um # ,? i|ich would|wuerde|wuerd|should be? grateful|glad|happy|gern|gerne? for|to|get|have|bekommen? a|eine|have|? message|note|word|nachricht|hinweis|know? => tell me when @ rises #
should|sollte|if|wenn|falls @ fall|drop|sink|dip|fallen|faellt|falls by|um # ,? i|ich would|wuerde|wuerd|should be? grateful|glad|happy|gern|gerne? for|to|get|have|bekommen? a|eine|have|? message|note|word|nachricht|hinweis|know? => tell me when @ falls #
keep|have|behalt|behalte|hab|halt|halte an|my|mal|a|ein? eye|auge|watch on|auf? @ im|in? auge|blick|sight? and|und lemme|let|tell|sag|gib|say|warn|ping|give me|mir|was|us|laut|know|bescheid? know|bescheid|shout? if|when|once|wenn|bei|at|sobald|falls => tell me when @
# pop|pump|jump|rise|rally|spike|anstieg|sprung in|on|bei? @? => rises by #
does|do|macht|mache|makes|has a? # pop|pump|jump|rise|rally|spike|anstieg|sprung => rises by #
does|do|macht|mache|makes a? # drop|dump|fall|dip|slide|crash|absturz|rutsch => falls by #
um|by # runtergegangen|gefallen|gesunken|abgestuerzt|runter|tiefer|down ist|is|sind|has|hat? => faellt um #
# runtergegangen|gefallen|gesunken|abgestuerzt ist|is|sind => um # faellt
um|by # gestiegen|hochgegangen|raufgegangen|rauf|hoch|up ist|is|sind|has|hat? => steigt um #
# gestiegen|hochgegangen|raufgegangen ist|is|sind => um # steigt
macht|does|makes|knackt|sieht|sees|prints|kisses|kratzt an|at? # => erreicht #
arrives|comes|arrive to|at # => reaches #
runterrutscht|abrutscht|absackt|abschmiert|runterkommt|runtergeht => faellt
hochgeht|raufgeht|hochkommt|hochklettert|raufklettert => steigt
, i|ah|im|ich|we dont|do|just|really|will|nicht? care|bother|mind|interessiert|fuss|need|want about|for|with|to|a|have? a|any|the? stop|sl|stoploss => no stop
i|im|am dont|not care|bothered|fussed about a|any|the? target|tp|goal => no target
, not a trade|bet|position|future|leverage => , the coin itself
, no|not|kein|keine|ohne leverage|hebel|margin => , no leverage
the|die actual|real|echten|echte|richtige coin|coins|muenze|thing => the coin itself
bigger|larger|groesser than|als => ueber
half now|jetzt|today and|und (the? other|andere? half|haelfte => half now half
between|among|across|zwischen|auf @ @ and|und @ verteilen|aufteilen|split|spread => split in @ and @ and @
swap|switch|rotate|move|shift|tausch|tausche|wechsel|wechsle|shuffle my|meine|meinen|the? @ into|to|for|in|gegen|zu|over to @ => close @ and buy @2 for the same amount
stretch|push|widen|extend|raise|lift the|my|das? target|tp|ziel out|up|further|? to|auf|at # => move target to #
shoot|damn|crap|oops|hoppla|verzeihung|pardon|entschuldigung|ups|whoops , => sorry ,
na wart|warte|halt|geh => nein warte
, das|des|thats|that is|ist|s ma|mir|me|too|zu? zu|too viel|much|zvue|zuviel => ,
rents|rent due => ,
i wanna|want to see|watch it|this|that moon|fly|rip|pump|go up => long
breakout|break|broken|bricht|knackt over|above|past|ueber|through # => breaks above #
breakdown|break|breaks below|under|unter # => breaks below #
on a # break|breakout => if it breaks #
if|when|once it|that? costs|kostet|is had|can be had for|at? # => at #
only|nur|but|aber if|when|wenn it|we|i|ich|es? can|could|kann|krieg|kriege|is|be|get? be|have|get|it? had|gotten|for|at|bei|fuer? for|at|bei|fuer|zu # => at #
ich|i? biete|offer|gebe|give|zahle|bid|pay fuer|for? # @ jeweils|each|apiece|pro stueck|coin|je? # => buy exactly # @ at #
kaufgebot|gebot|kauflimit fuer|for|auf|on|ueber @ zu|at|bei|von # => buy @ at #
bid|gebot auf|on|for|fuer @ bei|at|zu|von # => buy @ at #
betrag|summe # => for #
vormerken|eintragen|platzieren|reinstellen|einstellen|hinterlegen => kaufen
heavy|shaky|toppy|weak|cheap|expensive|overbought|oversold => ,
stop hier|da|here|there => stop
`;
const FILL = new Set(
  (
    'erst erstmal please pls plz just kindly really actually basically maybe perhaps then now like um uh uhm er erm so also still again yet even simply quickly quick right gently slightly a_bit gonna bro man dude mate buddy ok okay yeah well though ' +
    'bitte mal ma mol doch halt eben einfach auch noch schon mir uns jetzt dann gleich direkt sofort wieder vielleicht eventuell gern gerne lieber bissl bisschen ein_bisschen ne na ja also schnell kurz nur grad gerade eigentlich ey digga alter bruder'
  ).split(' '),
);
interface Token {
  readonly any: ReadonlySet<string>;
  readonly slot: 'figure' | 'market' | /** A word nobody here knows. */ 'odd' | /** Where a thought ends. */ 'end' | null;
  readonly maybe: boolean;
}
interface Phrase {
  readonly lever: boolean;
  readonly from: readonly Token[];
  readonly to: readonly string[];
}
/** `lever`: only a phrase about leverage takes "3x" for its figure. */
const fits = (t: Token, w: string, odd: ReadonlySet<string>, lever: boolean): boolean =>
  t.slot === 'odd'
    ? odd.has(w)
    : t.slot === 'figure'
      ? (lever ? /^[NDCXS]\d+$/ : /^[NDCS]\d+$/).test(w)
      : t.slot === 'market'
        ? /^M\d+$/.test(w)
        : t.any.has(w);
let shelf: ReadonlyMap<string, readonly Phrase[]> | null = null;
/** By the first word, the longest first. */
function phrases(): ReadonlyMap<string, readonly Phrase[]> {
  if (shelf) return shelf;
  const made = new Map<string, Phrase[]>();
  for (const line of LINES.split('\n')) {
    const [left, right] = line.split(' => ');
    if (!left?.trim() || right === undefined) continue;
    const from = left
      .trim()
      .split(' ')
      .map((w): Token => {
        const maybe = w.endsWith('?'),
          bare = maybe ? w.slice(0, -1) : w;
        return {
          maybe,
          slot: bare === '#' ? 'figure' : bare === '@' ? 'market' : bare === '*' ? 'odd' : bare === '$' ? 'end' : null,
          any: new Set(bare.split('|')),
        };
      });
    const phrase = {
      lever: /leverage|hebel|\blev\b/.test(line),
      from,
      to: right
        .trim()
        .split(' ')
        .filter((w) => w && w !== '-'),
    };
    for (let i = 0; i < from.length; i++) {
      const t = from[i]!;
      for (const k of t.slot === 'figure' ? ['#'] : t.slot === 'market' ? ['@'] : t.slot === 'odd' ? ['*'] : t.any)
        made.set(k, [...(made.get(k) ?? []), phrase]);
      if (!t.maybe) break;
    }
  }
  for (const [k, list] of made)
    made.set(
      k,
      list.toSorted((a, b) => b.from.length - a.from.length),
    );
  return (shelf = made);
}
/** Where the phrase ends if it stands here, with what fills its slots. */
function match(p: Phrase, words: readonly string[], at: number, odd: ReadonlySet<string>): { end: number; slots: string[] } | null {
  const slots: string[] = [];
  let j = at,
    end = at;
  for (const t of p.from) {
    if (t.slot === 'end') {
      if (j < words.length && !/^(?:[,.!?;]|and|und|bitte|please|with|mit|for|fuer)$/.test(words[j]!)) return null;
      continue;
    }
    let k = j;
    while (
      k < words.length &&
      !fits(t, words[k]!, odd, p.lever) &&
      (FILL.has(words[k]!) || (words[k] === ',' && t.any.has('was') && !t.maybe)) &&
      k > at
    )
      k++;
    if (k < words.length && fits(t, words[k]!, odd, p.lever)) {
      if (t.slot === 'figure' || t.slot === 'market') slots.push(words[k]!);
      j = end = k + 1;
    } else if (!t.maybe) return null;
  }
  return end > at ? { end, slots } : null;
}
/** The sentence in the words the rules know. The same text: there is nothing to say otherwise. */
export function otherwise(text: string, odd: ReadonlySet<string> = new Set()): string {
  const words = text
      .replace(/ (?:break|brake) ?(?:even|evan|evil)(?= )/g, ' breakeven')
      .trim()
      .split(/\s+/),
    list = phrases(),
    out: string[] = [];
  for (let i = 0; i < words.length;) {
    const w = words[i]!,
      key = /^[NDCXS]\d+$/.test(w) ? '#' : /^M\d+$/.test(w) ? '@' : w;
    let hit: { end: number; slots: string[] } | null = null,
      to: readonly string[] = [];
    // "Ich bin bei btc im Plus" bins nothing.
    if (
      w === 'bin' &&
      (words[i - 1] === 'ich' ||
        /^(?:ich|bei|mit|im|in|da|dabei|raus|drin|gerade|grad|schon|so|sehr|voll|nicht|auf|am|seit|bullish|bearish)$/.test(
          words[i + 1] ?? '',
        ))
    ) {
      out.push(w);
      i++;
      continue;
    }
    for (const p of [...(list.get(key) ?? []), ...(odd.has(w) ? (list.get('*') ?? []) : [])]) {
      const m = match(p, words, i, odd);
      if (m && (!hit || m.end > hit.end)) {
        hit = m;
        to = p.to;
      }
    }
    if (!hit) {
      out.push(w);
      i++;
      continue;
    }
    const figures = hit.slots.filter((x) => !x.startsWith('M')),
      markets = hit.slots.filter((x) => x.startsWith('M'));
    let f = 0,
      m = 0;
    for (const x of to) {
      // "#2": the second figure of the phrase.
      const n = /^([#@])(\d)$/.exec(x);
      out.push(
        n
          ? (n[1] === '#' ? figures : markets)[Number(n[2]) - 1]!
          : x === '#'
            ? (figures[f++] ?? '')
            : x === '@'
              ? (markets[m++] ?? 'it')
              : x,
      );
    }
    i = hit.end;
  }
  return ` ${out.join(' ')} `;
}
/** Without the words that only fill. */
export const bareOf = (text: string): string => {
  const words = text.trim().split(/\s+/);
  // "My brother" is no "bro".
  return ` ${words.filter((w, i) => !FILL.has(w) || (/^(?:bro|man|dude|mate|buddy|bruder|alter)$/.test(w) && /^(?:my|mein\w*|the|der|a|ein|this|that|his|her|dein|sein|unser)$/.test(words[i - 1] ?? ''))).join(' ')} `;
};
