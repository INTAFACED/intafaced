/**
 * Words people put around a wish that say nothing about it: who they are, where they are, how they feel, and how they ask. Every word of a sentence is either
 * read by a rule, or it stands here. Where another one is left over, the order isn't offered as it is: it is asked whether that is what was meant.
 * What could turn a wish round ("nearly", "forget", "rather", "hätte") never belongs here.
 */
const WORDS = `
the a an this that these those thats theres its it is are am was be been being im ive id ill youre youve theyre weve were hes shes lets dat da dis
i me my mine myself meself we us our ours you your yours u ya yall he she him her his hers they them their someone everyone everybody folks people peeps
and or so also too as at in on of to for from with by into onto off out up down through around about across along after before during since
here there where now today tonight tonite soon currently rn atm moment already yet still again always usually ever anyway anyways anyhow
lols blutet keeps listen sicherheitshalber vorsichtshalber vorsorglich lustig lulz giggles kicks fun making
can could would will shall may might should do does did doing done have has had having got get gets getting gotta gonna wanna want wants wanted needs

please pls plz thanks thank thx ty cheers ta kindly possible able sure okay ok okey kk alright right fine good great nice cool perfect lovely sweet awesome
hey hi hello hiya yo oi hallo hellooo howdy greetings dear sir madam mam mate m8 bro bruh brother dude man guys guy lads lad boys girls pal buddy friend
friends mister miss love honey hun babe sweetie boss chief assistant app computer phone siri alexa google
yes yeah yep yup yeh aye uh um umm uhm uhh er erm hmm hm mm mhm ah aha oh ooh ohh wow omg lol lmao lmfao rofl haha hehe ha heh ugh oof phew whoa jeez jesus
christ god goodness heavens gosh damn dammit damned hell heck fuck fucking fuckin fck shit shitty bloody effing crap bugger wtf smh fr frfr ngl tbh imo imho
idk ikr btw fyi asap
like just really very pretty quite actually basically literally honestly simply maybe perhaps probably possibly hopefully obviously clearly definitely
certainly seriously truly kinda sorta somehow somewhere something anything whatever well then even either only mainly mostly generally lowkey highkey straight
directly immediately quickly quick fast slowly slow finally eventually together
think thinking thought reckon guess guessing feel feeling feels believe suppose figure figured mean means say saying said tell told see seeing seen saw look
looking looks looked hear hearing know knowing known remember wonder wondering hope hoping wish wishing decide decided deciding plan planning planned
time times day days week weeks month months year years hour hours minute minutes second seconds morning afternoon evening night midnight noon lunch breakfast
dinner tea coffee break weekend monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october
november december christmas easter birthday holiday holidays vacation trip summer winter spring autumn
work working works job shift shifts office desk meeting colleague colleagues school uni university college exam exams class lecture homework teacher student
nurse doctor hospital clinic ward patient patients handover plumber driver driving drive car bus train plane flight airport station gym run running walk
walking home house kitchen bathroom toilet bed sofa couch garden street road motorway freeway traffic shop shopping supermarket pub bar beer beers wine kebab
pizza burger food eat eating drink drinking
wife husband mum mom dad mother father son daughter kid kids baby child children sister uncle aunt cousin grandma grandpa granny grandad nan grandson
granddaughter grandkids family parents neighbour neighbor girlfriend boyfriend partner fiance flatmate roommate dog cat
money cash bucks dollars dollar coin coins token tokens stock stocks share shares crypto trade trades trading trader position positions chart charts market
markets price prices candle candles volume dip dips moon lambo bubble
news earnings report fed cpi inflation rate rates halving etf whale whales fomo fud wagmi ngmi gm gn yolo degen ape apes aping alpha
diamond hands paper meme memes shitcoin altcoin alts screen account wallet portfolio
happy sad angry nervous scared afraid worried worry worrying anxious stressed stressing stress tired exhausted bored boring excited exciting crazy insane mad
wild stupid dumb silly smart clever lazy greedy greed brave impatient confident unsure sick drunk hungover hungry awake asleep sleep sleeping sleepy slept
busy free lucky luck unlucky annoying annoyed sorry
fun funny serious hard easy tough rough bad worse terrible horrible awful ugly weird strange odd scary risky dangerous safe expensive cheap cheaper hot cold
warm
old new big small little tiny huge massive high low early late quiet loud strong weak steady solid proper decent normal regular usual simple plain real
first third final own kind sort type bit lot lots bunch some any many much enough
thing things stuff way ways part side end middle top bottom front name number idea ideas reason point question chance chances case
matter deal fact truth life world country city town
go going goes went gone come coming comes came set make take gives let
bring use used try trying
tried show showing help helping ask asking calling checking watch watching sit sitting sat stand standing stay staying
happen happening happened happens play playing played read reading write writing talk talking pay paying paid
hurts hurting killing burning burnt bleeding bleed dying dead die cry crying laugh laughing loving hate hating
bout bouta tryna finna lemme gimme dunno aint cuz cos coz bc because though although tho how what whats why who
ur r n nd w wit wid dem dey innit mans fam bruv wallah inshallah habibi amigo por favor gracias merci ciao adios servus moin
ounce ounces barrel barrels unit units piece pieces item items amount amounts value worth total sum size area region
exactly precisely roughly approximately approx circa nearby near
behalf order regards sincerely
nerves nerve mood head heart hand eye eyes face finger fingers foot feet gut stomach
weather rain raining sun sunny snow storm wind
game games match football footie film movie series music song concert party wedding
quarterly monthly weekly yearly annual allowance salary payday wages wage bonus tax taxes rent bill bills pension savings loan debt mortgage
der das den des ein eine einen einem einer eines nen nem ner ne s dies diese dieser dieses diesen diesem jene jener solche solch
ich mich mir mein meine meinen meinem meiner meines du dich dir dein deine deinen deinem deiner sie es ihn ihm ihr ihre ihren ihrem ihrer sein seine seinen
seinem seiner wir uns unser unsere unseren unserem euch euer eure ihnen wer wen wem jemand leute
und oder auch noch schon mal ma mol eben halt doch ja jo jawohl joa jap jup na naja nun nu tja ach oha ohje aeh aehm oehm dann danach davor dabei dazu damit
dafuer davon daran darauf daraus darin drauf dran drin drum drueber hier dort hin runter weg ab auf aus bei beim durch fuer ins mit nach
seit seitdem von vom vor vors vorm waehrend wegen zu zum zur zwischen
bitte danke dankeschoen gern gerne lieb liebe lieben liebes freundlicherweise freundlich hoeflich vielmal gruss gruesse gruessle mfg lg
moinsen moiens gruezi grueezi gruess gott tach tschuess tschau tschoe morgen abend mittag nacht guten gute guter gutes besten beste
bin bist ist sind seid war warst waren gewesen wird werd werde werden wirst geworden hab habe hast hat haben habt gehabt kann kannst koennen koennt koennte
koennten koenntest darf duerfen duerfte muss musst muessen willst wollen moechte moechten mag moegen soll sollst sollt mach machst gemacht
tu tue tust tut tun getan geh gehe gehst geht gehn gehen gegangen komm komme kommst kommt kommen gekommen kaeme
gib gibst gibt geben gegeben nimm nimmst nimmt nehmen genommen geholt stellst gestellt
legst gelegt gesteckt zieh
ziehen gezogen
denk denke denken gedacht glaub glaube glauben finde finden find schaetze schaetz wissen gewusst sag sage sagen gesagt sagt seh sehe sehen gesehen sieht schau
schaue schauen schaut geschaut guck gucke gucken geguckt hoer hoere hoeren gehoert les lese lesen gelesen hoffe hoff hoffen ueberleg ueberlege ueberlegt
entschieden entscheiden planen
heute jetzt gleich sofort gerade grad grade momentan aktuell derzeit zurzeit bald endlich schliesslich inzwischen mittlerweile immer oft manchmal meistens
normalerweise wieder nochmal nochmals erneut zuerst erst erstmal erstens zweitens drittens zuletzt schnell kurz langsam direkt einfach natuerlich klar
selbstverstaendlich sicher bestimmt wahrscheinlich vermutlich vielleicht eventuell hoffentlich leider glueck eigentlich wirklich echt ehrlich tatsaechlich
sozusagen quasi irgendwie irgendwo irgendwas irgendwann etwas bissl bisschen bissle bisserl bissken sehr ganz voll komplett super mega ultra richtig
ziemlich recht relativ
genug ungefaehr etwa rund knapp genau exakt zusammen insgesamt nur bloss lediglich mindestens
zeit uhr tag tage tagen woche wochen monat monate monaten jahr jahre jahren stunde stunden minuten augenblick sekunde morgens mittags abends nachts montag
dienstag mittwoch donnerstag freitag samstag sonntag sonnabend wochenende januar februar maerz mai juni juli oktober dezember weihnachten ostern geburtstag
urlaub ferien feiertag sommer fruehling herbst
arbeit arbeiten arbeite schicht nachtschicht fruehschicht spaetschicht dienst feierabend pause mittagspause buero chef chefin kollege kollegen kollegin kunde
kunden termin besprechung schule studium studentin klausur vorlesung lehrer lehrerin mathelehrer arzt aerztin krankenhaus pfleger pflegerin patienten
baustelle geruest werkstatt meister lehrling azubi fahrer bahn zug flieger flug flughafen auto fahrrad rad roller stau autobahn tunnel strasse heim haus
wohnung kueche klo bett garten balkon laden baecker supermarkt kneipe kantine kino theater fitness training sport fussball
frau mann mama papa mutter vater mutti vati sohn tochter bub junge maedchen kinder kindern bruder schwester onkel tante oma opa enkel enkelin familie eltern
nachbar nachbarin freund freundin freunde kumpel kumpels hund katze
geld kohle knete zaster bares kleingeld taschengeld trinkgeld lohn gehalt rente steuer steuern steuererklaerung miete rechnung rechnungen schulden kredit
erspartes sparbuch depot konto muenze muenzen aktie aktien papier papiere wertpapier krypto positionen posi posis kurs kurse kursen preis preise
markt maerkte boerse kerze kerzen nachrichten zahlen inflationszahlen zinsentscheid notenbank
gluecklich froh traurig wuetend sauer nervoes angst sorge sorgen muede kaputt fertig gestresst genervt nerv nervt nerven langweilig gespannt aufgeregt
verrueckt irre krank besoffen betrunken hungrig wach schlaf schlafen schlafe geschlafen ruhig ruhe geduld mutig feige gierig bock lust laune stimmung
bauchgefuehl bauch gefuehl kopf kopfweh herz auge augen
schlecht schlechter schlimm furchtbar schrecklich toll prima klasse geil krass heftig hart leicht schwer komisch seltsam gefaehrlich riskant teuer billig
guenstig heiss kalt schoen haesslich lustig witzig ernst ernsthaft bloed doof dumm bescheuert bekloppt bekloppte deppert lautlos leise laut
gross grosse grossen grosser grosses klein kleine kleinen kleiner kleines kleinem neu neue neuen neuer neues alt alte alten alter altes jung lang lange langen
kurze kurzen frueh spaet ganze ganzen ganzer ganzes
ding dinge dingern sache sachen zeug kram teil stueck stuecke seite anfang mitte oben unten vorne nummer grund frage idee fall leben welt land
stadt
verdammt scheisse scheiss mist kacke verflixt zefix sakra herrgott himmel alta digga diggi ey eyy boah boa puh uff ups hoppla hihi vallah yallah schwoer
ischwoer ischwör hamdullah lan abi abeg mashallah
weil denn dass wie warum wieso weshalb wo woher wohin wann
gemeint moeglich noetig noetiges passt stimmt jawoll gehts laeuft
isch scho au gell gelle wa weeste ick icke dit wat det kieken kiek jut juten mei mia hoid oida leiwand heast bitt
clock clocking clocked regrets chillen chill fehlt fehlen diejenige diejenigen derjenige denjenigen dasjenige beschert pain almost finished zwar trotzdem dauernd staendig handy reichen reicht zahnarzt friseur teething
floor kitchen upstairs downstairs outside inside indoors queue queuing canteen lunchtime teatime bedtime nap napping shower bath laundry dishes hoover hoovering cooking cook cooked baking bake boil kettle fridge oven bin bins recycling
parked parking pulled layby van lorry truck tractor bike cycling cycle tram tube metro taxi cab ferry boat ship harbour harbor platform delayed delay late terminal gate boarding landed landing pilot crew
teacher teachers pupil pupils lesson lessons homework essay thesis library semester lecture seminar campus dorm halls graduate graduation graduated
baby babies toddler nappy nappies pram buggy nursery kindergarten kita creche playground bedtime tantrum tantrums screaming scream sick poorly flu cold cough fever headache migraine tooth teeth dentist doctors gp pharmacy pills tablet tablets
grandad granddad nana nanna pops stepmum stepdad godfather godmother niece nephew nieces nephews turned eighteen twenty anniversary funeral wedding engagement engaged married divorced divorce retired retirement retiring pensioner
boiler plumbing wiring tiles tiling roof ladder scaffolding scaffold paint painting painter decorating decorator builder building builders carpenter joiner electrician mechanic garage engine tyre tyres brakes mot clutch gearbox
farm farmer cows cow sheep pigs pig chickens harvest hay field fields barn milking
bakery baker butcher florist barber salon hairdresser haircut nails cafe barista waitress waiter restaurant chef chefs tips tables
football rugby cricket tennis golf darts snooker boxing match kickoff halftime stadium goalkeeper referee team teams league cup final
radio podcast netflix youtube tiktok insta instagram facebook twitter reddit whatsapp telegram email emails mail mails text texts texting typing typed type thumb thumbs keyboard autocorrect speaker headphones charger battery wifi internet laptop tablet screen display glasses
brain brains memory forgetful forgot clue clueless beginner newbie noob rookie pro expert experts learning learn learned learnt taught
sunny cloudy rainy snowing snowy windy stormy freezing boiling humid sweating shivering
excited excitement thrilled proud pleased relieved relief gutted devastated livid fuming furious raging knackered shattered buzzing chuffed giddy jittery shaky shaking sweaty
morgenfrueh mittagessen abendessen fruehstueck kaffee tee bier wein schnaps wasser brot broetchen kuchen suppe kochen koche gekocht essen esse gegessen trinken trinke spuelen spuele waesche waschen putzen putze staubsaugen aufraeumen einkaufen einkauf einkaeufe
kinderzimmer wohnzimmer schlafzimmer badezimmer keller dachboden treppe tuer fenster heizung dach leiter hammer schraube bohrer farbe maler malern elektriker klempner installateur schreiner tischler maurer dachdecker mechaniker schlosser
busfahrer taxifahrer lkw lastwagen anhaenger parkplatz tankstelle tanken getankt ampel kreuzung landstrasse ubahn sbahn gleis bahnhof haltestelle verspaetung abflug landung pilot koffer hotel strand meer berge wandern skifahren ski
schueler schuelerin schuelerinnen klasse klassen pausenhof unterricht hausaufgaben uni vorlesungen seminar semester bachelor master abschluss pruefung pruefungen lernen lerne gelernt
baby babys windel windeln kita kindergarten kinderwagen spielplatz zahnen zahnt fieber husten schnupfen erkaeltet erkaeltung grippe zahn zahnschmerzen kopfschmerzen ruecken knie apotheke tabletten hausarzt
bauer hof kuehe kuh schweine huehner ernte heu feld felder stall traktor
meetings call calls conference interview interviews weekend weekends weiter waers wars waer dial spielen spiele spielst flat though laufen laeufst rennen renne auflegen auflege klingelt klingeln telefoniere telefonieren
paperwork invoices invoice spreadsheet spreadsheets email inbox zoom teams slack standup deadline deadlines presentation slides client clients customer customers manager managers
trainee intern apprentice apprenticeship bosses staff crew foreman site warehouse forklift pallets parcel parcels delivery deliveries courier postman
elevator lift stairs staircase corridor hallway lobby reception balcony terrace patio lawn mower mowing hedge weeds weeding shed fence
washing machine tumble dryer ironing iron vacuum mop mopping sink tap leak leaking socket sockets lightbulb bulb
breakfast brunch supper snack snacks sandwich toast eggs bacon porridge cereal soup salad pasta rice curry noodles sushi burrito taco tacos chicken steak bbq grill barbecue cake cookies biscuit biscuits chocolate ice cream dessert
juice water milk smoothie soda coke pepsi whisky whiskey vodka gin rum cocktail cocktails champagne prosecco cider lager ale pint pints
passport visa luggage suitcase suitcases packing packed hotel hostel airbnb resort island cruise campsite camping tent hiking hike swimming swim pool surf surfing skiing skis snowboard
marathon jog jogging yoga pilates crossfit treadmill weights squats bench workout workouts sweat sauna
birthday party parties presents present gift gifts candles invitation invitations guests guest host hosting
puppy puppies kitten kittens hamster rabbit bunny parrot goldfish vet leash
cinema popcorn episode episodes season seasons series binge binging spotify playlist album tune tunes
bookshop books novel novels chapter chapters magazine newspaper paperback
church mosque temple mass prayer prayers praying pray service choir
 holidaying christmassy festive halloween thanksgiving diwali eid ramadan hanukkah
hairdryer makeup shave shaving showered dressed clothes shirt shirts jeans shoes shoe socks jacket coat umbrella gloves scarf hat
knee knees elbow shoulder shoulders wrist ankle ankles neck throat ear ears nose mouth lips skin blood pressure allergy allergies asthma diabetes surgery operation stitches crutches wheelchair
puh hach hihi tralala lala jippie juhu yippee woohoo yay hooray hurra
besprechungen telefonat telefonate anruf anrufe konferenz meetings mails postfach praesentation frist abgabe kundin kundinnen vorgesetzter teamleiter praktikum praktikant ausbildung lehre
fahrstuhl aufzug treppenhaus flur eingang empfang wartezimmer terrasse rasen rasenmaeher maehen hecke unkraut schuppen zaun
waschmaschine trockner buegeln buegeleisen staubsauger wischen abfluss wasserhahn steckdose gluehbirne muell muelltonne
nudeln reis salat pizza doener doenerbude currywurst pommes schnitzel wurst kaese ei eier muesli joghurt schokolade eis nachtisch dessert keks kekse
saft milch wasserflasche cola limo limonade sekt prosecco cocktail radler weizen helles pils
reisepass gepaeck packen gepackt zelt zelten camping see schwimmen schwimmbad freibad hallenbad wanderung kletterhalle laufband hanteln
geschenk geschenke einladung gaeste feier feiern feiere gefeiert silvester fasching karneval hochzeit beerdigung taufe
hundi welpe kaetzchen hamster kaninchen tierarzt leine gassi
folge folgen staffel serie serien buch buecher zeitung zeitschrift
kirche messe gottesdienst chor pfarrer
schminken rasieren duschen dusche geduscht angezogen hemd hose schuhe jacke mantel schirm muetze schal handschuhe
schulter handgelenk knoechel hals nase mund haut blutdruck allergie operation reha physiotherapie kruecken
genau richtig stimmts gell sowieso ohnehin jedenfalls uebrigens apropos nebenbei zwischendurch ausserdem
btw anywho whatnot alrighty righto rightyho okie dokie roger copy
friseurin salon haare nagel naegel kellner kellnerin restaurant gaeste gast teller paket pakete briefe post postbote
bundesliga champions league tor tore spiel spiele trainer verein mannschaft halbzeit
fernseher fernsehen serie film filme zeitung artikel podcast radio musik lied konzert
gehirn gedaechtnis vergesslich anfaenger profi experte experten ahnung dumme dummen
sonnig regnet geregnet schneit wolken wolkig stuermisch eisig schwitzen schwitze frieren friere gefroren
stolz erleichtert enttaeuscht ueberrascht nervoese hibbelig zittern zittere zitterig aufgekratzt fertig groggy ausgelaugt
verheiratet hochzeit scheidung geschieden verlobt rente rentner rentnerin pensioniert ruhestand jubilaeum beerdigung taufe konfirmation abitur fuehrerschein
kurzum jedenfalls uebrigens uebrigen apropos nebenbei bemerkt gesagt getan ehrlicherweise schliesslich letztlich letztendlich immerhin zumindest wenigstens
insane mental bonkers nuts bananas brutal savage dodgy sketchy iffy shady legit genuine honest honestly
colleague colleagues workmate workmates coworker coworkers manager supervisor intern interns internship apprentice apprenticeship client clients customer customers visitor visitors
sunday monday mondays fridays saturdays sundays weekends evenings mornings afternoons nights
corner bench table chair sofa armchair pillow blanket balcony terrace porch lawn lawnmower mowing grass flowers plants watering
earlier afterwards meanwhile whilst anyhoo nevertheless nonetheless therefore hence thus
nowhere forever fomo american amerikanische amerikanisches amerikanischen amerikanischer european europaeische europaeisches abend morgens abends mittags nachts angeschaut anschauen angucken angeguckt guenstig preiswert billig cheap expensive teuer fancy handful cheeky reckon reckons vorn drauf uebrig
willing rum lfg gooo cooked overcooked de zweierlei wuerden waeren video unzen unsicher todays stresst stressts steht spass saemtliche opfer printing parked pairs pair nights reception hosenscheisser irrespective
inventory hopeful heading haven granddaughters goodnight angeschaut pint enjoy eier dragging dogs cringe reichen reicht einmal dreams bought aufs aufm ohr vorher amerikanische americanische ampel erfassen folgendes data live display bag bags pass passed
`;
export const CHATTER: ReadonlySet<string> = new Set(WORDS.trim().split(/\s+/));
