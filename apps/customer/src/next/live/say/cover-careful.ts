/**
 * Words that could turn a wish, put it off, compare, count, or show that it isn't one. Where the covering reader doesn't know one of them, it is never passed
 * over: then the sentence is asked about. A word that `cover-words.ts` does know is judged there, and this list says nothing about it.
 */
export const CAREFUL: ReadonlySet<string> = new Set(
  [
    // When, and how often.
    'abends after afterwards again ago already always april august bald before beginn bereits bevor beginning bis christmas daily damals december demnaechst',
    'dezember dienstag donnerstag during earlier easter end ende endlich evening eventually february februar finally friday freitag frueh frueher future',
    'gestern hour hourly hours immer irgendwann jahr jahre january januar juli july juni june kuenftig kuerzlich later letzte letzten letzter maerz march mai',
    'midnight mittag mittwoch minute minuten minutes monat monate monatlich monday montag month monthly months morgen morgens morning nachdem nachher nachts',
    'naechste naechsten naechster naechstes neulich next night noon november now occasionally oclock october often oft oktober ostern past previous previously',
    'quarter quartal rarely recurring regelmaessig repeat samstag saturday second seconds sekunde sekunden seit seitdem selten september silvester since solange',
    'someday sometime sometimes sonnabend sonntag soon spaet spaeter stunde stunden sunday taeglich then thursday till today tomorrow tonight tuesday',
    'uebermorgen uhr until usually vergangenheit vorgestern vorher vorige vorigen waehrend wednesday week weekend weekly weeks wochen woche wochenende',
    'woechentlich year yearly years yesterday yet zukunft zwischen',
    // A price that goes past something, said without an "if".
    'ueberwindet durchbricht knackt reisst uebersteigt unterschreitet ueberschreitet touches reaches hits breaks crosses clears',
    // A direction, and what somebody corrects themselves with.
    'sod screw bugger blow scrap stuff downside upside even almost nearly practically beinah fast',
    // Not, or not quite.
    'abwarten aint although aren arent avoid barely beinahe but aber cancel cancelled cannot cant couldnt despite didnt doesnt doubt doubting egal either',
    'entweder fake falls forget hadnt hardly hasnt havent hesitant hesitate hypothetically hypothetisch if ignore ironisch isnt jedoch jk joke joking kaum',
    'keinesfalls keineswegs kein keine keinem keinen keiner keines kidding lost missed mustnt nearly ned neither net never nicht nid nie niemals nimmer nirgends',
    'nit nix nobody none nor not nothing nowhere nuescht oder ob obwohl only or otherwise perhaps possibly potentially pretend refuse regardless regret',
    'regretting sarcasm scarcely scherz should shouldnt sofern spass statt stattdessen stopped supposing tempted test testing trotz uebung uncertain undecided',
    'undo unless unlikely unschluessig unsicher unsure unter untill vergessen vergiss verhinder verhindere verhindern vermeide vermeiden verpasst vielleicht',
    'viellicht villeicht wasnt weder weigere whether without witz without wont wouldnt zoegere zumindest zweifel zweifle ohne demo paper beispiel example',
    'practice simulate simulation simulier simulieren theoretically theoretisch maybe moeglicherweise might ueberleg ueberlege ueberlegen debating eventuell',
    'evtl wahrscheinlich probably instead rather except excluding exklusive including inklusive',
    // Somebody else, or something that was said, done or asked.
    'analyst aunt article artikel boyfriend broker brother bruder claims colleague consider considering could cousin cousine coworker dachte dad daughter denkt',
    'did dreamed dreamt duerfte erinnere estimated expert experte experten father forecast frau freund freunde freundin friend friends gehabt gelesen',
    'getraeumt gewesen girlfriend glaubt guru guy had hatte hatten he heard her hers him his how husband ihm ihn ihnen ihr imagine kollege kollegin kumpel',
    'mama mann meint meinte meinen mitbewohner mom mother mum mutter nachbar nachbarin nachrichten neighbor neighbour news newspaper onkel papa partner',
    'partnerin people podcast predicts read recommend recommended recommends empfiehlt empfohlen advised advises raet remember roommate sagt sagte said say',
    'says schwester she sein seine seiner sister sohn sollte someone somebody son sonst suggests tante than their theirs them they think thinking thinks',
    'thought tochter told uncle vater video wife wants wanted warum was weshalb weswegen welche welchem welchen welcher welches wem wen wer were what when',
    'where which who whom why wie wieviel wieviele wieso wish wished wishing wo wollte wollten wonder wondering worin would wuensche wurde wurden zeitung',
    'explain erklaer erklaere frage question overview uebersicht compare vergleich vergleiche compared show zeig zeige list liste viele viel many much',
    // Which of them, by comparing.
    'aelter aeltere aelteren another anderen anderer anderes andere any anyone anything bad best better besser bessere besseren bigger biggest billiger',
    'billigste cheap cheaper cheapest close closer dearer dearest different everyone everything expensive fewer fewest first former good groesser groessere',
    'groesseren guenstiger heavier heavy higher identical identisch irgendwas irgendwelche irgendwer juenger juengere juengeren kleiner kleinere kleineren',
    'langsamer larger largest last latter least lediglich less lighter light longer longest lower manche mehrere mehr more most near nah newer nearer',
    'older oldest opposite other others others placed remaining risky riskier riskiest riskante riskanten riskanter safe safer safest schlechter schlechtere',
    'schlechteren schneller schwach schwache schwachen schwacher schwaecher schwaechere schwaecheren several shorter similar slower smaller smallest solid',
    'spekulative speculative stabile stabilen stable stark starke starken starker staerker staerkere staerkeren strong stronger strongest sure teurer teurere',
    'teuerste third tight tighter total uebrige uebrigen uncertain various volatile volatilen weak weaker weakest whatever whichever wide wider worse worst',
    'younger youngest aehnlich aehnliche gegenteil gegenueber inverse umgekehrt versus red green blue rot gruen blau einige some something beide both',
    // How much.
    'average couple couples cost costs double doppelt doppelte dozen dozens dreifach drittel dritte dritten dritter einfach eur euro euros fifth fourth franken',
    'gbp half halb halbe halben handful handvoll haendchen chf dutzend kostet kosten maximal minimal minus owe owes paar paid pence peso pfund plus pound',
    'pounds quid rupee rupees sterling schulde schulden tenth thirds quarters triple twice thrice vierfach vierte vierten viertel yen yuan zahlte zweifach',
    'zweite zweiten zweiter zweites approximately knapp circa minimum mindest mindestens hoechstens atleast atmost ratio rate raten rates percent prozent',
    // Deeds a trade can have that this reader has no order for.
    'absichern average borrow bracket convert copy delay deposit donate einzahlen auszahlen exchange expire expires fund funding gift gtc hedge hedged hedging',
    'hold hinterlege iceberg installment instalment instalments interest kopier kopiere kopieren leih leihe leihen lend mirror oco offset pay pays postpone',
    'preis protect rebalance refund restore schenk schenke schick schicke send sende senden spende spenden split splitte staking swap swappe tausch tausche',
    'tauschen teil teile teilen trail trailing transfer twap ueberweis ueberweise ueberweisen umtausch verfaellt verlaenger verleih verschenke verschieb',
    'verschiebe wait warte warten wiederhol wiederhole withdraw zahl zahle zahlen zinsen tax taxes steuer steuern dividend dividende insurance versicherung',
    'bought sold gekauft verkauft geschlossen opened prevent block blockiere freeze sperre lock unlock schuetz schuetze pause pausiere resume keep kept',
    'got gave given gabs gave made took taken lent',
  ]
    .join(' ')
    .split(' '),
);
/** Parts of words that are a number, a leverage or money: "hundertfüfzg", "Zweierhebel". */
export const COUNTS =
  /hundert|hundred|tausend|thousand|million|zwanz|dreiss|dreiz|vierz|fuenf|fuef|sechz|siebz|achtz|neunz|zehn|[nrfst]zig$|zgi?$|teen$|(?:n|r|f|x|gh|v)ty$|hebel|lever|fach$|prozent|percent|dollar|euro|halb|haelft|drittel|viertel|\d/;
