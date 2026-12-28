/**
 * More ways of saying what `cover-words.ts` knows, gathered from people of every kind and looked through one by one: a phrase stands here only if it means
 * that and nothing else in a sentence about somebody's own trades. Where both lists have one, the first list decides.
 */
import type { Sort } from './cover-words';

export const MORE: readonly (readonly [Sort, string])[] = [
  [
    'fix',
    'acctually|ach so nein|actually make that|actually scratch that|actualy|acutally|anders gesagt|belay that|berichtigung|besser gesagt',
  ],
  ['fix', 'bloedsinn|bloedsinn gesagt|cancel that|changed my mind|come to think of it|disregard|disregard that|entschuldigung ich meine'],
  [
    'fix',
    'entschuldigung nein|erm no|forget it|forget that|forget what i said|genauer gesagt|hab mich umentschieden|hab mich verschrieben',
  ],
  [
    'fix',
    'hab mich versprochen|halt nein|hold everything|hoppla|i changed my mind|i ment|i misspoke|ich meinte|ignore that|instead make it',
  ],
  [
    'fix',
    'kommando zurueck|let me correct|let me restate|misspoke|moment nein|naa wart|nah forget it|nah make it|nai wart|nanana|ne doch|ne quatsch',
  ],
  [
    'fix',
    'ne warte|nee doch|nee moment|nee warte|nein doch|nein moment|nein quatsch|never mind|nevermind|nix da anders|nope i meant|nvm|oder doch',
  ],
  [
    'fix',
    'oder nee|oder nein|oder vielmehr|oh no i meant|oops make that|oopsie|pardon ich meine|quark|rather make it|sagen wir|sagen wir lieber',
  ],
  [
    'fix',
    'scrap that|slip of the tongue|sorry falsch|sorry i meant|sorry make that|sorry nein|stattdessen doch|stopp nein|that came out wrong',
  ],
  [
    'fix',
    'that is to say|umentschieden|undo that|unsinn gemeint ist|vergessen sie das|vergesst es|vergiss das|vergiss es|vergiss was ich gesagt hab',
  ],
  ['fix', 'verschrieben|versprochen|wait a minute|wait a sec|wait a second|warte nee|warte nein|whoops|zurueck marsch'],
  [
    'close',
    'abandon|abandon it|abdrehen|abhaken|abraeumen|abrechnen|abschaffen|abservier|abservieren|abstellen|abstosen|aussteig|austreten|axe|axing',
  ],
  [
    'close',
    'be rid of|be shot of|bin|bin the trade|binned off|binning|boot|boot it out|boot off|boot out|buch aus|buegel glatt|burn|burn off|bye bye to',
  ],
  [
    'close',
    'call it quits on|call time on|cease|clear|clear off|clear out|close the book on|closed|closes|conclude|concluding|cya to|darf raus|discharge',
  ],
  [
    'close',
    'discontinue|done with|drain|drop out of|einkassieren|eintueten|eject|eject from|empty|empty out|end|end it|ende mit|ending|entsorge',
  ],
  [
    'close',
    'entsorgen|erledige das|erledigen|exit out|exits|feierabend mit|fertig machen mit|finger weg davon nehmen|finish|finish off|finish up',
  ],
  [
    'close',
    'finishing|finito with|flieg raus|fliegen raus|fliegt raus|fling|flush|flush out|fold|fold up|folding|fort damit|furt damit|get ride of',
  ],
  [
    'close',
    'getting out|getting rid of|give the boot to|glattbuegeln|glattziehen|goodbye to|hack off|hak ab|haks ab|hand back|hand in|hand it in',
  ],
  [
    'close',
    'hau naus|hau wech|have done with|heave|hergeben|hinschmeissen|i want out|i want outta|im done with|jack in|jack it in|junk|junking|kann raus',
  ],
  [
    'close',
    'kann weg|knock on the head|kuebel das|kuebeln|kuendige die position|kuendigen|let go of|let her go|let it go|liquidiere|liquidieren',
  ],
  [
    'close',
    'liquidieren sie|loes auf|loesen sie auf|mach dicht|mach fertig mit|mach platt|mach wech|mach zu|mache dicht|mache zu|machen sie dicht',
  ],
  [
    'close',
    'machen sie zu|machs weg|machs zu|macht dicht|macht zu|make it disappear|make me flat|naushauen|ninaus|nix the trade|nuke|nuking|outta',
  ],
  [
    'close',
    'part ways with|plattmachen|pull plug on|pull the plug|purge|put an end to|put it to bed|put to bed|putz weg|quit|quit out of|raeum ab',
  ],
  [
    'close',
    'raeume ab|rausgehen|raushauen|rauskicken|rausschmeisen|rausschmiss|raussteigen|rechne ab|retire|rid me of|sack|sack it off|sack off',
  ],
  [
    'close',
    'sayonara to|schaff ab|schliessts|schluss machen mit|schmeiss hin|scrap the trade|scrapping|sever|show it the door|shut the book on|shuts',
  ],
  [
    'close',
    'shutting|sperr zu|spuel weg|square|square away|square off|square up|squaring up|stamp out|steige aus|step out of|stoss ab|stosse ab',
  ],
  [
    'close',
    'stossen sie ab|sweep out|switch off|terminate|terminating|through with|tie off|tie up and finish|torch|torching|toss|toss out|trashing',
  ],
  [
    'close',
    'tritt aus|tuet ein|tuete ein|turn off|unplug|vacate|versenk das|walk away from|walk out of|weggeben|wegmachen|wegwerfen|werd ich los',
  ],
  [
    'close',
    'werd los|werde los|werf raus|werfe raus|wickeln sie ab|wickle ab|will ich los sein|wind down|wind it down|wind it up|wind up|winding down',
  ],
  ['close', 'winding up|wipe|wipe out|wrap it up|wrapping up|yeet|zap|zuadrahn|zuadrehn|zuamachn|zudrehen|zusperren'],
  [
    'sell',
    'abdruecken|absetzen am markt|abstoss|abstossen aus bestand|abtreten|abverkauf|an den mann bringen|auf den markt werfen|bleed off|cast off',
  ],
  [
    'sell',
    'convert back to dollars|convert into cash|convert to cash|crystallise|crystallize|dispose of|disposing of|divest|divest of|divesting',
  ],
  [
    'sell',
    'drueck ab|eintauschen|exchange for cash|exchange out|flogging|flogging off|flogs|fuer bares hergeben|gebe ab|geben sie ab|hawk|hock',
  ],
  [
    'sell',
    'in bares verwandeln|in cash tauschen|in geld umwandeln|let someone else have|losmachen|monetise|monetize|off load|offloads|palm off',
  ],
  [
    'sell',
    'part with|parting with|pass off|pawn|realise the value of|redeem|redeeming|rotate out of|schlag los|seel it|sel|sells|shedding|ship out',
  ],
  [
    'sell',
    'swap back to cash|swap for cash|swap out of|tausch ein|tausch zurueck|tauschen gegen geld|umtauschen|unloads|unter die leute bringen|vakaf',
  ],
  [
    'sell',
    'vakaufn|vend|verchauf|verchaufe|verchoufe|verhoeker|verhoekern|verkaufts|verklopf|verklopfen|verklopp|verkoof|verkoop|verkoopen|verramsch',
  ],
  [
    'sell',
    'verramschen|verscherbel|verscherbeln|verscherble|versilber|versilbere|versilbern|zu bargeld machen|zu geld|zurueck in dollar|zuruecktauschen',
  ],
  [
    'buy',
    'accumulate|accumulating|acquire|acquires|acquiring|add to my collection|ankaufen|aping into|ausgeben fuer|bagging|biy|bought|bui|butter rein',
  ],
  [
    'buy',
    'buuy|buys|bye some|byu|can i have|chauf|chauf mer|chaufe|cop|cop me|copping|could i have|decke mich ein|do the needful and purchase',
  ],
  ['buy', 'einpacken|erwirb|fetch me|fill my bags with|fork out for|geben sie mir|geld reintun in|get hold of|getting me|gib ma|gibst ma'],
  [
    'buy',
    'go shopping for|grabbing|greif zu bei|haett gern|haette gerne|hoard|holts mir|i moecht|i wanna have|i wui|ich haett gern|ich haette gern',
  ],
  [
    'buy',
    'ich mag haben|ich moecht|ich will haben|ich wuerd gern haben|ill have|kaufts|koof|koofen|krall mir|krallen|lay hold of|leisten wir uns',
  ],
  [
    'buy',
    'lemme have|let me have|load into|loading up on|nab|nab me|nabbing|obtain|ordere mir|ordern|park in|park into|picking up|plough into',
  ],
  [
    'buy',
    'plow into|plunk into|poschte|poschten|posten holen|pour into|procure|procuring|purchases|put dough into|put funds into|reinballern',
  ],
  ['buy', 'reinbuttern|reinlegen|reinpacken|reinpumpen|reinschieben|reinsetzen|reintun|reinwerfen|sammel ein|sammle ein|schaff an|schnapp'],
  [
    'buy',
    'schnapp dir fuer mich|schnapp mir|schnappen|score|score me|scoring|shop for|sink into|sink money into|snagging|snags|snapping up|splash on',
  ],
  [
    'buy',
    'splash out on|splurge on|spring for|stack|stacking|stash in|tanken|tip into|toss at|toss in|toss into|treat myself to|tuck into|yolo into',
  ],
  ['buy', 'zugreifen bei'],
  [
    'cancel',
    'abbestellen|abmelden|abort|abort the order|aborting|aborts|absagen|annul|annuliere|annullation|annullier|annulliere|annullieren',
  ],
  [
    'cancel',
    'annullieren sie|annulling|auftrag kann weg|auftrag raus|auftrag weg|axe the order|bin that order|bin the order|brauch ich nimmer als order',
  ],
  [
    'cancel',
    'breche ab|brechen sie ab|call it off|calling off|cancelled|cancels|cansel|clear out the order|clear the order|cross off|cross out|deactivate',
  ],
  [
    'cancel',
    'delet|deletes|dequeue|disarm|disregard the order|ditch the order|drop that order|drop the order|durchstreichen|entfern|entferne|entfernen',
  ],
  [
    'cancel',
    'entverne|gecancelt haben will ich|invalidate|kill that order|kill the order|kipp die order|loeschung|losch|losche|mach rueckgaengig',
  ],
  [
    'cancel',
    'nimm die order raus|nix it|nix the order|nixing|nullify|order kann weg|order raus|order weg|pull that order|pull the order|quash',
  ],
  [
    'cancel',
    'rausnehmen aus orderbuch|remove the order|removes|rescinds|retract|retracting|retracts|revokes|rip up|rueckgaengig machen|sag ab|sage ab',
  ],
  [
    'cancel',
    'scrub|scrubbing|stand down|standing down|stonieren|stornierung|stornire|storniren|stornos|tear up|unbook|unplace|unqueue|veto|void|void it',
  ],
  [
    'cancel',
    'voiding|weg mit dem auftrag|weg mit der order|widerruf|widerrufe|widerrufen|widerrufen sie|wipe the order|withdraws|yank the order',
  ],
  [
    'move',
    'adjsut|adjusts|ajust|aktualisier|aktualisiere|aktualisieren|altering|alters|amends|andern|anders setzen|bessere nach|bumps|chang|changes',
  ],
  [
    'move',
    'chnage|dragging|drags|edits|endere|fiddle it to|fine tune|give space|korrigier|leg neu|loosening|loosens|make wider|mehr luft geben|modifies',
  ],
  [
    'move',
    'modifizieren|modify|modify it|modifying|moove|more breathing room|moved|moves|mvoe|nachbessern|nachjustieren|neu legen|neu setzen|nudges',
  ],
  [
    'move',
    'park it at|passe an|passen sie an|pulls|pushes|re set|redo at|relocate|replace|replacing|reposition|revises|rework|rueck|rueck den|ruecke',
  ],
  [
    'move',
    'ruecken|setz anders|setz neu|setze neu|shifts|sit at|tightens|tuck closer|tweak|tweak it|tweaking|tweaks|umaendere|umaendern|umlegen',
  ],
  ['move', 'umschreiben|umsetzen|updates|vaschiam|verrueck|verruecken|verstell|verstelle|verstellen|widening|widens|woanders hin'],
  [
    'flip',
    'about face|about face on|andas rum|andersherum|bet the other way instead|change sides|dreh rum|drehs um|filp|flip around|flip round|flipp',
  ],
  [
    'flip',
    'flips|flpi|gegenteil draus|go opposite|go the opposite way|ins gegenteil|invert|invert it|inverting|inverts|kehr um|kehre um|kehren sie um',
  ],
  [
    'flip',
    'kehrtwende bei|make it the opposite|opposite direction|opposite side|pivot around|pivot on|revers|reverses|reversieren|revrese|rumdrehen',
  ],
  [
    'flip',
    'schwenk um|seiten tauschen|swap direction|swing around|swing round|swing the other way|switch sides|turn it on its head|turn the other way',
  ],
  ['flip', 'turnaround on|umdrahn|umpolen|umswitchen|wechsle die seite|wend|wende|wenden|wenden sie'],
  [
    'alert',
    'advise me when|alret|alret me|alrt|anpingen|anstupsen|beep me|bescheid geben|bescheid sagen|bimmel durch|call me|call me when|chime|dm me',
  ],
  ['alert', 'drop me a line|drop me a message|drop me a note|erinnerung|flag it|flag it to me|flag me|funk mich an|geben sie bescheid'],
  [
    'alert',
    'geben sie mir bescheid|gib laut|gib mer bscheid|gib mir ein zeichen|gib zeichen|give me a bell|give me a poke|give us a bell|hinweis geben',
  ],
  [
    'alert',
    'holla at me|inform me|informieren sie mich|intimate me when|keep an eye on|keep an eye out for|keep me informed when|keep me posted when',
  ],
  [
    'alert',
    'keep tabs on|kindly intimate me|klingel durch|klingle|lass es mich wissen|lass hoeren wenn|lass mich wissen|lassen sie mich wissen',
  ],
  [
    'alert',
    'lemme know|lueg und sag|mach dich bemerkbar|make some noise when|melden sie sich|meldst di|msg me|notifies|piep mich an|pings|pling mich an',
  ],
  [
    'alert',
    'poke me|poste mir wenn|ring|ring me|ruf mich|ruf mich an|rufen sie mich an|sag bscheid|sag mal an wenn|sag mer|sagen sie bescheid',
  ],
  [
    'alert',
    'sagen sie mir bescheid|sagst bescheid|schick mir eine nachricht|schlag alarm|schreib ma|scream at me when|seg mer bscheid|send a notice',
  ],
  [
    'alert',
    'send me a notification|send notification|sog bscheid|stups mich|stups mich an|stupsen|tap me|tipp mich an|warnung|warnung wenn|watch for',
  ],
  ['alert', 'watch for me|watch out for|wecken|wecken sie mich|weise mich hin|whistle when|yell when|zeichen geben'],
  [
    'add',
    'add more|addd|adds|aufblasen|aufdoppeln|aufpolstern|aufpolstern bei der position|augment|ausbauen|beef it up|beefing up|bolster|bolstering',
  ],
  [
    'add',
    'boost it|buffering|build it up|build on|bulk it up|cushioning|dazu tun|dazugeben|draufhauen|draufsatteln|draufschlagen|drauftun|enlarge',
  ],
  [
    'add',
    'enlarge it|ergaenze|ergaenzen|erweitere|erweitern|erweitern sie|expand|expanding|extend the position|feed more into|fortify|fuegen sie hinzu',
  ],
  [
    'add',
    'fuell nach|grow|grow it|heap on|increases|increse|infuse|inject|injecting|load more|load up more|make it bigger|nachfuellen|nachkauf',
  ],
  [
    'add',
    'nachschenken|nachschieben|no chli|obendrein dazu|pad|pad out|padding|pile in more|pile into|pile on|pour more into|prop up|propping up',
  ],
  [
    'add',
    'pyramid|pyramid into|pyramiding|reinforce|reinforcing|sattel drauf|scale up|schenk nach|shore up|shoring up|stack more|stack on|stocke auf',
  ],
  [
    'add',
    'stocken sie auf|supplement|sweeten|topping off|topping up|toss more on|ufstocke|vergroesern|verstaerk|verstaerken|wee bit more|zukaufen',
  ],
  [
    'out',
    'abknabbern|abkuerzen|abnehmen|abschmelzen|abschoepfen|abspecken|abzweigen|abzwicken|beschneide|beschneiden|carve off|chlyner mache|clip off',
  ],
  [
    'out',
    'dampf ein|de risk|derisk|diminish|draw out|ease off on|ease up on|eindampfen|extract from|herunterschrauben|kapp|kappe|kappen|knabber ab',
  ],
  [
    'out',
    'knaps ab|lessen|lessen it|lop off|mach schmaler|make it smaller|mochs klana|nick off|pare|pare back|pare down|paring down|peeling off|prune',
  ],
  [
    'out',
    'prune it|redizieren|reduces|reduse|reudce|runternehmen|scale back|schlanker machen|schmelz ab|schoepf ab|schoepfe ab|schraub zurueck|shaves',
  ],
  [
    'out',
    'shrink|shrink it|shrinking|skimming off|slice|slicing|snip off|speck ab|stutz|stutze|stutzen|take a slice|take off the table|take partials',
  ],
  [
    'out',
    'taper|taper off|teilweise schliessen|thin out|tone down|trim off|trims|vaklanan|verringer|verringere|verringern|verringern sie|water down',
  ],
  ['out', 'whittle down|wind back|zurueckfahren|zurueckschrauben|zwack ab|zweig ab|zwick ab'],
  [
    'do',
    'abschicken|anfangen|aufbauen|aufmochn|aufsetzen|ausfuehren|begin|beginne|beginnen|book an order|book me a|build|build a position|building',
  ],
  [
    'do',
    'construct|creat|create|create a|creating|dive in|draufgehen mit|draw up a|eingehen|engage|erect|eroefne|eroffnen|erstelle|erstellen',
  ],
  [
    'do',
    'erstellen sie|erzeuge|establish|establish a position|establishing|fang an|fange an|fire in|fire off|fire up|fix me up with|fuehr aus',
  ],
  [
    'do',
    'fuehre aus|fuehren sie aus|generieren|have a crack at|have a flutter on|have a go on|hook me up with|hop in|huepf rein|initiates|initiiere',
  ],
  [
    'do',
    'initiieren|laddering|launch|launching|leg hin|line up|load a new|lodge|lodging|loslegen mit|losschicken|mach mir auf|mach mir nen neuen',
  ],
  [
    'do',
    'mach mir neu|mach uf|machs auf|mitmachen bei|mitmischen bei|moch auf|mount|neuauftrag|oeffne|oeffne mir|oeffnen|oeffnen sie|oeffnet|oefnen',
  ],
  [
    'do',
    'oepn|opens|opne|places|plazieren|position einnehmen in|post|posting|putting on|queue|queue up|reingehen|reingraetschen|reinhuepfen',
  ],
  [
    'do',
    'reinlegen als order|reinspringen|reinstaffeln|richt ein|rustle up|send|send in|sending|set going|setting up|sign me up for a|spin up',
  ],
  ['do', 'spring rein|stack up|staffe|staffle|stage|staging|starts|steige ein|stell hin|submit|submitting|taetige|taetigen|taetigen sie'],
  ['do', 'take a flyer on|take a punt|take a shot at|take a stab at|try my hand at|ufmache|versuch mal mit|wag mal|wagen|will rein'],
  [
    'stop',
    'abfangmarke|abzusichern|auffangnetz|ausstiegsgrenze|ausstiegsmarke|ausstoppen|ausstoppen bei|backstop|bail point|boden einziehen|bremsmarke',
  ],
  [
    'stop',
    'cap downside|cry uncle at|cut off point|cut point|damage limit|deckel drauf beim verlust|defend at|eject level|eject price|emergency brake',
  ],
  [
    'stop',
    'emergency exit|exit line|fail safe|failsafe|fangnetz|floor|floor under it|get stopped out|guard rail|guardrail|halteleine|handbremse',
  ],
  [
    'stop',
    'hard stop|leine|max pain|netz drunter|notausgang|notausstieg|notausstieg bei|obergrenze fuer verlust|pain point|pain threshold|parachute',
  ],
  [
    'stop',
    'pull the cord at|put a floor|reisleine|ripcord|safety cord|safety line|safety stop|schmerzgrenze|schmerzschwelle|schutzmarke|schutzorder',
  ],
  [
    'stop',
    'schutzstopp|shelter at|sichere ab|sicherheitsnetz|sicherheitsstopp|sichern sie ab|sicherung|stob loss|stop point|stoplos|stoppen bei',
  ],
  ['stop', 'stoppgrenze|stoppmarke|stoppschwelle|tripwire|uncle point|verlustbremse|verlustdeckel|verluststop|verluststopp'],
  [
    'target',
    'abkassieren bei|abraeumen bei|angepeilt|anpeilen|ausstiegsziel|bank at|bank it at|book gains at|book profits at|eintueten bei|endziel',
  ],
  [
    'target',
    'ernten bei|finish line at|gewinnlimit|gewinnpunkt|gunning for|harvest at|hoping to hit|kasse machen bei|kassieren bei|payday at|payday level',
  ],
  [
    'target',
    'payoff at|peil an|peile an|preisziel|price i want|profit point|reward|reward at|ring the register at|sell into strength at|shoot for',
  ],
  [
    'target',
    'shooting for|targat|teik profit|tek profit|traumkurs|traumziel|upside goal|wunschkurs|wunschpreis|wunschziel|ziele|ziellinie|zielsetzung',
  ],
  ['target', 'zihl|zil'],
  [
    'entry',
    'anfangskurs|anfangspreis|ankaufskurs|anschaffungskurs|anschaffungspreis|at even|aufn einstand|ausgangskurs|ausgangspreis|average price',
  ],
  [
    'entry',
    'avg price|b e|brakeven|breakevn|durchschnittskurs|einstiegsmarke|eintrittskurs|entrie|entry point|entyr|eroeffnungskurs|eroeffnungspreis',
  ],
  [
    'entry',
    'etry|even level|fill price|filled price|flat price|gewinnschwelle|in price|kostendeckend|original entry|plus minus nichts|price i got in',
  ],
  [
    'entry',
    'price i got in at|price i opened at|price i paid|schnittpreis|startkurs|startpreis|the original price|was i zoit hob|was ich bezahlt habe',
  ],
  ['entry', 'was ich gezahlt habe|what i payed|where i opened|where i started'],
  [
    'margin',
    'allocated margin|als kaution|als pfand|as security|aus eigener tasche|aus meiner tasche|backing|backing money|bares drin|collaterl|deckung',
  ],
  [
    'margin',
    'deckungsmittel|deposit on it|eigenes kapital|eigenmittel|einlage|einsaetze|einschuesse|einschuss|extra cushion|from my own pocket',
  ],
  [
    'margin',
    'gesetztes geld|hard cash|hinterlegen als sicherheit|hinterlegte summe|hinterlegtes geld|hinterlegung|initial deposit|initial margin|kaution',
  ],
  [
    'margin',
    'luft nach unten geben mit geld|margin backing|margine|margins|margn|marign|marjin|mehr deckung|mehr polster|mehr puffer|more cushion',
  ],
  [
    'margin',
    'more room before liquidation|mrgin|my contribution|my deposit|nachschuss|out of my own pocket|out of my pocket|pfand|pledged|polster',
  ],
  [
    'margin',
    'posted margin|principal|puffer|ruecklage in der position|security deposit|selbst eingebracht|sicherheitseinlage|unterleg|unterlegen mit',
  ],
  ['margin', 'upfront|upfront cash|upfront money'],
  [
    'lever',
    'amplification|boost factor|borrow|borrowed|borrowed boost|fach gehebelt|fachen hebel|facher hebel|faktor|fold leverage|gearing ratio',
  ],
  [
    'lever',
    'hebeleffekt|hebelfaktor|hebelgroesse|hebelhoehe|hebelstufe|hebelung|hebelverhaeltnis|heble|heble das|hewel|kredithebel|lev ratio|levarage',
  ],
  [
    'lever',
    'leverag|leverage factor|leverage faktor|leverage ratio|leverege|levrage|margin boost|margin multiple|margin ratio|multiplier|multiplikator',
  ],
  ['lever', 'multiplyer|times lev|uebersetzung beim hebel|using leverage|x lev|x margin'],
  [
    'coin',
    'actual token|actual tokens|bestand|bestand an coins|cion|coines|coinn|cold bag|direktkauf|echte muenzen|echter coin|for my wallet|fuers spot',
  ],
  [
    'coin',
    'fuers wallet|im wallet|in der wallet|in my wallet|in wallet|kassamarkt|kein hebel dabei|keine wette sondern echt|kryptomuenzen|mein bestand',
  ],
  [
    'coin',
    'muenz|muenzerl|muenzli|muenzn|my stash|physical coin|physical coins|physisch|proper coins|pure spot|real tokens|richtige muenzen',
  ],
  [
    'coin',
    'richtigen stuecke|richtiger coin|selber besitzen|selbst besitzen|sparbestand|spot bag|spot bags|spot balance|spot bestand|spot holding',
  ],
  [
    'coin',
    'spot stash|spot wallet bestand|spotbestand|stash|stueck bestand|the coins themselves|the underlying|to keep in my wallet|tokes|ungehebelt',
  ],
  ['coin', 'unleveraged|unlevered|wirklich besitzen'],
  [
    'trade',
    'active position|active trade|aktive position|aktiver trade|anlageposition|das engagement|deal|den handel|der posten|derivate position',
  ],
  [
    'trade',
    'derivative|die geschichte mit hebel|die spekulation|einzelposition|engagement|exposure|flutter|gehebelte position|gehebelter trade|handel',
  ],
  [
    'trade',
    'laufender trade|pos|posision|posten|single trade|spekulation|the deal|the flutter|the wager|ticket|traid|treid|vom handel|wager|zockerei',
  ],
  [
    'trades',
    'active positions|active trades|aktive positionen|aktive trades|deals|derivatives|engagements|exposures|perpetuals|plays|positons|posten alle',
  ],
  ['trades', 'postions|punts|setups|tradez|trads|trdaes|wagers|zocks'],
  [
    'order',
    'angebot im buch|auftrg|ausstehende auftraege|ausstehende order|conditional order|dauerauftrag beim handel|die reservierung|die vormerkung',
  ],
  [
    'order',
    'einstiegsorder|hanging order|hanging orders|im orderbuch|in der warteschlange|kaufgebot|oder book entry|on the book|orda|pending order',
  ],
  [
    'order',
    'pending orders|pre order|preorder|queued order|queued orders|reservation|reservierung|resting order|resting orders|schwebende order',
  ],
  [
    'order',
    'schwebende orders|sitting order|sitting orders|staffelorder|standing order|standing orders|the booking|the queue|the request i placed',
  ],
  [
    'order',
    'vorgemerkt|vorgemerkte order|vormerkung|vormerkungen|wartende auftraege|wartende orders|wartenden order|warteschlange|working order',
  ],
  ['order', 'working orders'],
  [
    'free',
    'ammo|auf der hohen kante|avail|availabe|bares|bares frei|cash in hand|cash left|cash on hand|feree|fluessig|fluessige mittel|fluessiges geld',
  ],
  [
    'free',
    'free dough|frei rumliegt|frei verfuegbar|freie kohle|freie mittel|idle funds|idle money|in der hinterhand|kaufkraft|kohle frei',
  ],
  [
    'free',
    'left over cash|left over money|left to invest|left to play with|left to spend|leftover cash|liquid cash|liquide|liquide mittel|liquiditaet',
  ],
  [
    'free',
    'lying free|meine reserve|money left|money on hand|nicht gebunden|nirgends drin|not invested|not tied up|offenes guthaben|reserve',
  ],
  [
    'free',
    'sitting free|sitting idle|spare funds|spendable|spending power|spielgeld uebrig|unallocated|unallocated cash|unallocated funds|ungebunden',
  ],
  [
    'free',
    'ungebundenes geld|ungebundenes kapital|ungenutzt|ungenutztes geld|ungenutztes guthaben|uninvested cash|unspent|unspent cash|unused funds',
  ],
  [
    'free',
    'unverplant|unverplantes geld|verfuegbare mittel|verfuegbarem|verfuegbarem guthaben|verfuegbares guthaben|zur hand|zur verfuegung',
  ],
  [
    'account',
    'account balance|accoutn|acount|alles beinand|balance|balence|ballance|depotstand|depotwert|ganzes depot|ganzes konto|gesamtguthaben',
  ],
  [
    'account',
    'gesamtkonto|kontostan|mein saldo|net value|overall balance|portfoliowert|portfollio|saldo|the whole book|the whole pot|total funds',
  ],
  ['account', 'total value|whole pot|zaemme'],
  [
    'proceeds',
    'auszahlung daraus|das eingenommene geld|das freigewordene|das geld dafuer|das zurueckfliessende|den betrag daraus|den gegenwert',
  ],
  [
    'proceeds',
    'den verkaufserloes|erloese|ertrag aus dem verkauf|freed up cash|freigewordenes geld|mit dem gegenwert|muenz um|procedes|proceds|proceeed',
  ],
  [
    'proceeds',
    'put it straight into|reinvest|reinvest it|reinvestiere|reinvestieren|reinvesting|resulting funds|schicht um|schichte um|schichte um in',
  ],
  [
    'proceeds',
    'schieb rueber in|takings|tausch gegen|tausche gegen|tauschen gegen|that dosh|the freed cash|the freed money|the freed up money',
  ],
  [
    'proceeds',
    'the funds from that|the lot it raises|the payout|the resulting cash|the returns from it|the takings|those funds|ummuenzen|verkaufserloes',
  ],
  [
    'proceeds',
    'wandle um in|was ich dafuer bekomme|what gets freed up|what it fetches|what it makes|what it releases|what that brings in|what that fetches',
  ],
  ['proceeds', 'what that frees up|whatever it frees up|whatever it nets|whatever it yields|whatever that gives|with that dosh'],
  ['all', 'across the board|al of|all of em|alle miteinander|alles beisammen|alles mitanand|allesamt|alli|alll|allzaemme|altogether clean'],
  [
    'all',
    'altogether close|auf einen schlag|aui|clean sweep|complete|de ganze|die ganze menge|die volle menge|durch die bank|entirely|entirety',
  ],
  [
    'all',
    'every cent|every penny|everybit|gaenzlich|ganzes|gesamtheitlich|hundertprozentig alles|in its entirety|jede einzelne|jeden einzelnen|komplet',
  ],
  [
    'all',
    'komplettpaket|lock stock and barrel|mit stumpf und stiel|ois|ollas|olle|olles|samt und sonders|samtliche|start to finish|the whole caboodle',
  ],
  ['all', 'the whole kit|the whole shebang|the works|top to bottom|voellig|vollends|volstaendig|whole stack|whole stash|wholly|zur gaenze'],
  [
    'rest',
    'all that remains|all thats left|das verbliebene|de rest|den verbleibenden|der verbleib|die reste|dn rest|everything else|everything left',
  ],
  [
    'rest',
    'left over|leftovers|remiander|residual|residue|restbestand|restliches|restmenge|restposition|restt|the balance of it|the leftovers',
  ],
  [
    'rest',
    'the other part|the remaining part|the residue|uebrige|uebriges|uebriggebliebene|unclosed part|verbleibende|verbleibenden|what remains',
  ],
  [
    'each',
    'bei jedem|ech|einzeln|einzelne|einzelnen|every one of them separately|getrennt|individually|je einzeln|jedem|jeweil|per clip|per head',
  ],
  [
    'each',
    'per level|per slice|pro kopf|pro nase|pro position|pro schritt|pro trade|pro tranche|respectively|separat|separately|split evenly',
  ],
  ['each', 'stueckweise je'],
  [
    'win',
    'die die gewinnen|die gwinner|die oben sind|die plusdinger|die positiven|die schwarzen zahlen haben|die vorne liegen|die wo im plus sind',
  ],
  [
    'win',
    'gainers|gewinnbringende|gewinnbringenden|gewinnpositionen|greens|im plus liegende|im plus stehen|im plus stehende|in the black|money makers',
  ],
  [
    'win',
    'ones ahead|ones in the black|paying off|plusgewinner|plustrades|positive ones|positive positionen|positive trades|printing|profiting ones',
  ],
  ['win', 'schwarze zahlen|sitting green|sitting in profit|the gainers|the greens|the ones paying me|the ones printing|the ones working'],
  ['win', 'the positive ones|winer|winers|wining|wins'],
  [
    'lose',
    'cooked ones|costing me money|dead weight|deep red|die bluten|die miesen dinger|die minusdinger|die negativen|die nieten|die rohrkrepierer',
  ],
  [
    'lose',
    'die sorgendinger|die unten sind|die verliera|die wo im minus sind|dragging me down|im minus liegende|im minus stehen|im minus stehende',
  ],
  [
    'lose',
    'loosers|lsoer|negative ones|negative positionen|negative trades|reds|rote zahlen|the bleeders|the duds|the laggards|the negative ones',
  ],
  [
    'lose',
    'the ones costing me|the reds|the stinkers|the unprofitable ones|unprofitable|unprofitable ones|unrentable|unter wasser|verlustreiche',
  ],
  ['lose', 'whats down'],
  [
    'oldest',
    'aelteschte|aeltsten|als erstes eroeffnet|altesten|around the longest|den fruehesten|den urspruenglichen|der allererste|dienstaelteste',
  ],
  [
    'oldest',
    'earliest|earliest one|earliest opened|earliest position|earliest trade|earlist|eldest|first opened|frueheste|fruehesten|fruehester',
  ],
  [
    'oldest',
    'held the longest|initial position|initial trade|laengst laufende|laengste offene|longest standing|most senior|odlest|oldst|opened earliest',
  ],
  [
    'oldest',
    'opened way back|senior|sitting there longest|the earliest|the eldest|the original one|urgestein|urspruenglichen|zuerst aufgemachte',
  ],
  ['oldest', 'zuerst geoeffnete'],
  [
    'newest',
    'aktuellste|aktuellster|allerletzten|als letztes eroeffnet|den allerletzten|den ich eben aufgemacht hab|freshly opened|frischester',
  ],
  [
    'newest',
    'gerade aufgemachte|gerade eben aufgemacht|gerade erst geoeffnete|grade erst eroeffnet|just entered|just opened|latets|neuestes',
  ],
  [
    'newest',
    'newest addition|newst|recently opened|shortest held|the youngest|youngest|zuletzt aufgemachte|zuletzt dazugekommen|zuletzt geoeffnet',
  ],
  ['newest', 'zuletzt geoeffnete'],
  [
    'biggest',
    'am meisten drin steckt|bigest|bigges|bulkiest|den brocken|den fettesten|den groessten brocken|den maechtigsten|dickster|die hauptposition',
  ],
  [
    'biggest',
    'fetteste|fettesten|fettester|fettste|greesste|groeschte|groessde|groesten|grosste|groste|hauptposition|huge one|largst|maechtigste',
  ],
  [
    'biggest',
    'monster position|most invested|most money in|most sizable|most sizeable|schwerste|schwersten|schwerster|the most money in|whopper',
  ],
  ['biggest', 'wo am meisten drin|wo das meiste drin'],
  [
    'smallest',
    'am wenigsten drin steckt|chlinschte|das zwergerl|den klanen|den kloanstn|den mickrigsten|den zwerg|duennste|geringste|kleenste|kleinschte',
  ],
  [
    'smallest',
    'klenste|least invested|least money in|least sized|leichteste|leichtester|mickrigste|mickrigsten|micro position|min sized|mini position',
  ],
  [
    'smallest',
    'minimale position|niedrigste position|petite one|puny one|slimmest|smalest|smllest|the least money in|the wee one|the weeniest|thinnest',
  ],
  ['smallest', 'wee one|winzigste|winzigster|wo am wenigsten drin'],
  [
    'best',
    'ahead the most|am staerksten im plus|am weitesten vorne|bescht|beschte|besst|besster|bestes|bestlaeufer|biggest gainer|bset|champion trade',
  ],
  [
    'best',
    'das zugpferd|den primus|den spitzenreiter|den staerksten|earning the most|erfolgreichste|erfolgreichsten|ertragreichste|front runner',
  ],
  [
    'best',
    'frontrunner|goldesel|greenest|highest profit|hoechste gewinn|hoechsten gewinn|leader|meiste plus|meisten gewinn|most green|most profit',
  ],
  [
    'best',
    'most up|mvp|printing hardest|printing the hardest|profitabelste|profitabelster|spitzenreiter|staerkste|staerksten|staerkster gewinner',
  ],
  ['best', 'star performer|the champ|the cream|the star|the top performer|top earner|top performer|top performing|zugpferd'],
  [
    'worst',
    'am staerksten im minus|am tiefsten im minus|am weitesten hinten|anchor|bleeding the most|bottom of the pile|bottom performer|costing me most',
  ],
  [
    'worst',
    'das schlusslicht|deepest red|den groessten flop|den groessten rohrkrepierer|den miesesten|den schwaechsten|dog of the book|groesste niete',
  ],
  [
    'worst',
    'groesste sorgenkind|groessten flop|highest loss|hoechste verlust|hoechsten verlust|laggard|meisten verlust|mieseste|miesesten|most down',
  ],
  [
    'worst',
    'most loss|most red|reddest|schlechtester|schlechtestes|schlechtste|schlimmster|schlusslicht|schwaechste|schwaechsten|sore thumb|sorgenkind',
  ],
  [
    'worst',
    'staerkster verlierer|stinker|the biggest dud|the biggest stinker|the most loss|tiefstrote|tiefstroten|uebelste|uebelsten|ugliest',
  ],
  ['worst', 'ugliest trade|worsst|wrost'],
  [
    'nostop',
    'aint got a stop|does not have a stop|doesnt have a stop|fehlt der stopp|got no stop|havent got a stop|lack a stop|lacking a stop',
  ],
  [
    'nostop',
    'lacking stop|missing stop|nackte position|nackten positionen|nostop|not protected|ohne netz|ohne sicherung|open ended|stopless|stopp fehlt',
  ],
  [
    'nostop',
    'stopplos|unabgesichert|unabgesicherte|uncovered|ungeschuetzt|ungeschuetzte|ungeschuetzten|ungesicherte|unguarded|unshielded|wide open',
  ],
  ['nostop', 'wo kein stopp ist|wo noch kein stopp'],
  ['keep', 'as is|as it is|as they are|behald|behalts|beibehalten|bhalt|bhalte|bleibt stehen|cling to|hang onto|hold|hold onto|hold them'],
  [
    'keep',
    'in frieden lassen|in ruhe lassen|keep open|keeps|kepe|kepp|la sta|lass bleim|lass es laufen|lass in ruhe|lass stehen|lasse stehen',
  ],
  [
    'keep',
    'lassen sie in ruhe|leav|leave intact|leave it open|leave open|leave standing|leave untouched|let it ride|let it sit|let it stay',
  ],
  [
    'keep',
    'let them ride|let them run|loh stoh|nicht anruehren|nicht antasten|nicht ruehren|pass over|pfoten weg von|preserve|remain|remains|retain',
  ],
  [
    'keep',
    'schone|stehen lassen|unangetastet|unangetastet lassen|unchanged|untouched|unveraendert|verschone|verschonen|weiterhalten|wie er ist',
  ],
  ['keep', 'wie es ist|wie sie ist'],
  [
    'except',
    'aside from|ausgenommen|ausserhalb von|barring|ecxept|everyone but|excepet|excepting|exclude|excluded|exept|exklusiv|exklusive|mit ausnahm',
  ],
  ['except', 'mit ausnahme|not including|omitting|outside of|sans|ussert'],
  [
    'when',
    'antippt|assoon as|at the moment|at the point|at the point where|bei beruehrung|bei bruch|bei erreichen|beim erreichen|beim erreichen von',
  ],
  [
    'when',
    'beruehrt|erreicht|hits|if and when|im falle|in dem augenblick|in dem moment wo|on condition|on hitting|on reaching|oncce|so bald|sofern',
  ],
  [
    'when',
    'soon as|the instant|touches|trifft|unter der bedingung|upon|upon hitting|upon reaching|vorausgesetzt|wann er|wann immer|whenver|whne',
  ],
  ['when', 'wie bald|wofern'],
  [
    'up',
    'boost the level|boosting|bounce to|bounces to|bricht nach oben|edge it up|elevate|elevating|geht rauf auf|herauf|hike|hike it|hiking|hinauf',
  ],
  [
    'up',
    'hoch auf|hoist|jack it up|jack up|knackt|kommt ueber|kraxelt auf|lift|lift it|liften|lifting|lifts|passes|raises|raize|rally to|ratchet up',
  ],
  [
    'up',
    'rauf auf|raufgehen auf|raufschieben|reaches up to|rebound to|recovers to|riase|scale it up to|shoots up to|spike to|surges to|tick it up',
  ],
  ['up', 'tick up|ufe|ufesetze|upward'],
  [
    'down',
    'abe|abesetze|abschmiert auf|abwaerts bewegen|bricht nach unten|bricht unter|dipping|downward|droppt auf|droppt unter|ease it down',
  ],
  [
    'down',
    'edge it down|erniedrigen|herunter|hinunter|kommt runter auf|lowers|lwoer|niedriger|niedriger setzen|obe geht auf|plunge|ratchet down',
  ],
  [
    'down',
    'retrace to|retreat to|retreats to|runterdrehen|setz herab|sink|slash down|slipping|tank to|taucht unter|tick it down|tumble|wind it back to',
  ],
  [
    'long',
    'auf anstieg|auf anstieg setzen|auf anstieg wetten|auf ausbruch nach oben|auf den anstieg|auf erholung setzen|auf hausse|auf steigende preise',
  ],
  [
    'long',
    'back it|bet on a breakout|bet on a rally|bet on a rip|bet on upside|bullisch|call direction up|call it up|catch the bounce|catch the move up',
  ],
  [
    'long',
    'catch the rally|catch the rip|catch the wave up|chase it higher|chase the breakout|erholt sich sicher|es geht ufe|expecting upside',
  ],
  [
    'long',
    'for the upside|geht durch die decke|goht ufe|gonna soar|hausse spielen|headed up|heading north|heading up|i back it|im backing',
  ],
  ['long', 'is headed north|kaufseite|kommt wieder hoch|kursgewinne erwarten|laengst|looking for upside|moon it|moonshot on|on the way up'],
  [
    'long',
    'play the upside|play upside|rakete|rally coming|richtung oben|ride higher|ride it up|ride the wave up|ride up|steigt bestimmt|to the upside',
  ],
  [
    'long',
    'uf stigend|upside bet|upside play|upward bet|wager it rises|wager on a climb|wager on upside|wette auf anstieg|will boom|will bounce',
  ],
  ['long', 'will rally|will shoot up|will soar|wird explodieren|zum mond'],
  ['short', 'absturz kommt|auf absturz setzen|auf abverkauf setzen|auf den absturz|auf einbruch setzen|auf fallende preise|auf rueckgang'],
  [
    'short',
    'auf rueckgang setzen|auf verfall|baerisch|bet on a selloff|bet on downside|bubble gonna burst|call it down|crash coming|dagegen wetten',
  ],
  [
    'short',
    'das ding kackt ab|downside bet|downside play|downward bet|es goht abe|fade the rally|fade the rip|fade the spike|faellt bestimmt',
  ],
  [
    'short',
    'for the downside|geht in den keller|gonna plummet|gonna sink|gonna tank|headed down|headed south|heading down|heading south|leer verkaufen',
  ],
  [
    'short',
    'on the way down|overpriced bet down|play downside|play the downside|richtung unten|ride down|ride it down|ride lower|schmiert ab',
  ],
  [
    'short',
    'setz dagegen|to the downside|uf sinkend|verkauf leer|verkaufsseite|wette dagegen|will collapse|will plunge|will sink|will tank|will tumble',
  ],
  ['short', 'wird abschmieren|wird crashen'],
  [
    'loss',
    'bleed|burns|can afford to lose|can stomach losing|damage of|eats|einbusse|falsch laeuft|flasche leer bei|floeten gehen|floeten geht',
  ],
  [
    'loss',
    'futsch sind|gegen mich bewegt|goes pear shaped by|goes south by|hit of|hoechstverlust|if it bleeds|if it goes south|in den miesen',
  ],
  [
    'loss',
    'in die hose geht|ins minus|kann ich verschmerzen|laeuft gegen mich|loosing|lss|maximaler verlust|moves against me|moves against me by',
  ],
  [
    'loss',
    'pain of|prepared to lose|runs against me|runs against me by|schaden von|schief geht|schief geht um|schief laeuft um|turns against me|valier',
  ],
  ['loss', 'verbrate|verkraften|verlustbetrag|verschmerzen|verzocke|wrong way by'],
  [
    'gain',
    'abwirft|ahead by|clean profit|clear profit|earnings of|earns me|ertrag|ertrag von|fuer mich laeuft|gaine|gewin|gewinnen|gewinnn|goes my way',
  ],
  [
    'gain',
    'goes my way by|in meine richtung|in meine richtung laeuft|in my favor|in my favor by|in my favour|in my favour by|in the black by|ins plus',
  ],
  [
    'gain',
    'kursgewinn|moves in my favor|moves in my favour|moves my way|moves my way by|my way by|net me|net profit|nets me|netto gewinn|once it pays',
  ],
  [
    'gain',
    'payoff of|payout of|pays me|proffit|profitieren|profiting|reibach|reingewinn|rendite|rendite von|return of|richtig laeuft|runs in my favor',
  ],
  [
    'gain',
    'runs in my favour|runs my way|schnitt machen von|to the good|ueberschuss|upside of|vorne bin|vorne liege|wenn ich vorne bin|yield of',
  ],
  ['gain', 'zu meinen gunsten|zugewinn|zuwachs|zuwachs von'],
  [
    'some',
    'a portion off|bank part|bank part of|bank some|book partial|draw down some of|lock in part|part close|partial close|partial exit',
  ],
  [
    'some',
    'partially close|partials|pocket part|pocket some|shed some|take part|take part off|teilgewinn|teilgewinn mitnehmen|teilgewinne mitnehmen',
  ],
  ['some', 'teils raus|teilverkauf|teilverkaufen|teilweise raus|was runternehmen'],
  [
    'fill',
    'abi|about to board|absolutely|absurd verrueckt|ade|adieu|aehmm|ahem|ahh|ahoi|aight|alder|allet klar|aloha|als geschenk an mich|alta',
  ],
  [
    'fill',
    'alte leier|annoying|anstaendig|anyhow|anyway|anyways|appreciate it|appreciate ya|argh|arme alte|as a matter of fact|as a treat|as it happens',
  ],
  [
    'fill',
    'as such|at any rate|at the airport|at the grocery store|at the gym|at this point|auf gut glueck|auf wiederschauen|auf wiedersehen|aufregend',
  ],
  [
    'fill',
    'autsch|away from the screen|awful|aye|aye aye|baby is crying|back to the ward|bah|basic|basically|bassd|bassd schon|basst scho|bauchgefuehl',
  ],
  [
    'fill',
    'bauchgefuehl sagt mir das|beautiful|beer money|before bed|before dinner|before dinner gets cold|before it evaporates|before it reverses',
  ],
  [
    'fill',
    'before it turns|before it vanishes|before my meeting starts|before the bell rings|before the break ends|before the meeting|beim kaffee',
  ],
  ['fill', 'bekloppt|beknackt|bequem|bescheuert|between calls|between classes|between meetings|between patients|between shifts|between us'],
  [
    'fill',
    'bevor die pause rum ist|bevor es zu spaet ist|bevor mir das wegrutscht|bhai|bidde|biddschoen|biite|biking home|bills to pay|bin am steuer',
  ],
  [
    'fill',
    'bin auf arbeit|bin auf dem heimweg|bin auf dem rad|bin auf dem sprung|bin bei der arbeit|bin gleich zuhause|bin grad im stau|bin im bus',
  ],
  [
    'fill',
    'bin im zug|bin in der bahn|bin zu muede fuer sowas|birthday treat|bite|bitte sehr|bittesehr|bittscheen|bittschoen|bless you|blimey|blinking',
  ],
  [
    'fill',
    'bloed|bloede|bloeden|bloedsinnig|bloody|bloody hell|blooming|boaa|boah|boarding my flight|bob is your uncle|bobs your uncle|bonkers',
  ],
  [
    'fill',
    'bonus ist da|bonzer|bottom line|boujee|brave|brenzlig|brilliant|brisk|briskly|brudi|bruh|brutal|bruv|btw|bye|bye bye|bye now|call it a hunch',
  ],
  [
    'fill',
    'call me crazy|call me old fashioned|calling it a day|calling it a night|can ya|captain|car repair money|careful|catch ya later|catch you',
  ],
  [
    'fill',
    'cautious|certainly|chasch|chasch du|cheerio|chefchen|chief|chill|choend sie|ciao|ciao ciao|classic|clean|clean slate|clearing the decks|cmon',
  ],
  [
    'fill',
    'coffee is getting cold|coffee money|cold|come rain or shine|comfy|cooking dinner|copy that|cosy|could ya|cozy|crack on|cracking|crap|crappy',
  ],
  [
    'fill',
    'crazy session today|crikey|crispy|cursed|cute|cya|cycling home|daft|dalli|dalli dalli|dammisch|damned|dang|dange|danke dir herzlich',
  ],
  [
    'fill',
    'danke sehr|dankscheen|dann ist ruh|darling|darn|das auto muss in die werkstatt|das essen ist fertig|das geht hin und her wie bloed',
  ],
  [
    'fill',
    'das geht mir auf die nerven|das ist mir zu bunt|das ist mir zu heikel|das ist mir zu heiss|das ist mir zu stressig|das raubt mir den schlaf',
  ],
  ['fill', 'das schulgeld ist faellig|das stresst mich|das waere nett|daumen druecken|dawg|deadass|dear madam|dear sir|definitely|deppert'],
  [
    'fill',
    'der markt ist irre heute|der markt spinnt|der steuerbescheid ist da|des is mir zu heiss|die boerse ist verrueckt|die heizung ist kaputt',
  ],
  [
    'fill',
    'die hochzeit muss bezahlt werden|die miete ist faellig|die neue kueche kommt|die waschmaschine ist hin|diggah|digger|dinner is ready',
  ],
  [
    'fill',
    'dinner money|dipping my toe in|dnake|doing my head in|done deal|doof|dope|dreadful|drecks|driving home|driving me crazy|driving me mad',
  ],
  [
    'fill',
    'driving me nuts|driving right now|drueck mir die daumen|du bist ein schatz|du bist super|du weisst schon|dufte|dumb|dumm|easy|easy peasy',
  ],
  [
    'fill',
    'ehrlich gesagt|einverstanden|either way works|eklig|elend|elendig|endlich feierabend|entschuldige|entschuldigen sie|entspannt|epic',
  ],
  [
    'fill',
    'erledige das fuer mich|erm|essen steht auf dem tisch|evenin|excellent|exciting|eyo|fab|fabulous|fair enough|fam|faule|feeling bold today',
  ],
  [
    'fill',
    'feeling brave today|feeling cautious today|feeling lazy today|feeling lucky today|feels good honestly|feels right|fei|fein|fella|fesch|ffs',
  ],
  [
    'fill',
    'fies|fingers crossed|finished mowing the yard|fire|fixe|folks|for a rainy day|for good measure|for goodness sake|for my birthday',
  ],
  [
    'fill',
    'for my holiday|for my peace of mind|for my pension|for my retirement|for peace of mind|for the holiday fund|for the holidays|for the trip',
  ],
  [
    'fill',
    'for the weekend|fortune favours the brave|fr|frankly|freaking|freche|freilich|fricking|frigging|frustrating|fuck|fuer den urlaub',
  ],
  [
    'fill',
    'fuer die kaffeekasse|fuer die miete|fuer die pension|fuer die rente|fuer die steuer|fuer die urlaubskasse|fuer die urlaubsreise',
  ],
  ['fill', 'fuer ein bierchen|fuer heute reichts|fuer mein geburtstag|fuer mein gewissen|fuer meinen seelenfrieden|fuer schlechte zeiten'],
  [
    'fill',
    'fuers wochenende|fun|funny|furchtbar|fyi|gang|garbage|gday|gday mate|ge|geez|geil|gel|gell|gelle|gemma|gemma gemma|gemuetlich|genial|gentle',
  ],
  [
    'fill',
    'genug fuer heute|genug ist genug|gern geschehen|geschwind|gier frisst hirn|gives me the jitters|glad about that|gleich im meeting|glueck auf',
  ],
  [
    'fill',
    'god bless|god willing|going to bed|golly|good afternoon|good day|good grief|good night|good old|good on ya|goodbye|goodness me|gorgeous|gosh',
  ],
  [
    'fill',
    'got a bad feeling about this|got a good feeling about this|got my bonus|got my wages|got paid today|gotcha|grabbing coffee|graesslich',
  ],
  [
    'fill',
    'grateful|greetings|griaass eich|grocery money|grossartig|grotty|grueezi|gruess gott|gruesst euch|gruetzi|gruezi|gruezi mitenand|gruselig',
  ],
  [
    'fill',
    'gschissen|gschwind|gspassig|gude|gude wie|gut feeling|gute alte|guv|haarig|hab gleich feierabend|hab grad pause|hab so ein gefuehl',
  ],
  [
    'fill',
    'habe die ehre|habedere|had enough of this|haesslich|halloe|halloechen|hammer|happy friday|happy monday|happy weekend|harter tag',
  ],
  [
    'fill',
    'hat gut gelaufen|have a great day|have a lovely weekend|have a nice day|hawedere|heading back to work|heast|heaven help me|heaven knows|heck',
  ],
  [
    'fill',
    'heftig|hehe|heikel|heiss|hell of a week|here goes nothing|herrgott|herrje|herrlich|herrschaften|herzlichen dank|heute gabs gehalt|heya',
  ],
  [
    'fill',
    'highkey|hihi|himmel|himmel hilf|hitting the hay|hiya|hmmm|hmpf|hoer mal|hoi|hoi zaeme|holiday fund|holy moly|holz klopfen|homie|hon|hopp',
  ],
  [
    'fill',
    'hopp hopp|horrible|housekeeping|how are you|how you doing|howdy|hows the craic|huch|huebsch|huere|huere guet|huh|huhu|hunch|hurra|hurray',
  ],
  [
    'fill',
    'i appreciate that|i feel sick|i have a bad feeling|i have a good feeling|i have a hunch|i know what im doing|i need peace of mind|i suppose',
  ],
  ['fill', 'i swear|i want to sleep at night|ich aerger mich|ich bin aufgeregt|ich bin bedient|ich bin begeistert|ich bin enttaeuscht'],
  [
    'fill',
    'ich bin fertig mit den nerven|ich bin gestresst|ich bin happy|ich bin heut mutig|ich bin hundemuede|ich bin in eile|ich bin kaputt',
  ],
  [
    'fill',
    'ich bin muede|ich bin neu dabei|ich bin neugierig|ich bin platt|ich bin sauer|ich bin stinksauer|ich freu mich|ich fuehl mich mutig',
  ],
  [
    'fill',
    'ich hab angst|ich hab bauchweh davon|ich hab die nase voll|ich hab die schnauze voll|ich hab ein gutes gefuehl|ich hab ein ungutes gefuehl',
  ],
  [
    'fill',
    'ich hab genug davon|ich habs eilig|ich habs satt|ich schwitze schon|ich schwoer|ich will einfach meine ruhe|im angry|im annoyed|im anxious',
  ],
  [
    'fill',
    'im at work|im beat|im bored|im chuffed|im confused|im curious|im disappointed|im done in|im driving|im ernst|im ernst jetzt|im excited',
  ],
  [
    'fill',
    'im exhausted|im feeling bold|im feeling brave|im feeling lucky|im frustrated|im furious|im gutted|im happy|im in a hurry|im in a rush',
  ],
  [
    'fill',
    'im knackered|im nervous|im on my break|im on the bus|im on the train|im scared|im shattered|im sick of it|im so stressed|im still learning',
  ],
  ['fill', 'im sweating|im terrified|im tired|im wiped|im worried|in a hurry|in a rush|in any case|in der mittagspause|in fact|in ordnung'],
  [
    'fill',
    'in the airport lounge|in the checkout line|indeed|innit|insane|inshallah|instantly|irre|irritating|its doing my nerves|ive got the jitters',
  ],
  [
    'fill',
    'ive had enough|ive had it|jawoll|jeez|jepp|jessas|jessas na|jittery|joa|job done|juhu|juicy|junge|just a gut feeling|just a hunch',
  ],
  [
    'fill',
    'just for peace of mind|just got home|just housekeeping|just to see how it feels|juten tach|kack|kacke|kaentatst|kaffee wird kalt|kalt|kay',
  ],
  [
    'fill',
    'keeps me awake|kids are screaming|kinder schreien rum|klaro|klasse|klingt gut|klingt vernuenftig|klopf auf holz|knackig|knorke|koennen sie',
  ],
  [
    'fill',
    'koennten sie|koennten sie bitte|komisch|krass|kuck ma|kuemmer dich drum|kurz und schmerzlos|kurze pause hier|laecherlich|laestig|lah',
  ],
  [
    'fill',
    'langer tag|langsam aber sicher|lazy|learning the ropes|leiwand|lickety split|lieben dank|liebling|literally|lmao|logisch|logo|lohn ist da',
  ],
  [
    'fill',
    'lord help me|lousy|love|lovely|lovely jubbly|lovely old|lowkey|lueg|lueg mal|lunch money|lustig|maam|machs gut|mad|magst|magst du|mahlzeit',
  ],
  [
    'fill',
    'mal aufraeumen hier|mal ausprobieren|mal fix|mal gucken|mal schauen|manky|many thanks|market is nuts today|meh|mein bauch sagt das',
  ],
  [
    'fill',
    'meine armen nerven|meine guete|meine liebe|meine nerven|meinetwegen|meister|mensch|mental|merci|merci dir|merci vielmal|merci vielmals',
  ],
  [
    'fill',
    'merkwuerdig|mhm|mid|mind you|mint|mir ist bange|mir ist langweilig|mir ist mulmig|mir ist schlecht davon|mir klopft das herz|mir reichts',
  ],
  [
    'fill',
    'mir reichts jetzt|mir wird das zu heiss|mistding|mm|mmm|moinsen|money in the bank|morgen allerseits|mornin|mowing the lawn|much appreciated',
  ],
  [
    'fill',
    'much obliged|muede|muss zurueck an die arbeit|mutige|my dinner is ready|my friend|my gut says so|my heart is racing|my nerves are shot',
  ],
  [
    'fill',
    'my palms are sweaty|my stomach is in knots|na wie isses|naff|namaste|narrisch|nasty|naughty|neat|nebenbei|nennt mich verrueckt',
  ],
  [
    'fill',
    'nerves are shot|nervig|nervige|nervigen|nervous|nervy|new kitchen coming|ngl|nighty night|normal|nun|nun ja|nuts|odd|odr|oehm|offen gesagt',
  ],
  [
    'fill',
    'oh mann|oh my days|oh my god|oi|oide|oje|ojemine|okey dokey|oki|okidoki|omg|on a coffee break|on my coffee break|on my lunch break',
  ],
  [
    'fill',
    'on my smoke break|on my way home|on the bus|on the highway|on the interstate|on the motorway|on the subway|on the train|on the tram',
  ],
  [
    'fill',
    'on the tube|oof|ooh|ordinary|packmas|patient|payday today|peace of mind|personally|pesky|petrol money|pfiat di|pfiat eich|pfueati|phew',
  ],
  ['fill', 'pizza money|playing it safe|plis|plz|poor old|posh|potz blitz|pretty|pretty much|pretty please|prima|pronto|proper|puh|quasi'],
  ['fill', 'quick break here|quiet afternoon|rain or shine|rechnungen zu zahlen|regular|reicht mir vollkommen|reine ordnung muss sein'],
  ['fill', 'reines bauchgefuehl|relaxed|relieved honestly|rent is due|rent money|respected sir|ridiculous|righto|ripping|roger|roger that'],
  [
    'fill',
    'rollercoaster day|rough|rough day|rubbish|ruhig|safety first|sakrisch|sali|salu|salue|salut|salutations|sat here with a cuppa|sauber',
  ],
  [
    'fill',
    'saving for a car|saving for a holiday|saving for a house|say less|scary|schauen wir mal|schaun mer mal|scheiss|scheisse|schlaf gut|schlicht',
  ],
  [
    'fill',
    'schoen vorsichtig|schoenen abend|schoenen tag|schoenes wochenende|school fees are due|schraeg|schrecklich|see ya|sehr freundlich',
  ],
  [
    'fill',
    'sehr geehrte damen und herren|sehr nett|seien sie so freundlich|seien sie so gut|seis drum|selbstverstaendlich|seltsam|seriously|serwas',
  ],
  [
    'fill',
    'sharpish|sheesh|shiny|shitty|shoot|sick|sick and tired of it|sick and tired of this|sick of looking at it|sick of staring at it|silly|simpel',
  ],
  [
    'fill',
    'simple|sitting in traffic|sitz grad beim kaffee|sitz im auto|sitz im zug|sleep easy tonight|sleepy|sleepy market today|slow day today',
  ],
  [
    'fill',
    'smashing|smooth|snappy|snug|so anyway|so eine achterbahn|so excited|so gott will|so i can relax|so i can sleep|so i sleep easy',
  ],
  [
    'fill',
    'so rasch wie moeglich|so schnell wie moeglich|soft|sonst krieg ich graue haare|sorted|sound|sounds good|sowieso|sozusagen|spannend',
  ],
  [
    'fill',
    'spatz in der hand|spitze|splendid|spooky|spring cleaning|standard|steh im stau|stepping away from the screen|stoerrische|straightaway',
  ],
  [
    'fill',
    'strange|stressful|stressig|strewth|stubborn|stuck in traffic|stupid|sup|sus|sweetheart|swift|swiftly|ta muchly|ta very much|tach|tach auch',
  ],
  [
    'fill',
    'tachchen|tagchen|tasty|tatsaechlich|tax bill arrived|tbh|terrible|teufelszeug|thank you so much|thank you very much|thanks a bunch',
  ],
  ['fill', 'thanks a ton|thanks heaps|thanks so much|thats too hot for me|the boiler packed in|the car needs fixing|the charts look wild'],
  [
    'fill',
    'the kettle is on|the market is mental|the rent is due|the washing machine broke|these swings are too much|this scares me|thrilling|tidy',
  ],
  [
    'fill',
    'tiptop|tired of babysitting it|tired of watching it|tjoa|to sleep easier|toi toi toi|too bumpy for me|too hot for me|too jumpy for me',
  ],
  [
    'fill',
    'too rich for my blood|too spicy for me|too stressed for this|too tired to babysit it|toodle oo|touch wood|treat myself|trust me|truthfully',
  ],
  [
    'fill',
    'tschau|tschues|tschuess|tschuessi|tschuldigung|tun sie mir den gefallen|twitchy|ty|uebrigens|uf wiederluege|uff|ugh|ugly|uhh|umm|unbedingt',
  ],
  [
    'fill',
    'unheimlich|ur leiwand|urgent|vacation fund|vallah|verdammte|verdammten|verflixt|verflixte|verflucht|verfluchte|vergels gott|vergelts gott',
  ],
  [
    'fill',
    'vermaledeit|verrueckt|verstehst du|verstehste|verzeihen sie|vielen lieben dank|vor dem meeting|vor dem schlafengehen|vor der pause',
  ],
  ['fill', 'vor der schicht|vorm essen|vorsichtig|wa|waere klasse|waere lieb|waere nett|waere super|waere toll|waeren sie so freundlich'],
  [
    'fill',
    'waeren sie so gut|waeren sie so nett|waerst du so lieb|wahnsinn|wahnsinnig|walking home|walking the dog|wallah|wassup|way too spicy',
  ],
  [
    'fill',
    'way too stressful|wedding to pay for|weekend money|weird|weird tape today|what a day|what a rollercoaster|what a week|what the heck|whatevs',
  ],
  [
    'fill',
    'whew|while im ahead|while we are ahead|whoa|wicked|wie geht es dir|wie gehts|wie gehts wie stehts|wild ride today|will heute ruhig schlafen',
  ],
  [
    'fill',
    'wird schon schiefgehen|wish me luck|with your permission|woah|woasst|woll|woohoo|works for me|would ya|would you mind|wow|wow cool|wretched',
  ],
  [
    'fill',
    'wtf|wuensch mir glueck|wuerde mich freuen|wuerden sie|wuerden sie bitte|wuerdest du|wuerdst|wunderbar|wurscht|ya know|ya see|yaar|yay|yea',
  ],
  [
    'fill',
    'yeah baby|yikes|yippee|yknow|yolo|you betcha|youre a star|zack|zack zack|zackig|zappelig|zickig|zu meinem geburtstag|zum ausprobieren',
  ],
  ['fill', 'zum geburtstag|zum testen|zur belohnung|zur beruhigung|zwischen den terminen'],
  // Heard in sentences of people nobody here knew.
  [
    'fill',
    'nothing adventurous|nothing fancy|nothing crazy|nothing wild|nothing big|nothing serious|nichts wildes|nix wildes|nichts besonderes|nix besonderes|nichts grosses|nix grosses|minded to|i am minded to|modest|gentle|tiny little|ueberall|everywhere|no need to get greedy|no need to be greedy|dont get greedy|bloss nicht gierig werden|delivered|hat delivered|cooked|is cooked|way too|way too hot|running way too hot|too hot|way too jumpy|jumpy|whenever no stress|no stress|kein stress|nur ganz vorsichtig|ganz vorsichtig|better|am besten gleich',
  ],
  [
    'fill',
    'haengt noch|haengt da noch|geht mir auf den keks|geht mir auf keks|geht mir auf die nerven|geht mir aufn keks|tut weh|tut mir weh|hurts|is hurting|nich lange fackeln|nicht lange fackeln|sag mal|sagt mal|i dont want it anymore|dont want it anymore|i dont need it anymore|dont need it anymore|den mag i nimmer sehen|den mag ich nicht mehr sehen|den will ich nicht mehr sehen|brauch ich nich mehr|brauch ich nicht mehr|brauch ich nimmer|brauche ich nicht mehr|mag ich nimma|mag ich nimmer|mag ich nicht mehr|ganzen kram|den ganzen kram|im grunde',
  ],
  [
    'fill',
    'du glaubst es nicht|you wont believe it|you wouldnt believe it|breathe out|breathe in|endlich|mer|noch schnell|noch kurz|bissl nervoes|nich dass der mir wegrutscht|nicht dass der mir wegrutscht|nicht dass er wegrutscht|so i dont fumble this bag|so i dont fumble it|dont fumble this bag|ive got|so we protect more of that gain|to protect more of that gain|schoen was sichern|was sichern|bisschen was sichern|hear me out|ok hear me out|id rather sleep easy tonight|id rather sleep easy|rather sleep easy|tip from a colleague|tip from a friend|sources say|word is|they say|bevors noch schlimmer wird|bevor es noch schlimmer wird|before it gets worse|before it gets any worse',
  ],
  ['buy', 'load up|load up on|haul in|snag me|grab me|bag me|hol mir rein'],
  ['do', 'cast|spawn|einziehen|trigger|triggern|ranziehen'],
  [
    'close',
    'abknipsen|knips ab|abzwacken|zwack ab|abzwicken|realise|realize|tschuess|tschuess damit|end of the line for|the end of the line for|thats it for',
  ],
  ['down', 'falls through|drops through|slips under|slips below|droppt|droppen|rutscht unter'],
  ['up', 'springt|jumps to|shoots to|hochspringt'],
  ['at', 'erreichen|erreicht hat|erreicht haben'],
  [
    'proceeds',
    'that cash|the cash from it|the cash from that|that dough|das geld davon|dem geld davon|the money from it|the money from that',
  ],
];
