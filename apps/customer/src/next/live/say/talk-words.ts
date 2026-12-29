/**
 * A sentence the way people say it, taken apart: its words in one spelling, every number as a figure with what it counts, and every name of a market.
 * Nothing is decided here. A number that can be read in two ways keeps both, and whoever uses it takes the one that fits, or asks.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import { everyday } from '../../base/command/everyday';
import { FOREIGN_WORDS } from '../../base/foreign-money';
import { plain } from '../../base/command/match';
import { plainly } from '../../base/command/numbers';
import { ONE, parse, type Amount } from './seen';

/** N a bare number, D dollars, C percent, X times (leverage), R times the risk, S a part, F other money, T a time. */
export type Unit = 'N' | 'D' | 'C' | 'X' | 'R' | 'S' | 'F' | 'T';
export interface Figure {
  readonly is: Unit;
  readonly v: Amount;
  /** Other ways to read the same words: "fifteen fifty" is 1,550 and 15.50. */
  readonly or: readonly Amount[];
}
export interface Coin {
  readonly said: string;
  readonly ms: readonly Market[];
}
export interface Taken {
  /** The words with a space around each. A figure stands there as its letter and its number ("D0"), a market as "M0". */
  readonly text: string;
  readonly figures: readonly Figure[];
  readonly coins: readonly Coin[];
  /** Names of what isn't traded here. Each stands in the text as `UNLISTED`. */
  readonly unlisted: readonly string[];
}
export const UNLISTED = 'unlisted';

/** One spelling: small letters, no apostrophes, ae for ä. */
export const flat = (w: string): string =>
  w
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’‘`´]/g, '');

const table = (t: string): ReadonlyMap<string, bigint> =>
  new Map(t.split(' ').map((x) => [x.slice(0, x.indexOf(':')), BigInt(x.slice(x.indexOf(':') + 1))]));
const EN = table(
    'zero:0 oh:0 one:1 two:2 three:3 four:4 five:5 six:6 seven:7 eight:8 nine:9 ten:10 eleven:11 twelve:12 thirteen:13 fourteen:14 fifteen:15 sixteen:16 seventeen:17 eighteen:18 nineteen:19 twenty:20 thirty:30 forty:40 fourty:40 fifty:50 sixty:60 seventy:70 eighty:80 ninety:90 fiddy:50 fitty:50',
  ),
  DE = table(
    'null:0 ein:1 eins:1 eine:1 einen:1 einem:1 zwei:2 zwo:2 drei:3 vier:4 fuenf:5 funf:5 sechs:6 sieben:7 acht:8 neun:9 zehn:10 elf:11 zwoelf:12 zwolf:12 dreizehn:13 vierzehn:14 fuenfzehn:15 funfzehn:15 sechzehn:16 siebzehn:17 achtzehn:18 neunzehn:19 zwanzig:20 dreissig:30 vierzig:40 fuenfzig:50 funfzig:50 fuffzig:50 sechzig:60 siebzig:70 achtzig:80 neunzig:90',
  ),
  /** One word for a whole amount of dollars. */
  SLANG = table(
    'heiermann:5 zwanzger:20 fuchzger:50 fuffzger:50 fuenfzger:50 hundater:100 hunner:100 hunderterl:100 hunderter:100 fuffi:50 fuffziger:50 fuenfziger:50 zwanni:20 zwanziger:20 zehner:10 tausender:1000',
  ),
  MANY = table(
    'hundred:100 hundo:100 hunni:100 hundreds:100 hunnid:100 hunned:100 hunnit:100 hundert:100 hunner:100 hunners:100 hunnis:100 hunnies:100 hundos:100 hunderter:100 tausender:1000 tausenders:1000 hunda:100 thoosand:1000 thou:1000 thousand:1000 grand:1000 k:1000 tausend:1000 mille:1000 riesen:1000 rack:1000 racks:1000 band:1000 bands:1000 thousands:1000 million:1000000 millions:1000000 millionen:1000000 mio:1000000 mil:1000000',
  );
const NINE = 'ein|zwei|drei|vier|fuenf|sechs|sieben|acht|neun';
/** "Zwoahundert", "fuchzg", "siebenavierzg": the same numbers as people say them in the south. */
const standard = (w: string): string =>
  !/zwo|zwa|fuch|fuf|zg|ssg|siebn|oans|hundat|dausend|hunderd|[nrftsw]a(?:zwanz|dreiss|vierz|fu|sech|siebz|achtz|neunz)/.test(w)
    ? w
    : w
        .replace(/^oans$/, 'eins')
        .replace(/hundat|hunderd/g, 'hundert')
        .replace(/dausend/g, 'tausend')
        .replace(/zwoelf/g, 'ZW')
        .replace(/zwoa(?:ra|r)?(?=a?[a-z]|$)|zwo|zwa(?!n)/g, 'zwei')
        .replace(/ZW/g, 'zwoelf')
        .replace(/zwei(?=(?:dreiss|vierz|fu|sech|siebz|achtz|neunz)\w*g$)/, 'zweiund')
        .replace(/(?:fuch|fuff|fuf|fuenf|funf)(?=z)/g, 'fuenf')
        .replace(/zg/g, 'zig')
        .replace(/ssg/g, 'ssig')
        .replace(/siebn/g, 'sieben')
        .replace(patterned(`(${NINE})a(?=(?:zwanzig|dreissig|vierzig|fuenfzig|sechzig|siebzig|achtzig|neunzig))`, 'g'), '$1und');
/** "Zweihundertfünfzig", "fünfundvierzigtausend": one German word. Null: it is no number. */
function german(w0: string): bigint | null {
  const w = standard(w0);
  const one = DE.get(w);
  if (one !== undefined) return one;
  const big = /^(.*?)(tausend|hundert)(?:und)?(.*)$/.exec(w);
  if (big) {
    const [, a = '', by, b = ''] = big,
      k = by === 'tausend' ? 1000n : 100n,
      x = a ? german(a) : 1n,
      y = b ? german(b) : 0n;
    return x === null || y === null || (k === 100n && x > 99n) || y >= k ? null : x * k + y;
  }
  const two = /^(ein|zwei|drei|vier|fuenf|funf|sechs|sieben|acht|neun)und(.+)$/.exec(w),
    ten = two ? DE.get(two[2]!) : undefined;
  return two && ten !== undefined && ten >= 20n && ten % 10n === 0n ? DE.get(two[1]!)! + ten : null;
}
/** "Sechsundvierzigfünfhundert" leaves out the thousand, "siebzehnfünfzig" is 1,750, "achtundvierzigfünf" is 48.5 or 48,500. */
function joined(w0: string): { v: Amount; or: Amount[] } | null {
  const w = standard(w0);
  if (w.length < 9 || german(w) !== null) return null;
  const m = /^(.*?(?:zehn|zig|elf|zwoelf))(.+)$/.exec(w),
    a = m && german(m[1]!),
    b = m && german(m[2]!);
  if (!a || !b || a >= 100n) return null;
  if (b >= 100n && b < 1000n) return { v: (a * 1000n + b) * ONE, or: [] };
  if (b >= 10n && b < 100n) return { v: (a * 100n + b) * ONE, or: [a * ONE + (b * ONE) / 100n, (a * 1000n + b * 10n) * ONE] };
  return b < 10n ? { v: a * ONE + (b * ONE) / 10n, or: [(a * 1000n + b * 100n) * ONE, (a * 10n + b) * ONE, (a * 100n + b) * ONE] } : null;
}
/** Words of the south and of quick speech, in one spelling. */
const SAID: Readonly<Record<string, string>> = Object.fromEntries(
  'changen:aendern tae:to doon:down roon:round roond:round oot:out ahm:im ahll:ill ahve:ive ahd:id gie:give gies:give naw:no aff:off fae:from dae:do gonnae:gonna haud:hold cannae:cant dinnae:dont didnae:didnt isnae:isnt goin:going ridin:riding fallin:falling comin:coming droppin:dropping risin:rising runnin:running sittin:sitting waitin:waiting lookin:looking buyin:buying sellin:selling holdin:holding goan:going losin:losing makin:making puttin:putting closin:closing shortin:shorting longin:longing climbin:climbing gettin:getting thinkin:thinking feelin:feeling hopin:hoping tryin:trying oughta:should lemma:lemme bestelln:bestellen gwinn:gewinn gwinne:gewinne foid:faellt foin:fallen foit:faellt gstiegn:gestiegen gstiegen:gestiegen gfalln:gefallen bueschen:bisschen buschen:bisschen bissal:bisschen ranholn:ranholen stoppn:stoppen lung:long lon:long lonng:long shrt:short schort:short schorte:shorte koin:coin koins:coins anderthalbtausend:1500 eineinhalbtausend:1500 zweieinhalbtausend:2500 dreieinhalbtausend:3500 viereinhalbtausend:4500 fuenfeinhalbtausend:5500 taet:wuerd taets:wuerds taetst:wuerdest taetn:wuerden adden:add geaddet:add zua:zu nei:rein eini:rein einakemma:rein aussi:raus aussa:raus auffi:rauf aufi:rauf nauf:rauf obi:runter owi:runter obigeht:runtergeht owigeht:runtergeht aufigeht:raufgeht ned:nicht nedd:nicht nich:nicht nit:nicht ni:nicht nixx:nix nixn:nix jetz:jetzt jetzad:jetzt etz:jetzt etzt:jetzt jez:jetzt itz:jetzt glei:gleich gleim:gleich sagn:sagen sogn:sagen mog:mag hob:hab hod:hat hots:hats wia:wie wennst:wenn wanns:wenns wann:wann ziagst:ziehst ziag:zieh ziagn:ziehen ziagt:zieht drah:dreh drahst:drehst drahn:drehen oida:alter oide:alte kan:kein kane:keine koan:kein koane:keine koa:kein kaane:keine ka:kein verliern:verlieren valiern:verlieren verkaffa:verkaufen kaffa:kaufen kaff:kauf verkaffst:verkaufst kaffst:kaufst meim:meinem mei:mein mein:mein meinn:meinen deim:deinem nochma:nochmal nomal:nochmal nomoi:nochmal nommal:nochmal amal:mal amoi:mal zruck:zurueck zruckkommt:zurueckkommt zruckgeht:zurueckgeht zrueck:zurueck drunt:drunter drunta:drunter druntn:drunter drobn:drueber drueba:drueber machste:machst holste:holst nimmste:nimmst kaufste:kaufst gehste:gehst verkaufste:verkaufst setzte:setzte haste:hast willste:willst kannste:kannst biste:bist siehste:siehst legste:legst packste:packst steckste:steckst stehn:stehen laufn:laufen gehn:gehen sehn:sehen mitm:mit vorm:vor ausm:aus aufm:auf überm:ueber unterm:unter fuern:fuer fuerm:fuer beim:beim fuers:fuers haeld:haelt san:sind kummt:kommt kumt:kommt kimmt:kommt geht:geht zeit:zeit wieda:wieder weida:weiter oba:aber oda:oder imma:immer tuast:tust tuats:tut tuat:tut gibst:gibst di:dich eana:ihnen eam:ihn dees:das des:das kriagt:kriegt kriag:krieg reduzier:reduzier wens:wenns wen:wenn fals:falls sobalt:sobald halbat:halb dreiviertl:dreiviertel viertl:viertel drittl:drittel haelft:haelfte haelftn:haelfte dolla:dollar dola:dollar dollor:dollar'
    .split(' ')
    .map((x) => x.split(':') as [string, string]),
);
/** Only these say that a whole sentence is spoken so. Then "no" is "noch", and "um 200" is for 200. */
const SOUTH =
  /^(?:ned|nei|zua|glei|wia|oida|koan?|kan|kane|ziagst|ziag|drah|drahst|mog|hob|hod|sagn|sogn|verliern|zwoa\w*|zwa(?:hundert|tausend)\w*|\w+a(?:vierz|fuch|dreiss|zwanz|sech|siebz|achtz|neunz)i?g\w*|fuch?z\w*|fuffzg|vierzg|dreissg|hundertfu\w+zg|amoi|amal|obi|obigeht|aussi|eini|eam|eana|zruck\w*|schwoger|de|mei|wennst|kriagt|drunt|kummt)$/;
/** "Dreifachem", "zehnfach". */
const TIMES: ReadonlyMap<string, bigint> = table(
  'einfach:1 doppelt:2 zweifach:2 zwofach:2 dreifach:3 double:2 triple:3 twofold:2 threefold:3 fourfold:4 fivefold:5 tenfold:10 twentyfold:20',
);
function fold(w: string): bigint | null {
  const x = /^(.+?)fach(?:e[rmnso]?)?$/.exec(w);
  return x ? german(x[1]!) : null;
}
const PARTS: Readonly<Record<string, readonly [bigint, bigint]>> = {
  half: [1n, 2n],
  hslf: [1n, 2n],
  hlaf: [1n, 2n],
  haf: [1n, 2n],
  hafl: [1n, 2n],
  halff: [1n, 2n],
  halb: [1n, 2n],
  halbe: [1n, 2n],
  halben: [1n, 2n],
  halber: [1n, 2n],
  halbes: [1n, 2n],
  haelfte: [1n, 2n],
  haelften: [1n, 2n],
  third: [1n, 3n],
  thirds: [1n, 3n],
  drittel: [1n, 3n],
  quarter: [1n, 4n],
  quarters: [1n, 4n],
  viertel: [1n, 4n],
  dreiviertel: [3n, 4n],
  fifth: [1n, 5n],
  fifths: [1n, 5n],
  fuenftel: [1n, 5n],
  sixth: [1n, 6n],
  sechstel: [1n, 6n],
  eighth: [1n, 8n],
  achtel: [1n, 8n],
  fourth: [1n, 4n],
  fourths: [1n, 4n],
  seventh: [1n, 7n],
  siebtel: [1n, 7n],
  ninth: [1n, 9n],
  neuntel: [1n, 9n],
  tenth: [1n, 10n],
  tenths: [1n, 10n],
  zehntel: [1n, 10n],
};

const DOLLARS =
    /^(?:\$|usd|usdc|usdt|kroeten|moneten|smackers|smackeroos|clams|bones|simoleons|dollars?|doll?ers?|dolla|dollah?s|dollarn|bucks?|bux|greenbacks|dollarz)$/,
  PERCENT = /^(?:%|percent|percents|prozent|prozente|pct|procent|prozentig\w*|perzent)$/,
  FOREIGN = patterned(
    `^(?:[€£¥₹₩₿]|(?:${FOREIGN_WORDS})s?|maeuse|muecken|tacken|flocken|piepen|oecken|oekken|ocken|stutz|fraenkli|euronen|teuro|quids|chf|pfuende?|cad|aud)$`,
    'i',
  ),
  TIMEWORD =
    /^(?:minutes?|mins?|minuten?|hours?|hrs?|stunden?|std|days?|tage?n?|weeks?|wochen?|months?|monate?n?|years?|jahre?n?|yrs?|pm|uhr|oclock|seconds?|secs?|sekunden?)$/,
  CENTS = /^(?:cents?|ct|cts|penn(?:y|ies))$/;
/** "200 euros, I mean dollars": where the words go on after what was put right. Null: nothing was. */
function inOther(words: readonly Word[], from: number, units: RegExp): number | null {
  let j = from,
    said = false;
  for (; j < words.length && j < from + 6; j++) {
    const { t } = words[j]!;
    if (
      /^(?:aeh|aehm|uh|uhm|um|er|erm|sorry|no|nein|nee|ne|quatsch|wait|warte|mean|meine|meinte|meant|actually|eigentlich|vielmehr|rather|sondern|falsch|halt)$/.test(
        t,
      )
    )
      said = true;
    else if (!/^(?:,|i|ich|not|or|oder|ach|oh|in|us)$/.test(t)) break;
  }
  return said && units.test(words[j]?.t ?? '') ? j + 1 : null;
}

/** What a number counts, where it doesn't belong to the amount before it. */
const UNITS =
  /^(?:%|percent|percents|prozent|pct|per|x|×|times|mal|er|fach|fold|r|rr|k|grand|hundred|thousand|tausend|hundert|stop|sl|leverage|hebel|long|short|target|of|in|on|coins?|shares?|bucks|dollars?|usd|below|above|under|over|away|each|drunter|drueber|days?|hours?|minutes?|tage?|stunden?)$/;

interface Word {
  readonly t: string;
  readonly raw: string;
  /** In capitals among small letters, or with its sign: then it is the name of a market. */
  readonly loud: boolean;
  /** No space stands before it: "5k", "0.5btc". */
  readonly glued: boolean;
}
interface Piece {
  readonly word?: Word;
  readonly fig?: Figure;
  readonly coin?: Coin;
}

/** Words that sound or are written like a market. `~`: also an ordinary word, so it counts only where a market has to stand. */
const ALSO: Readonly<Record<string, string>> = Object.fromEntries(
  `BTC beat c,beat koin,bittkeun,bitkeun,bittcoin,bid koin,bitte koyn,bitte coin,bid coin,bitte koin,bitte coins,bee tea sea,~koenigscoin,b t see,bitcoin,bitcoins,bitkoin,bitkoins,bitcoyn,bitcorn,bidcoin,bitcon,bitcion,bticoin,bit coin,bit coins,bit corn,bitt coin,bit con,big coin,beat coin,bitcoing,btcs,b t c,bee tee cee,~bitty,xbt,btcusd,btcusdt,bitcoinposition,bitcointrade
ETH ~heath,~ethan,etheer,eter,aeter,aether,eterr,etha,ee tee aitch,e tee h,a theory um,e theory um,etherreum,ethereum,etherium,etherum,ethirium,etherem,ethereums,etheriums,eterium,ethereon,aetherium,aether,ether,ethers,eths,eath,eath,~eat,e t h,ethusd,ethusdt,~either,ethereumposition,ethertrade,etherposition,~ethel,ethernet,etherion
SOL ~sauna,~salon a,so lanna,sollana,sollanna,soolana,solaner,~sohle,~sohlen,es oh el,s oh l,ass oh el,solana,solanas,solano,salana,solona,solanna,selana,zolana,sols,~sole,~soul,~soll,~souls,~saul,~solar,~sohl,s o l,solanaposition,~seoul,~so lana
HYPE ~highp,~high p,~hyip,~heip,~heipe,~haipp,~heib,~hybrid,hyperliquid,hype,hyper liquid,hyperliquide,hypes,hiper liquid,~hipe,~hyp,~hyper,hyper liquids,~hybe,~haip,~haipe
XRP x are pee,x are p,ex are p,ex r p,x ar p,ex arr pee,x r pee,ex ar pee,x arpee,ripple,ripples,x r p,xrps,~rippel,ex are pee,x rp,xr p
DOGE dogg coin,dogg coins,dogcoin,dog coin,dog coins,doje,~doch coin,~doch coins,coin mit dem hund,coin with the dog,~dosch,~dotsch,~dodsch,doge,hunde coin,hundecoin,hundemuenze,dogecoin,doge coin,dosch coin,doschcoin,dodsch coin,dotsch coin,dosh coin,dojo coin,docs coin,dutch coin,doj coin,dough coin,dog e coin,dogs coin,dogge coin,dodge e coin,dogecoins,doge coins,~dodge,dodge coin,dodgecoin,dog coin,dogcoin,doggy coin,doggecoin,~dogge,~doggie,dogie coin,~dogs,~doug,dotch coin,doges
LINK ~linc,~linck,~lynk,~lynck,chainlink,chain link,chainlinks,chain links,~links,~link,link coin,link coins,~lync,~linked,~ling,change link,chain linked,linkcoins
AVAX ava lansch,avalansch,ava lanche,avalanche,avalanch,avalance,a vax,av ax,avaks,avacs,avex,avacks
SUI ~suey,~sooey,~swee,~sweet,~swi,~sui,su i,~suite,s u i,~sue,~sweety,sui coin,~zui
ADA cardano,kardano,cardona,cardanos,ada coin,~ada,a d a,cartano,carda no,kadano
kPEPE coin with the frog,coin mit dem frosch,frosch coin,frog coin,froggy coin,froschcoin,pepe,pepes,pepe coin,pepecoin,~peppy,~pep,~peppe,pepe frog,~pepper coin,kpepe
BNB bee en bee,bee and bee,b and b,be and be,b en b,bnp,b n p,bienenbe,be n be,binance,binance coin,b n b,bnbs,be en be,bienbi
LTC light coins,lite coins,leit coins,leid coin,leid coins,leidcoin,leicht coin,lied coin,litecoin,lite coin,light coin,lightcoin,litecoins,litcoin,leitcoin,leit coin,l t c,little coin
ZEC zcash,z cash,zee cash,zed cash,zeck,zet cash,zee cash,z e c,~zack,~zeck,zets cash
NEAR near protocol,~near,~nier,~nir,~nia,~neer,~nea
TRUMP trump coin,trumpcoin,~trump,trumps coin,official trump
FARTCOIN fart coin,fartcoins,~fart,fahrtcoin,fahrt coin,fard coin,fardcoin,~fahrt,fart coins,part coin,fort coin,fat coin
kSHIB shib,shiba,shiba inu,shibs,shib coin
kBONK bonk,~bonks
kFLOKI floki
WIF dogwifhat,dog wif hat,~wif,dog with hat
TAO bittensor,~tao
TRX tron
DOT polkadot,polka dot,~dot
UNI uniswap,uni swap,~uni
XLM stellar,stellar lumens
HBAR hedera
ATOM cosmos,~atom
BCH bitcoin cash
ETC ethereum classic,ether classic
BSV bitcoin sv,bitcoin satoshi vision,bsv
BTG bitcoin gold,btg
NVDA n widia,en widia,envidea,nvidia,nvidea,nvidias,envidia,n vidia,en vidia,~in video,~n video,invidia,~nividia,nvidia stock,~en video,navidia
TSLA tesla,teslas,tessla,tessler,tesler,~tester,test la,tesla stock
AAPL apple,apples,apple stock,appel,~apfel,appl
GOOGL google,googles,alphabet,gogle,goggle,googel,google stock,goog
META facebook,~meta
MSFT microsoft,micro soft
AMZN amazon,amazons
COIN coinbase,coin base,coinbases,~koinbase,coinbase stock,~coin,con base
PLTR palantir,palantier,palentir,pallantir,palantirs,palan tier,palan tir,pal antir,volunteer,palantia,plantir
MSTR microstrategy,micro strategy,~strategy,~strategie,mikrostrategy,mikro strategy,strategy stock
HOOD ~hood
AMD ~amd,a m d
INTC intel
NFLX netflix
GOLD ~glod,~golf,~gould,gold,golds,~goal,~golden,xau
SILVER silver,silber,~sliver,~silva,xag
CL oil,oel,us oil,usoil,crude,crude oil,wti,west texas,american oil,us oel,us crude,rohoel,amerikanisches oel,oel aus amerika,texas oil,light crude
BRENTOIL brennt oel,brennt,brent,brent oil,brent crude,brentoil,brent oel,~brand oil,brent crude oil,~brend,north sea oil,nordsee oel,~brand oel,brentoel
SP500 es und pe,es n pe,es und p,s&p,s & p,s&p 500,s & p 500,s and p,s and p 500,s und p,s und p 500,s p 500,snp,snp 500,sp500,spy,s&p500,standard and poors,standard and poor,standard and poors 500,es futures,s n p,s n p 500,s and p five hundred,s&p five hundred,sundp,us 500,s and p500,sandp,sandp 500
XYZ100 nas duck,nasduck,nastech,nas tech,nastek,nas tack,nas dag,nasdaq,nasdaq 100,nas100,nas 100,ndx,qqq,nas daq,nasdack,nasdac,nazdaq,nas dack,nasdaq100,nasdaq one hundred,~nq,us tech,tech index,nas deck,nasdeck,nestec
NATGAS natural gas,nat gas,natgas,erdgas,naturgas,~gas,natty gas,natural gases,~natty
COPPER copper,kupfer
PLATINUM platinum,platin
JP225 nikkei
EUR euro dollar,eurusd
GBP pound dollar,cable,gbpusd
JPY dollar yen,usdjpy
SPX ~spx,spx6900,spx 6900,s p x`
    .split('\n')
    .flatMap((x) => {
      const at = x.indexOf(' ');
      return x
        .slice(at + 1)
        .split(',')
        .map((n) => [n.replace('~', '').replaceAll(' ', ''), (n.startsWith('~') ? '~' : '') + x.slice(0, at)]);
    }),
);
/** How many words the longest of those names has. */
const LONGEST = 5;
const TWICE: Readonly<Record<string, readonly string[]>> = {
  // Two things people call SPX. A price beside it tells which, or it is asked.
  spx: ['SP500', 'SPX'],
};

export interface Shelf {
  readonly by: ReadonlyMap<string, readonly Market[]>;
  /** Names long enough that one wrong letter still tells which. */
  readonly long: readonly (readonly [string, readonly Market[]])[];
}
const shelves = new WeakMap<readonly Market[], Shelf>();
const tight = (x: string): string => flat(x).replace(/[^\p{L}\p{N}&]+/gu, '');
export function shelfOf(all: readonly Market[]): Shelf {
  let s = shelves.get(all);
  if (s) return s;
  const by = new Map<string, Market[]>(),
    bases = new Map<string, Market[]>();
  for (const m of all) bases.set(m.base, [...(bases.get(m.base) ?? []), m]);
  const put = (k: string, ms: readonly Market[]): void => {
    if (k && !by.has(k)) by.set(k, [...ms]);
  };
  for (const [base, ms] of bases) {
    put(tight(base), ms);
    if (/^k[A-Z]/.test(base)) put(tight(base.slice(1)), ms);
  }
  for (const m of all) {
    by.set(tight(m.id), [m]);
    if (m.name) put(tight(m.name), bases.get(m.base)!);
  }
  for (const [n, at] of Object.entries(ALSO)) {
    const ms = bases.get(at.replace('~', ''));
    if (ms) by.set(n, ms);
    // A name everybody knows, of something that isn't traded here: "ethereum classic" is no Ethereum.
    else if (!at.startsWith('~') && !by.has(n)) by.set(n, []);
  }
  for (const [n, list] of Object.entries(TWICE)) {
    const ms = list.flatMap((b) => bases.get(b) ?? []);
    if (ms.length) by.set(n, ms);
  }
  s = { by, long: [...by].filter(([k]) => k.length > 4 && by.get(k)!.length > 0 && !ALSO[k]?.startsWith('~') && /^\p{L}+$/u.test(k)) };
  shelves.set(all, s);
  return s;
}
function slip(a: string, b: string): boolean {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return (
    a.slice(i + 1) === b.slice(i) ||
    a.slice(i) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}
/** One wrong letter in a longer name, where no other market is as near. */
export function nearly(w: string, shelf: Shelf): readonly Market[] | null {
  if (w.length < 5) return null;
  const hits = shelf.long.filter(([k]) => Math.abs(k.length - w.length) <= 1 && k[0] === w[0] && slip(k, w)).map(([, ms]) => ms);
  return new Set(hits.map((x) => x[0]!.base)).size === 1 ? hits[0]! : null;
}

const FRACTIONS: Readonly<Record<string, string>> = {
  '1/2': 'half',
  '1/3': 'a third',
  '2/3': 'two thirds',
  '1/4': 'a quarter',
  '3/4': 'three quarters',
  '1/5': 'a fifth',
  '1/8': 'an eighth',
  '1/10': 'a tenth',
};
function wordsOf(raw: string): Word[] {
  const line = raw
      .normalize('NFC')
      .replace(/[\u200b-\u200f]|\ufe0f|\u20e3|\p{Extended_Pictographic}(?<![\d#*©®])/gu, ' ')
      .replace(/(?<=\d)['’](?=\d{3})/g, '')
      // "BTC-USDC", "btc/usd": which coin, and never dollars.
      .replace(/(?<![\p{L}\d])(\p{L}[\p{L}\d]{1,9})[-/](?:usdt?|usd-perp)(?![\p{L}\d])/giu, '$1')
      .replace(/(?<![\p{L}\d:])(\p{L}[\p{L}\d]{1,9})[-/](usdc|perp)(?![\p{L}\d])/giu, '$1$2')
      // "Sechzehn, sechzehn Dollar", "thirteen, one three": the same number once more, to be understood.
      .replace(
        /(?<!\p{L})((?:thir|four|fif|six|seven|eigh|nine)teen|(?:drei|vier|fünf|fuenf|sech|sieb|acht|neun)zehn)[, ]+\1(?!\p{L})/giu,
        '$1',
      )
      .replace(
        /(?<!\p{L})(thir|four|fif|six|seven|eigh|nine)teen[, ]+one[, ]+(three|four|five|six|seven|eight|nine)(?!\p{L})/giu,
        (hit: string, a: string, b: string) => (b.slice(0, 2).toLowerCase() === a.slice(0, 2).toLowerCase() ? `${a}teen` : hit),
      )
      // "5½ cents", "sl8%", "half a per cent", "a hundredth of a bitcoin", "anderthalbtausend", "eineinviertel".
      .replace(/(\d)½/g, '$1.5')
      .replace(/(\d)¼/g, '$1.25')
      .replace(/(\d)¾/g, '$1.75')
      .replace(/½/g, '0.5')
      .replace(/(?<![\p{L}\d])(sl|tp|stopp?|target|ziel)(\d)/giu, '$1 $2')
      .replace(/(?<!\p{L})half (?:of )?(?:an? |one )(?:percent|per cent)(?!\p{L})/giu, '0.5%')
      .replace(/(?<!\p{L})(?:an? |ein(?:em|en)? )?(?:quarter of an? (?:percent|per cent)|viertel ?prozent)(?!\p{L})/giu, '0.25%')
      .replace(/(?<!\p{L})(?:three quarters of an? (?:percent|per cent)|drei ?viertel ?prozent)(?!\p{L})/giu, '0.75%')
      .replace(/(?<!\p{L})(?:an?|one) (?:percent|per cent) and a half(?!\p{L})/giu, '1.5%')
      .replace(
        /(?<!\p{L})(?:an? |one |ein(?:en)? )?(?:(hundredth|hundertstel)|(?:thousandth|tausendstel))(?: of (?:an? |one )?)?(?!\p{L})/giu,
        (_x, h?: string) => (h ? '0.01 ' : '0.001 '),
      )
      .replace(/(?<!\p{L})(?:anderthalb|eineinhalb|einundeinhalb) ?tausend(?!\p{L})/giu, '1500')
      .replace(/(?<!\p{L})(\p{L}{3,}einhalb)(tausend|hundert)(?!\p{L})/giu, '$1 $2')
      .replace(/(?<!\p{L})(grand|thousand|hundred)['’]s(?= worth)/giu, '$1')
      .replace(/(?<!\p{L})(?:eineinviertel|einundeinviertel)(?!\p{L})/giu, '1.25')
      .replace(/(?<!\p{L})(?:einundeindreiviertel|eindreiviertel|eineindreiviertel)(?!\p{L})/giu, '1.75')
      .replace(/(?<!\p{L})(drei ?viertel|(?:zwei )?drittel|viertel)n(?!\p{L})/giu, '$1')
      .replace(
        /(?<!\p{L})(thousand|hundred|tausend|hundert) (and|und) (one|eine[nr]?|eins)(?= (?:for|on|at|in|für|fuer|auf|bei) )/giu,
        '$1, $2 $3',
      )
      // "Doppelt so weit wie der Stopp", "twice the sum at risk".
      .replace(
        /(?<!\p{L})(?:(doppelt|zweimal|twice)|(?:dreimal|dreifach|three times)) (?:(?:so (?:weit|hoch|viel|groß|gross)|as (?:far|much|big|high))(?: weg)? (?:wie|as) (?:der|das|mein|the|my) (?:stopp?|risiko|risk)|(?:the|my) (?:sum|amount|money) at risk|the stop distance)(?!\p{L})/giu,
        (_x, two?: string) => (two ? '2r' : '3r'),
      )
      // "A couple hundred", "x3", "a 500er", "twice the leverage".
      .replace(/(?<![\p{L}\d])(?:an? |ein |nen )?couple(?: of)? (?=(?:hundred|thousand|grand)(?!\p{L}))/giu, 'two ')
      .replace(/(?<![\p{L}\d.,])a hundred and a half(?!\p{L})/giu, '150')
      .replace(/(?<![\p{L}\d.,])x(\d{1,3})(?![\p{L}\d.,%])/giu, '$1x')
      // "Long bitcoin tree x", heard for "three x".
      .replace(/(?<![\p{L}\d.,])(?:tree|free) ?x(?![\p{L}\d])/giu, '3x')
      .replace(/(?<![\p{L}\d.,])([1-9]\d{2,4})er(?!\p{L})/giu, '$1')
      .replace(
        /(?<!\p{L})(?:(double|twice|two times|doppelte[mnr]?|zweifache[mnr]?)|(triple|treble|three times|dreifache[mnr]?)|(quadruple|four times|vierfache[mnr]?)) (?:the )?(leverage|hebel)(?!\p{L})/giu,
        (x, two: string | undefined, three: string | undefined, _four: string | undefined, what: string) =>
          /^(?:double|triple|treble|quadruple) the /i.test(x) ? x : `${two ? 2 : three ? 3 : 4}x ${what}`,
      )
      .replace(/(?<!\p{L})(twice|doubly|double|triple|triply|three times) (?:geared|leveraged)(?!\p{L})/giu, (_x, n: string) =>
        /^t[hr]/i.test(n) ? '3x leverage' : '2x leverage',
      )
      .replace(/(?<!\p{L})(double|triple|treble) it with leverage(?!\p{L})/giu, (_x, n: string) =>
        /^d/i.test(n) ? '2x leverage' : '3x leverage',
      )
      .replace(
        /(?<=\dx (?:leverage|hebel),? (?:no|nah|nope|sorry|actually|wait|nein|nee|ne|doch),? (?:make it |lieber )?)(triple|treble|dreifach|double|doppelt)(?!\p{L})/giu,
        (n: string) => (/^t|^dr/i.test(n) ? '3x' : '2x'),
      )
      // "D'Gewinner": the article.
      .replace(/(?<![\p{L}\d])[dD]['’](?=\p{L}{3})/gu, 'die ')
      // "2:1 leverage", "Hebel 10:1", and "15:30" on the clock.
      .replace(/(\d+)\s?:\s?1(?=\s+(?:leverage|hebel|lev|margin)\b)/gi, '$1x')
      .replace(/(?<=\b(?:leverage|hebel|lev)(?: of| von| at| mit)?\s)(\d+)\s?:\s?1\b/gi, '$1x')
      .replace(/(?<![\d.,:$])[012]?\d:[0-5]\d(?![\d:])/g, ' 1 oclock ')
      // "S und P fünfhundert", "M S T R".
      .replace(/(?<![\p{L}\d])s\s?(?:und|and|&|n|'n')\s?p(?:\s?(?:500|fünfhundert|fuenfhundert|five hundred))?(?![\p{L}\d])/giu, 'sp500')
      .replace(/(?<![\p{L}\d.])(?:\p{Lu} ){2,4}\p{Lu}(?![\p{L}\d])/gu, (x) => x.replaceAll(' ', ''))
      // "Das Dreifache vom Risiko".
      .replace(
        /(?<!\p{L})(?:(?:das|the|als) )?(doppelte|zweifache|dreifache|vierfache|fünffache|fuenffache)[ns]? (?:vom|von|des|meines|of)(?: (?:my|the|meinem|dem))? (?:risikos?|risk|stopp?s?|einsatz(?:es)?)(?!\p{L})/giu,
        (_x, n: string) => `${{ d: n.toLowerCase().startsWith('do') ? 2 : 3, z: 2, v: 4, f: 5 }[n[0]!.toLowerCase()] ?? 2}r`,
      )
      // "Two hundred on both, fifty fifty": the same for each, and no 5,050.
      .replace(
        /(?<![\p{L}\d.,])(?:fifty[- ]fifty|50 ?[-/:] ?50|50 50|fünfzig[- ]fünfzig|halbe[- ]halbe|half and half)(?![\p{L}\d])/giu,
        'evenly',
      )
      // "Stop bei 3 700", and "bei 8 50" for something that costs as much.
      .replace(
        /(?<=(?:^|\s)(?:at|bei|auf|unter|über|ueber|under|below|above|over|to|um|stopp?|target|ziel|limit|between|zwischen|say|sagen wir|is|ist|here is)\s)([1-9]\d{0,2}) (\d{3})(?!\d|[.,]\d|\w)(?! ?(?:dollars?|bucks|\$|usd|€|euro|%|percent|prozent|x\b))/giu,
        '$1$2',
      )
      .replace(
        /(?<=\s(?:bei|at)\s)([1-9]\d?) (\d0|\d5)(?![\d.,]|\w)(?! ?(?:dollars?|bucks|\$|usd|€|euro|%|percent|prozent|x\b|\p{L}))/giu,
        '$1.$2',
      )
      // "Leverage tree", "put stock at 1500", "tape profit", "bye 100 dollars of eth", "sell too sol".
      .replace(/(?<=(?:^|\s)(?:leverage|hebel)(?: to| of| auf)? )(?:tree|free)(?!\p{L})/giu, '3')
      .replace(/(?<=(?:^|\s)(?:put|set|move|my|a|the) )(?:stock|stomp|shop|stuff)(?= (?:loss )?(?:at|to)\s+\$?\d)/giu, 'stop')
      .replace(/(?<!\p{L})tape profits?(?!\p{L})/giu, 'take profit')
      .replace(
        /(?<=^\s*(?:please |ok |okay |just )?)bye(?= (?:an? |some |me |\$?\d|(?:one|two|three|five|ten|twenty|fifty|a hundred|hundred)\s))/giu,
        'buy',
      )
      .replace(/(?<=(?:^|\s)(?:sell|short|long) )(?:too|to)(?= (?:sol|solana|eth|ether|hype|link|btc|bitcoins?)(?!\p{L}))/giu, 'two')
      .replace(/(?<=(?:^|\s)(?:buy|sell|long|short) )won(?= (?:sol|solana|eth|ether|ethereum|hype|link|btc|bitcoin)(?!\p{L}))/giu, 'one')
      // "2 to 1 reward risk", "3:1 crv".
      .replace(
        /(?<![\p{L}\d.,])(?:(?:with|at|mit|a|an|einem?) )*(\d(?:\.\d)?|two|three|four|zwei|drei) ?(?:to|zu|:) ?(?:1|one|eins) (?:reward(?:[- /]*(?:to|and|zu)?[- /]*risk)?|risk(?:[- /]*(?:to|zu)?[- /]*reward)|rr|r\/r|crv|chance[- ]?risiko\w*(?:[- ]verh\S*)?)(?: ratio)?(?![\p{L}\d])/giu,
        (_x, n: string) => ` target ${{ two: '2', zwei: '2', three: '3', drei: '3', four: '4' }[n.toLowerCase()] ?? n}r `,
      )
      .replace(
        /(?<![\p{L}\d.,])(?:(?:with|at|mit|a|an|einem?) )*(?:risk ?(?:[-/]|to|zu)? ?reward|rr|r\/r|crv|chance[- ]?risiko\w*(?:[- ]verh\S*)?)(?: (?:ratio|of|von|at|is))* (?:1|one|eins) ?(?:to|zu|:) ?(\d(?:\.\d)?|two|three|four|zwei|drei)(?![\p{L}\d.])/giu,
        (_x, n: string) => ` target ${{ two: '2', zwei: '2', three: '3', drei: '3', four: '4' }[n.toLowerCase()] ?? n}r `,
      )
      // "An ounce of gold", "eine Tesla Aktie".
      .replace(
        /(?<=(?:^|\s)(?:buy|long|short|get|get me|grab|kauf|kaufe|hol|and|und|sell) )(?:an?|eine?|ne|nen) (?=(?:ounce|oz|share|barrel|unit|unze|aktie|fass) (?:(?:of|von) )?\p{L})/giu,
        'one ',
      )
      .replace(
        /(?<=(?:^|\s)(?:buy|long|short|get|get me|grab|kauf|kaufe|hol|and|und|sell) )(?:an?|eine?|ne|nen) (?=\p{L}+ (?:share|aktie)(?!\p{L}))/giu,
        'one ',
      )
      // "At 10 to 1", "lev10", "l10".
      .replace(
        /(?<=(?:^|\s)(?:at|with|geared|leveraged|mit|on)\s)(\d{1,3}|two|three|four|five|ten|twenty) (?:to|zu) (?:1|one|eins)(?! ?(?:reward|risk|rr|risiko|chance|ratio|payoff|\d))(?![\p{L}\d])/giu,
        '$1x',
      )
      .replace(/(?<=\s)(?:lev|l|hebel)(\d{1,3})(?=\s|$)/giu, '$1x')
      // "1/2 eth", "3/4 of my sol", "2 1/2", "2k5", "50k sats".
      .replace(/(?<=(?:^|\s)\d{1,4}) 1\/(2|4)(?![\d/.,]*\d)/g, (_x, n: string) => (n === '2' ? '.5' : '.25'))
      .replace(
        /(?<![\d/.,$])([123])\/(2|3|4|5|8|10)(?!\d|[/.,]\d|\s*(?:sl|tp|stop|target))/g,
        (x, a: string, b: string) => FRACTIONS[`${a}/${b}`] ?? x,
      )
      .replace(/(?<![\p{L}\d.,])(\d{1,3})k(\d)(?![\p{L}\d.,])/giu, '$1.$2k')
      .replace(
        /(?<![\p{L}\d.,])(\d{1,9})\s?(k|thousand|tausend|m|mio|million|millionen)?\s?(?:sats?|satoshis?)(?!\p{L})(?: (?:of|worth of|in) (?:btc|bitcoin))?/giu,
        (_x, n: string, by?: string) => {
          const all = String(BigInt(n) * (!by ? 1n : /^(?:k|t)/i.test(by) ? 1000n : 1_000_000n)).padStart(9, '0');
          return `${all.slice(0, -8)}.${all.slice(-8)} btc`;
        },
      )
      // "Two stacks on btc", "half a stack", "5 large", "two bills on eth", "a benjamin", "a c-note", "46 und halb".
      .replace(
        /(?<=(?:^|\s)(?:an?|one|two|three|four|five|six|ten|\d{1,2})\s)(?:stacks?|large)(?=\s(?:on|onto|into|in|behind|long|short|at)\s)/giu,
        'grand',
      )
      .replace(
        /(?<=(?:^|\s)(?:one|two|three|four|five|six|seven|eight|nine|a couple(?: of)?|\d)\s)(?:bills|benjamins|benjis|c[- ]?notes)(?=\s(?:on|onto|into|in|behind|long|short|at)\s)/giu,
        'hundred dollars',
      )
      .replace(/(?<![\p{L}\d])(an?|one|einen?|nen) (?:benjamin|benji|c[- ]?note)(?![\p{L}\d])/giu, '100 dollars')
      .replace(
        /(?<=(?:^|\s)\d{1,3}) und (?:ein(?:en?)? )?halb(?:e[rns]?)?(?=\s*(?:$|[,.](?:\s|$)|(?:prozent|tausend|bei|auf|für|fuer|und|bitte)(?!\p{L})))/giu,
        '.5',
      )
      // "Sl/tp 1490/1720".
      .replace(
        /(?<![\p{L}\d])(sl|stopp?|stop ?loss|tp|target|ziel|take ?profit)\s*(?:[/&+]|and|und)\s*(tp|target|ziel|take ?profit|sl|stopp?|stop ?loss)(\s+(?:at|bei|auf|to|of|=|:))?\s*:?\s*(\$?\d[\d.,]*k?)\s*(?:[/&+|,]|and|und)?\s+?(?=\$?\d)|(?<![\p{L}\d])(sl|stopp?|tp|target|ziel)\s*[/&+]\s*(tp|target|ziel|sl|stopp?)(?:\s+(?:at|bei|auf|to))?\s*:?\s*(\$?\d[\d.,]*k?)\s*\/\s*(?=\$?\d)/giu,
        (_x, a?: string, b?: string, _w?: string, n?: string, c?: string, e?: string, k?: string) =>
          `${(a ?? c)!} ${(n ?? k)!} ${(b ?? e)!} `,
      )
      // "Sol s 100 x5", "btc l 200", "s sol 100".
      .replace(/(?<=^\s*[$#]?\p{L}{2,9}) (s|l)(?= [$]?\d)/iu, (_x, w: string) => (w.toLowerCase() === 's' ? ' short' : ' long'))
      .replace(/^\s*(s|l) (?=[$#]?\p{L}{2,9} [$]?\d)/iu, (_x, w: string) => (w.toLowerCase() === 's' ? 'short ' : 'long '))
      .replace(/(?<=^\s*[$#]?\p{L}{2,9} [$]?\d+) (s|l)(?=\s|$)/iu, (_x, w: string) => (w.toLowerCase() === 's' ? ' short' : ' long'))
      // "I want to go shor… long": a word that was broken off.
      .replace(/(?<=^|\s)(?:sh?|sho|shor|lo?|lon)(?:…|\.{2,}|-|–)\s+(?=(?:long|short)(?!\p{L}))/giu, '')
      // "Die btc order auf 47k moven".
      .replace(/(?<![\p{L}])(?:ge)?mov(?:en|e?t)(?!\p{L})/giu, 'verschieben')
      // "Dreh den Hype um".
      .replace(/(?<=(?:^|\s)dreh(?:e|en)? (?:(?:mal|bitte|mir) )*(?:den|die|das|mein\w*) )hype(?!\p{L})/giu, 'hyperliquid')
      // "Long eighth 200": the way eth is heard.
      .replace(/(?<=\b(?:long|short|buy|sell|close|on|into|my|flip) )eighth\b(?! (?:of|a|the|my)\b)/giu, 'eth')
      // "Short the euro with 100": against the dollar, and no hundred euros.
      .replace(
        /(?<![\p{L}\d])(short|shorte|long|longe)( the| den)? euro(?=\s+(?:with|mit|for|für|fuer|against|gegen|at|bei|stop|\d)|\s*,\s*\d|\s*[.!]?\s*$)/giu,
        '$1 eur usd',
      )
      // "Long sold 100", heard for "sol".
      .replace(
        /(?<=^\s*(?:please |bitte |ok |okay |so )?(?:buy|long|short|kauf|shorte) )sold(?= (?:for|with|at|mit|für|fuer|bei|stop|\$?\d|hundred|fifty|twenty|a hundred|hundert))/giu,
        'sol',
      )
      // "Auf 46 5", at the end of it: 46.5.
      .replace(/(?<=\s(?:auf|to|at|bei)\s)([1-9]\d) ([1-9])(?=\s*$|[,.](?:\s|$)|\s(?:and|und|please|bitte)(?!\p{L}))/giu, '$1.$2')
      // "1 500" and "49 312" with a space for the thousands.
      .replace(/(?<![\d.,])([1-9]\d{0,2}) (\d{3})(?!\d|[.,]\d|\w)/g, (x, a: string, b: string) => (b === '000' ? a + b : x)),
    mixed = /\p{Ll}{2}/u.test(line),
    out: Word[] = [];
  const re =
    /[$€£¥]|\d{2,}(?=,\d{4,}(?![\d.,]))|\d[\d.,]*\d|\d|(?<![\d\p{L}])[.,]\d+|\p{L}[\p{L}\p{N}]*(?:['’‘`]\p{L}+)*['’]?|[%×&]|[,;.!?…:()/@+=–—-]/gu;
  let end = -1;
  const push = (t: string, raw1: string, loud = false, glued = false): void => void out.push({ t, raw: raw1, loud, glued });
  for (const m of line.matchAll(re)) {
    const raw1 = m[0],
      at = m.index,
      glued = at === end,
      before = line[at - 1] ?? ' ',
      after = line[at + raw1.length] ?? ' ';
    end = at + raw1.length;
    if (/^[-–—]$/.test(raw1)) {
      // "-5" is below zero, "45-46" goes from one to the other, "twenty-five" is two words, and between words it is a pause.
      if (/\d/.test(after) || (after === '$' && /\d/.test(line[at + 2] ?? ''))) push(/\d/.test(before) ? '..' : 'minus', raw1);
      else if (/\s/.test(before) || /\s/.test(after)) push(',', raw1);
      continue;
    }
    if (/^[()…:;–—]$/.test(raw1)) {
      push(raw1 === ';' || raw1 === '…' ? '.' : ',', raw1);
      continue;
    }
    if (raw1 === '@') {
      push('at', raw1);
      continue;
    }
    if (raw1 === '=' || raw1 === '+') {
      if (raw1 === '+' && !/\d/.test(after)) push('and', raw1);
      continue;
    }
    const letters = raw1.replace(/[^\p{L}\p{N}]/gu, '');
    push(
      flat(raw1),
      raw1,
      /^\p{L}/u.test(raw1) &&
        (before === '$' || (mixed && letters.length > 1 && letters === letters.toUpperCase() && /\p{Lu}/u.test(letters))),
      glued,
    );
  }
  const south =
    out.filter((w) => SOUTH.test(w.t)).length >
    (out.some((w) => /^(?:ned|nei|zua|oida|glei|wia|mog|drah|ziagst|zwoa\w*|fuchz\w*|\w+avierzi?g\w*)$/.test(w.t)) ? 0 : 1);
  for (let i = 0; i < out.length; i++) {
    const w = out[i]!,
      t =
        w.loud || !/^\p{L}/u.test(w.raw)
          ? w.t
          : south && w.t === 'no'
            ? 'noch'
            : south && w.t === 'de'
              ? 'die'
              : south &&
                  w.t === 'um' &&
                  /^(?:an?|en|nen|ein(?:en)?|\d.*)$|hundert|tausend|zi?g$|zehn|^(?:zwoa?|drei|vier|fuenf)$/.test(out[i + 1]?.t ?? '')
                ? 'fuer'
                : (SAID[w.t] ?? w.t);
    if (t !== w.t) out[i] = { ...w, t };
  }
  // "$ETH" is a name with its sign, and no dollars. "15 $ ETH" is fifteen of them.
  return out.filter((w, i) => !(w.raw === '$' && out[i + 1]?.loud && out[i + 1]!.glued));
}

const SUFFIX: Readonly<Record<string, string>> = {
  k: 'k',
  m: 'million',
  mio: 'million',
  mil: 'million',
  x: 'x',
  r: 'r',
  rr: 'r',
  er: 'er',
  fach: 'x',
  ct: 'cents',
  c: 'cents',
};
/** Digits with what hangs on them: "5k", "10x", "0.5btc", "15min". */
/** Words a trade hangs on, by their length. */
const MEANT: ReadonlyMap<number, readonly string[]> = new Map(
  [4, 5, 6, 7, 8, 9, 10].map((n) => [
    n,
    'long short close closed stop stopp target cancel leverage dollar dollars percent prozent verkauf verkaufe verkaufen schliesse schliess schliessen kauf kaufe kaufen hebel profit order limit with sell worth alles everything haelfte position trade bitte please'
      .split(' ')
      .filter((w) => w.length === n),
  ]),
);
/** "Clsoe", "lnog", "stpo", "verkaf": one slip of the fingers away from a word a trade hangs on, and no word of its own. */
export function mended(w: string): string | null {
  if (w.length < 4 || OWN_WORDS.test(w) || KNOWN_WORDS.has(w) || everyday(w) || !/^[a-z]+$/.test(w) || MEANT.get(w.length)?.includes(w))
    return null;
  const letters = (x: string): string => [...x].sort().join(''),
    hits = [w.length - 1, w.length, w.length + 1].flatMap((n) =>
      (MEANT.get(n) ?? []).filter(
        (k) =>
          slip(k, w) &&
          // Two that changed places, one typed twice, or one left out. Another letter instead soon makes a word of its own: "chose", "older".
          (n === w.length
            ? letters(k) === letters(w)
            : k[0] === w[0] && (n > w.length || w.replace(/(.)\1/g, '$1') === k.replace(/(.)\1/g, '$1'))),
      ),
    );
  return new Set(hits).size === 1 ? hits[0]! : null;
}
/** One letter short of a word a trade hangs on, and words themselves. */
const OWN_WORDS =
  /^(?:alle|oder|shot|sort|wort|hebe|bite|lose|hort|halt|haft|treu|rade|wit|wth|sold|tell|kauz|laut|zahl|lime|limi|post|positio)$/;
function split(words: readonly Word[], known: (w: string) => boolean): Word[] {
  const out: Word[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!,
      next = words[i + 1];
    out.push(w);
    if (!/^[.,]?\d/.test(w.raw) || !next || !/^\p{L}/u.test(next.raw)) continue;
    // Only what stood right behind it, with no space.
    if (!next.glued) continue;
    const s = next.t;
    if (known(s) && !(s in SUFFIX)) continue;
    if (s in SUFFIX) {
      out.push({ t: SUFFIX[s]!, raw: next.raw, loud: false, glued: false });
      i++;
    } else if (/^(?:st|nd|rd|th|te[rnsm]?|ste[rnsm]?)$/.test(s)) {
      out.pop();
      out.push({ t: 'nth', raw: w.raw + next.raw, loud: false, glued: false });
      i++;
    } else if (/^(?:h|d|w|min|mins|s|am|pm|uhr|std)$/.test(s)) {
      out.push({ t: 'hours', raw: next.raw, loud: false, glued: false });
      i++;
    }
  }
  return out;
}

const scaled = (n: bigint): Amount => n * ONE;
interface Read {
  readonly v: Amount;
  readonly or: readonly Amount[];
  readonly next: number;
  /** Every word of it could also be no number at all: "one", "a". */
  readonly weak: boolean;
}
/** The number that begins at this word, however it is said. */
function numberAt(all: readonly Word[], from: number): Read | null {
  const at = (i: number): string => all[i]?.t ?? '';
  const digits = (i: number): { v: Amount; or: Amount[] } | null => {
    const w = all[i];
    if (!w || !/^[.,]?\d[\d.,]*$/.test(w.raw)) return null;
    const p = plainly(w.raw);
    if (!/^\d*\.?\d{1,18}$/.test(p.includes('.') ? p : `.${p.slice(-1)}`) || !/^\d*\.?\d+$/.test(p) || p.length > 30) return null;
    const v = parse(p.startsWith('.') ? `0${p}` : p);
    // "49.300" is 49.3 here and 49,300 in half of the world.
    // Nobody writes three zeros behind the point of a whole number.
    if (/^[1-9]\d{0,2}\.000$/.test(w.raw)) return { v: v * 1000n, or: [] };
    return { v, or: /^[1-9]\d{0,2}\.\d{3}$/.test(w.raw) ? [v * 1000n] : [] };
  };
  const small = (i: number): { n: bigint; next: number } | null => {
    const w = at(i),
      e = EN.get(w);
    if (e !== undefined) {
      const unit = EN.get(at(i + 1));
      return e >= 20n && unit !== undefined && unit > 0n && unit < 10n ? { n: e + unit, next: i + 2 } : { n: e, next: i + 1 };
    }
    // "Einund fünfzig", taken down as two words.
    const cut = /^(.+)und$/.exec(w),
      one = cut ? german(cut[1]!) : null,
      tens = cut ? DE.get(standard(at(i + 1))) : undefined;
    if (one !== null && one > 0n && one < 10n && tens !== undefined && tens >= 20n && tens % 10n === 0n)
      return { n: one + tens, next: i + 2 };
    const d = german(w);
    if (d === null) return null;
    // "Fünf und zwanzig", taken down as three words.
    const ten = at(i + 1) === 'und' && d > 0n && d < 10n ? DE.get(at(i + 2)) : undefined;
    return ten !== undefined && ten >= 20n && ten % 10n === 0n ? { n: d + ten, next: i + 3 } : { n: d, next: i + 1 };
  };
  const whole0 = joined(at(from));
  if (whole0 && !MANY.has(at(from + 1))) return { v: whole0.v, or: whole0.or, next: from + 1, weak: false };
  let i = from,
    total = 0n,
    cur: Amount | null = null,
    or: Amount[] = [],
    weak = false,
    whole = true;
  const groups: Amount[] = [];
  const first = digits(i);
  // "By for hundred dollars of link": four hundred, taken down by its sound.
  const heard =
    /^(?:hundred|thousand|grand)$/.test(at(i + 1)) && /^(?:by|buy|get|long|short|bye)$/.test(at(i - 1))
      ? ({ for: 4n, fore: 4n, to: 2n, too: 2n } as Record<string, bigint>)[at(i)]
      : undefined;
  if (first) {
    cur = first.v;
    or = first.or;
    whole = cur % ONE === 0n;
    i++;
  } else if (heard) {
    cur = scaled(heard);
    i++;
  } else {
    if (/^(?:a|an|ein|eine|einen)$/.test(at(i))) {
      // "A hundred", "a thousand", "ein Riese"; "a half" is a part.
      const u = at(i + 1);
      if (!MANY.has(u) && !SLANG.has(u))
        return PERCENT.test(u) || (DOLLARS.test(u) && u !== '$') ? { v: ONE, or: [], next: i + 1, weak: false } : null;
      i++;
    }
    const slang = SLANG.get(at(i));
    if (slang !== undefined) return { v: scaled(slang), or: [], next: i + 1, weak: false };
    if (/^(?:anderthalb|eineinhalb|einundeinhalb)$/.test(at(i))) {
      cur = scaled(3n) / 2n;
      whole = false;
      i++;
    } else {
      const half = /^(.+?)(?:und)?einhalb$/.exec(at(i)),
        n = half ? german(half[1]!) : null;
      if (n !== null) {
        cur = scaled(n) + ONE / 2n;
        whole = false;
        i++;
      } else if (/^(?:point|komma|punkt)$/.test(at(i)) && (small(i + 1) || digits(i + 1))) cur = 0n;
      else if (MANY.has(at(i))) {
        if (/^(?:k|mil|band|bands|rack|racks|riesen|thousands|hundreds|millions)$/.test(at(i)) && i === from) return null;
      } else {
        const s = small(i);
        if (!s) return null;
        // "The big one", "eine Position": no number by itself.
        weak =
          s.next === i + 1 &&
          (/^(?:one|oh|ein|eine|einen|einem|eins)$/.test(at(i)) ||
            // "Gib acht", "außer Acht": no number either.
            (at(i) === 'acht' &&
              (/^(?:gib|gebt|geben|gebe|ausser|hab|habt|in|nimm)$/.test(at(i - 1)) || /^(?:geben|gib|haben)$/.test(at(i + 1)))));
        cur = scaled(s.n);
        i = s.next;
      }
    }
  }
  /** Where the number behind a "thousand" began. */
  let since = 0;
  const point = (): void => {
    // "Two point five", "null Komma null fünf", "49 komma 3".
    if (!/^(?:point|komma|punkt|comma|dot)$/.test(at(i)) || cur === null || !whole) return;
    let text = '',
      j = i + 1;
    for (; j < all.length && text.length < 12;) {
      const d = all[j]!.raw;
      if (/^\d+$/.test(d)) {
        text += d;
        j++;
        break;
      }
      const s = small(j);
      if (!s || (text && s.n >= 10n)) break;
      text += String(s.n);
      j = s.next;
    }
    if (!text || text.length > 18) return;
    cur += parse(`0.${text}`);
    whole = false;
    i = j;
  };
  point();
  for (;;) {
    const w = at(i),
      many = MANY.get(w);
    if (many !== undefined && !(w === 'k' && all[i]!.loud && cur === null)) {
      if (many === 100n) {
        // "200 hundred dollars" is two hundred, said twice.
        if (cur !== null && cur >= scaled(100n) && cur < scaled(1000n) && cur % scaled(100n) === 0n && since === 0) {
          i++;
          continue;
        }
        if (cur !== null && cur >= scaled(100n)) break;
        cur = (cur ?? ONE) * 100n;
      } else {
        // "Forty five thousand forty seven thousand": two numbers.
        if (total > 0n && total < scaled(1_000_000n) && cur !== null && !groups.length && since > 0) {
          cur = null;
          i = since;
          break;
        }
        const have: Amount = groups.length ? groups.reduce<Amount>((a, b) => a * 100n + b, 0n) * 100n + (cur ?? 0n) : (cur ?? ONE);
        groups.length = 0;
        total += have * many;
        cur = null;
      }
      or = or.map((x) => x * many);
      weak = false;
      i++;
      continue;
    }
    // "Two and a half", "2 1/2", "zwei einhalb".
    const halfAt =
      /^(?:and|und|n)$/.test(w) && /^(?:a|einem?|ein)$/.test(at(i + 1)) && /^(?:half|halb|halbes)$/.test(at(i + 2))
        ? 3
        : /^(?:and|und)$/.test(w) && /^(?:half|einhalb)$/.test(at(i + 1))
          ? 2
          : w === 'einhalb'
            ? 1
            : 0;
    // "Half at 1550 and half at 1500" says no 1550.5.
    if (
      halfAt &&
      (cur !== null || total > 0n) &&
      whole &&
      !/^(?:at|bei|of|off|out|on|now|my|the|it|them|is|goes|gone|away|weg|raus|sofort|in|to|jetzt|when|if|wenn|later|spaeter|close|closed|sell|sold)$/.test(
        at(i + halfAt),
      )
    ) {
      whole = false;
      // "A thousand and a half" is fifteen hundred.
      if (cur === null) total += (total >= scaled(1000n) ? scaled(1000n) : ONE) / 2n;
      else cur += ONE / 2n;
      i += halfAt;
      weak = false;
      continue;
    }
    if (/^\d/.test(w) || !whole) break;
    const and = /^(?:and|und)$/.test(w) && (cur ?? total) > 0n && (cur === null || cur % scaled(100n) === 0n) ? 1 : 0,
      s = small(i + and);
    if (!s || (and && s.n === 0n) || (EN.get(at(i + and)) === undefined && DE.has(at(i + and)) && at(i + and).startsWith('ein'))) break;
    // "Fünfundvierzigtausend siebenundvierzigtausend": two numbers.
    if (s.n >= 1000n && (cur ?? total) > 0n && (cur ?? total) < scaled(1_000_000n)) break;
    if (cur === null && total > 0n) since = i;
    // "Six" after "thirty" went with it already. Here a second number follows: "forty nine five hundred", "fifteen fifty".
    // "500 two x": how much, and how many times.
    if ((cur ?? total) > 0n && /^(?:x|times|fach|mal|er)$/.test(at(s.next))) break;
    // "Two fifty ten percent": how much, and how far.
    if (groups.length && cur !== null && cur % scaled(100n) !== 0n && PERCENT.test(at(s.next))) break;
    // "Zweihundertfünfzig zehn Prozent" too.
    if (cur !== null && cur > scaled(100n) && cur % scaled(100n) !== 0n) break;
    // "If it loses 1500 two hundred dollars": figures and words are two numbers.
    if (first && total === 0n && cur !== null && cur === first.v && cur >= scaled(100n)) break;
    if (cur !== null && cur > 0n && cur % scaled(100n) === 0n) {
      cur += scaled(s.n);
      i = s.next;
    } else if (cur === null) {
      cur = scaled(s.n);
      i = s.next;
    } else if (first || groups.length > ([...groups, cur].every((x) => x < scaled(10n)) && s.n < 10n ? 4 : 2)) break;
    else {
      groups.push(cur);
      cur = scaled(s.n);
      i = s.next;
    }
    weak = false;
    point();
  }
  if (cur === null && total === 0n) return null;
  if (!groups.length) return { v: total + (cur ?? 0n), or, next: i, weak };
  const last = cur ?? 0n;
  if (groups.length === 1) {
    const g = groups[0]!;
    // "Forty nine five hundred" leaves out the thousand; "fifteen fifty" is 1,550, or 15.50 for something that costs as much.
    if (last >= scaled(100n)) return { v: g * 1000n + last, or: [], next: i, weak: false };
    if (last >= scaled(10n)) return { v: total + g * 100n + last, or: [g + last / 100n, g * 1000n + last * 10n], next: i, weak: false };
    return { v: total + g + last / 10n, or: [g * 1000n + last * 100n, g * 10n + last, g * 100n + last], next: i, weak: false };
  }
  // Digit by digit: "one four five zero", "one seven fifty", "forty eight two fifty".
  const each = [...groups, last];
  if (each.every((x) => x < scaled(100n)))
    return { v: scaled(BigInt(each.map((x) => String(x / ONE)).join(''))) + (last % ONE), or: [], next: i, weak: false };
  return { v: each.reduce((a, b) => a * 100n + b, 0n), or: [], next: i, weak: false };
}

/** Which words stand where a market has to: behind these, or before those. */
const LEADS =
    /^(?:of|on|in|into|my|mei|buy|buying|long|short|shorting|longing|sell|selling|close|closing|get|grab|some|more|flip|exit|dump|cover|auf|von|vom|bei|beim|fuer|for|mein|meine|meinen|meinem|meiner|kauf|kaufe|kaufen|kaufst|verkauf|verkaufe|schliess|schliesse|shorte|longe|etwas|bisschen|the|den|die|der|dem|das|x|percent|dollar|dollars|bucks|usd|and|und|half|haelfte|halb|halbe|viertel|drittel|quarter|third|add|with|sold|ne|n|nen|nem|einen|put|move|cancel|no|not|statt|storniere|buys|purchase|against|gegen|noch|worth|by|sole|coins|all|on|order|fuers|verkaufst|kaufst|closen|meinen|deinen|noch|mean|meant|meine|meinte|viele|many)$/,
  TAILS =
    /^(?:long|short|position|trade|coin|coins|stop|stopp|sl|tp|target|perp|perps|longs|shorts|order|token|tokens|stock|aktie|kaufen|verkaufen|shorten|longen|zu|dicht|halb|zumachen|schliessen|leverage|hebel|thing|ding|raus|weg|limit)$/;
/** Never a market by a slip of one letter: "apply" is no Apple. */
const NO_SLIP =
  /^(?:strips?|striped?|stripes|apply|ample|amplify|plain|plains|einen|eigen(?:e[nmrs]?)?|later|layers?|lager|beende|stacks?|stacked|lighten|lighter|autos|lined|proved|proven|canyon|cannon|silber(?:ne)?s|geld|silben|selber|lieber|solange|solang|either|neither|other|others|either|esther|weather|teslas?|links|linke|coins?|better|butter|meter|metal|trumpf|golden|hyped?|hyper|people|solar|solid|total|totals|limits?|stops?|there|these|those|think|thinks|thing|things|white|while|which|where|wieder|weiter|leider|deshalb|below|above|about|again|amazing|apples|chain|binary|litter|little|lists?|space|optic|optics|super|storm|store|stock|stocks|story|start|stand|state|steak|stark|staerker|teste[nrst]?|test|tests|based|boden|binden|balance|balanced|coined|gains?|games?|graph|grand|great|green|grass|minus|minute|ampel|money|month|mount|monat|morgen)$/;

/** Something for somebody. */
const GIVES = /^(?:get|grab|give|buy|pick|fetch|bring|put|let|sell|make|tell|of|for|with)$/;
/** Everything the rules read. `on`: the words that only count as a market where one has to stand. */
export function take(raw: string, all: readonly Market[]): Taken {
  const shelf = shelfOf(all);
  const words = split(wordsOf(raw), (w) => shelf.by.has(w)).map((w) =>
      ((to) => (to ? { ...w, t: to } : w))(w.loud || shelf.by.has(w.t) ? null : mended(w.t)),
    ),
    pieces: Piece[] = [],
    figures: Figure[] = [],
    coins: Coin[] = [],
    unlisted: string[] = [],
    /** "GET ME OUT": beside other words in capitals, none of them is a ticker for it. */
    shouts = (w: Word | undefined): boolean => !!w && w.loud && w.raw.length > 1 && !shelf.by.has(w.t);
  /** A market that begins here, and how many words it takes. */
  const marketAt = (i: number): { coin: Coin; n: number } | null => {
    if (!words[i] || !/^[\p{L}]/u.test(words[i]!.raw)) return null;
    for (let n = Math.min(LONGEST, words.length - i); n > 0; n--) {
      const part = words.slice(i, i + n);
      if (part.some((w, k) => /^[,.!?$%]$|^\.\.$/.test(w.t) || (k > 0 && /^\d/.test(w.raw) && !/^(?:100|500|500s|6900)$/.test(w.raw))))
        continue;
      if (n === 1 && NEVER.has(part[0]!.t)) return null;
      const own = part.map((w) => w.t).join(''),
        // "Bitcoins", "Ethereums", "BTC's".
        k = shelf.by.has(own)
          ? own
          : n === 1 && own.length > 3 && own.endsWith('s') && shelf.by.has(own.slice(0, -1))
            ? own.slice(0, -1)
            : own,
        ms = shelf.by.get(k);
      if (!ms) continue;
      const also = ALSO[k] ?? (k in TWICE ? 'x' : undefined);
      // Several words are a name only where that name is written so.
      if (
        n > 1 &&
        also === undefined &&
        !ms.some((m) => m.name && flat(m.name).replace(/[^\p{L}\p{N}& ]/gu, '') === part.map((w) => w.t).join(' '))
      )
        continue;
      // "Dreh den Ether um": the last word belongs to the verb.
      if (
        n > 1 &&
        part[n - 1]!.t === 'um' &&
        words.slice(Math.max(0, i - 6), i).some((w) => /^(?:dreh\w*|wend\w*|kehr\w*|flip\w*)$/.test(w.t))
      )
        continue;
      const loud = part.some((w) => w.loud) && !(WORDY.has(k) && (shouts(words[i - 1]) || shouts(words[i + n])));
      if (n === 1 && !loud) {
        const unsure = k === 'hype' || also?.startsWith('~') || (also === undefined && (everyday(k) || k.length < 3 || COMMON.has(k)));
        if (unsure && !stands(i, i + n, k, also !== undefined)) continue;
        // A ticker nobody says in small letters by chance: "arm", "now", "be", "net".
        if (also === undefined && WORDY.has(k)) continue;
      } else if (n > 1 && also?.startsWith('~') && !stands(i, i + n, k, true)) continue;
      return { coin: { said: k, ms }, n };
    }
    const w = words[i]!.t;
    if (w.length > 4 && !NO_SLIP.test(w) && !everyday(w) && !KNOWN_WORDS.has(w)) {
      const ms = nearly(w, shelf);
      if (ms) return { coin: { said: w, ms }, n: 1 };
    }
    return null;
  };
  const stands = (i: number, end: number, k: string, also: boolean): boolean => {
    const before = words[i - 1]?.t ?? '',
      behind = words[end]?.t ?? '',
      digit = /^\d/.test(words[end]?.raw ?? '');
    // "Near 1500", "gas prices", "was soll ich".
    // "The hype is real", "all this hype".
    if (k === 'hype' || k === 'hypes')
      return !(
        /^(?:much|this|whole|ganze[nrm]?|all|of|der|den|the)$/.test(before) &&
        /^(?:is|train|around|about|real|um|machine|cycle|beast)$/.test(behind) &&
        !/^(?:close|sell|trade)$/.test(words[i - 2]?.t ?? '')
      );
    // One of a list: "avax, near and sui". "…, sweet" is only said.
    if (
      also &&
      !/^(?:sweet|sweety|suite)$/.test(k) &&
      i > 0 &&
      (!behind || /^(?:[,.!?]|and|und|&|or|oder)$/.test(behind)) &&
      /^(?:[,.]|and|und|&|or|oder)$/.test(before)
    )
      return true;
    if (k === 'near' && /^(?:no|nee|nein|wait|mean|sorry)$/.test(before)) return true;
    // "Buy eth 200, sol 100, link 50": the next of a list.
    if (k === 'link' && digit && /^(?:[,.]|and|und|&)$/.test(before) && pieces.some((p) => p.coin)) return true;
    // "Avax near und sui", "sol, scratch that, near, 150 dollars".
    if (
      k === 'near' &&
      ((pieces.at(-1)?.coin && (!behind || /^(?:and|und|,|&|\.)$/.test(behind))) ||
        (before === 'that' && /^(?:scratch|scrap|forget)$/.test(words[i - 2]?.t ?? '')))
    )
      return true;
    // "Short soll 150 dollar".
    if (k === 'soll' && i === 1 && digit && /^(?:short|long|buy|kauf|kaufe|shorte)$/.test(before)) return true;
    // "Soon as sole goes through 65".
    if (
      also &&
      k !== 'near' &&
      /^(?:when|if|once|as|wenn|sobald|falls|until|bis|that|should|dass)$/.test(before) &&
      /^(?:goes|hits?|falls?|drops?|gets|reaches|is|touches|rises|dips|breaks|climbs|geht|faellt|steigt|kommt|erreicht|unter|ueber|above|below|under|over|crosses|jumps|trades|slips)$/.test(
        behind,
      )
    )
      return true;
    // "Near at 2 dollars, get me 50 of them."
    if (k === 'near' && i === 0 && /^(?:at|bei|for|fuer|is|ist|long|short|coin)$/.test(behind)) return true;
    if (
      k === 'near' &&
      /^(?:when|if|once|wenn|sobald|falls|whenever)$/.test(before) &&
      /^(?:auf|unter|ueber|under|below|above|over|hits|drops?|falls?|goes|gets|dips|is|rises|climbs|touches|reaches|breaks|faellt|steigt|geht|kommt|erreicht|knackt)$/.test(
        behind,
      )
    )
      return true;
    if (k === 'near' && (digit || /^(?:the|its|my|a|enough|term|future)$/.test(behind) || EN.has(behind) || german(behind) !== null))
      return false;
    if (
      also &&
      /^(?:when|if|once|wenn|sobald|falls|whenever)$/.test(before) &&
      /^(?:auf|at|to|bei|unter|ueber|under|below|above|over)$/.test(behind) &&
      /\d/.test(words[end + 1]?.raw ?? '')
    )
      return true;
    // "Bei 54.200 soll der Gewinn gesichert werden": what is to be, and no Solana.
    if (
      k === 'soll' &&
      /^(?:der|die|das|den|dem|mein\p{L}*|ein|eine|einen|erst|noch|es|er|ich|sie|man|alles|bitte|gleich|sofort|ganz|komplett)$/u.test(
        behind,
      )
    )
      return false;
    // "Die Order soll …", "the stop soll".
    if (
      k === 'soll' &&
      (/^(?:order|orders|bestellung|stop|stopp|target|ziel|limit|trade|position|hebel|auftrag|geld|kurs|preis|long|short|plus|minus|gewinn|verlust|rot|roten|gruen|gruenen|eine|einer|beide|alles|trades|positionen|longs|shorts|teil|haelfte|rest|gewinner|verlierer|money|cash|kohle)$/.test(
        before,
      ) ||
        /^(?:weg|raus|rein|zu|auf|bei|nicht|nur|wieder|kleiner|groesser|kommen|gehen|bleiben|laufen|sein|werden|verkauft|geschlossen|rausgehen|steigen|fallen|automatisch)$/.test(
          behind,
        ) ||
        pieces.slice(-2).some((x) => 'coin' in x))
    )
      return false;
    if (
      /^(?:links?|gas|gold|trump)$/.test(k) &&
      /^(?:the|den|die|das|my)$/.test(before) &&
      /^(?:sell|close|buy|dump|short|long|cut|verkauf|verkaufe|kauf|kaufe|schliess|of|von|on|auf|in)$/.test(words[i - 2]?.t ?? '')
    )
      return true;
    if (
      /^(?:soll|sole|eat|either|sale|links?|dot|coin|gas|goal|trump)$/.test(k) &&
      /^(?:was|wie|es|er|ich|sie|the|to|this|das|der|a|an|i|you|dann)$/.test(before) &&
      !TAILS.test(behind)
    )
      return k === 'gas' || k === 'trump' || k === 'coin' ? /^(?:the|das)$/.test(before) && k !== 'coin' && TAILS.test(behind) : false;
    if (k === 'coin' && !/^(?:buy|long|short|sell|close)$/.test(before)) return false;
    if (!also && !/^(?:near|not|move|gas)$/.test(k))
      return (
        /^(?:buy|long|short|sell|close|of|von|kauf|my|shorte|longe|flip)$/.test(before) &&
        WORDY.has(k) === false &&
        !/^(?:me|it|now|in|on|all|up|out)$/.test(k)
      );
    if (
      /^(?:heip|heipe|haipp|sohle|sole|dosch)$/.test(k) &&
      (i === 0 || /^(?:der|den|die|dem|beim|vom|im|the|by|close|and|und|,)$/.test(before)) &&
      !/^(?:trader|proprietor|purpose|reason|owner|survivor|remaining|open|unter|am|von)$/.test(behind)
    )
      return true;
    // "Mir link für 100 dollar."
    if (
      /^(?:links?|sole|sohle)$/.test(k) &&
      /^(?:fuer|for|at|bei|um|with|mit)$/.test(behind) &&
      (/^[$\d]/.test(words[end + 1]?.raw ?? '') || EN.has(words[end + 1]?.t ?? '') || german(words[end + 1]?.t ?? '') !== null)
    )
      return true;
    if (/^links?$/.test(k) && /^(?:aus|out)$/.test(before) && (!behind || /^[,.!?]$|^(?:und|and|bitte|please)$/.test(behind))) return true;
    if (
      /^(?:one|trade|position|long|short)$/.test(behind) &&
      /^(?:the|that|this|my|mein|meinen|den|der|die)$/.test(before) &&
      /^(?:gas|gold|trump|links?|hype|sole|sohle|soul|dot|near)$/.test(k)
    )
      return true;
    return LEADS.test(before) || figureBefore(i) || TAILS.test(behind) || (i === 0 && (digit || TAILS.test(behind)));
  };
  const figureBefore = (i: number): boolean => {
    const w = words[i - 1];
    return !!w && (/\d$/.test(w.raw) || EN.has(w.t) || german(w.t) !== null || MANY.has(w.t) || DOLLARS.test(w.t));
  };
  for (let i = 0; i < words.length;) {
    const w = words[i]!;
    const m = marketAt(i);
    if (m) {
      if (m.coin.ms.length) pieces.push({ coin: m.coin });
      else {
        pieces.push({ word: { t: UNLISTED, raw: UNLISTED, loud: false, glued: false } });
        unlisted.push(
          words
            .slice(i, i + m.n)
            .map((x) => x.raw)
            .join(' '),
        );
      }
      i += m.n;
      // "BTC's", "bitcoin-Position": the rest of the name says nothing.
      if (words[i]?.t === 's') i++;
      continue;
    }
    // "Silberpreis", "Bitcoinkurs", "Teslaaktien".
    const tail =
        /^(.{3,}?)(preise?s?|kurse?s?|position|positionen|order|orders|bestellung|trades?|stopp?|longs?|shorts?|bestand|coins|aktien?|ziel|futures?|anteile?|kauf|verkauf)$/.exec(
          w.t,
        ),
      head =
        tail &&
        !WORDY.has(tail[1]!) &&
        !COMMON.has(tail[1]!) &&
        !everyday(tail[1]!) &&
        !ALSO[tail[1]!]?.startsWith('~') &&
        !/^(?:alt|meme|shit|stable|bit|lite|light|limit|markt|market|end|start|ein|aus|ver|nach|an|rueck|haupt|gesamt|hoechst|tief|teil|kauf|verkauf|jahres|tages|monats|gewinn|verlust|fund|non|preis|kurs|leit)$/.test(
          tail[1]!,
        )
          ? shelf.by.get(tail[1]!)
          : undefined;
    if (head) {
      pieces.push({ coin: { said: tail![1]!, ms: head } }, { word: { t: tail![2]!, raw: tail![2]!, loud: false, glued: false } });
      i++;
      continue;
    }
    // "$500", "€100", "$ 2k".
    const next = words[i + 1],
      code =
        !!next &&
        /^[.,]?\d/.test(next.raw) &&
        // "Grab us 4 litecoin": for the two of them.
        (/^(?:usd|usdc|usdt|us)$/.test(w.t) && !(w.t === 'us' && !w.loud && GIVES.test(words[i - 1]?.t ?? ''))
          ? '$'
          : /^(?:eur|euro|chf|gbp|aud|cad|jpy|yen|inr|sek|nok|dkk|pln|czk|try|zar|nzd|sgd|hkd|cny|rmb|idr|brl|mxn|huf|ron|aed|thb|sfr|fr)$/.test(
                w.t,
              ) &&
              // "Let's try 250 on it".
              (w.t !== 'try' || w.loud)
            ? '€'
            : null),
      sign = /^[$€£¥]$/.test(w.t) ? w.t : code || null,
      n = numberAt(words, sign ? i + 1 : i);
    // "A tenner", "a fiver": ten pounds, unless dollars are named.
    const note = /^(?:a|the|another|nen|n)$/.test(w.t) ? 1 : 0;
    if (/^(?:tenner|fiver)s?$/.test(words[i + note]?.t ?? '')) {
      pieces.push({
        fig: { is: words.some((x) => DOLLARS.test(x.t)) ? 'D' : 'F', v: scaled(words[i + note]!.t.startsWith('t') ? 10n : 5n), or: [] },
      });
      i += note + 1;
      continue;
    }
    if (!n) {
      // "Two thirds", "three quarters" went with the number; "half", "ein Drittel" stand alone.
      const part = PARTS[w.t];
      // "The third time", "my fourth coffee": which one, and no part.
      const nth =
        /^(?:third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)$/.test(w.t) &&
        !/^(?:a|one|another|ein|just|about)$/.test(words[i - 1]?.t ?? '') &&
        !/^(?:of|off|from)$/.test(words[i + 1]?.t ?? '');
      if (part && !nth) {
        // "Half a percent", "half a grand", "half a bitcoin".
        const of =
            /^(?:of|von|vom)$/.test(words[i + 1]?.t ?? '') &&
            /^(?:a|an|one|1|einem?|eines)$/.test(words[i + 2]?.t ?? '') &&
            PERCENT.test(words[i + 3]?.t ?? '')
              ? 1
              : 0,
          j =
            i +
            of +
            (/^(?:a|an|ein|einen|einem|eines|eine|nen|one|1)$/.test(words[i + 1 + of]?.t ?? '') &&
            (of || !/^(?:one|1)$/.test(words[i + 1]?.t ?? ''))
              ? 2
              : 1),
          u = words[j]?.t ?? '',
          v = (ONE * part[0]) / part[1];
        if (PERCENT.test(u)) {
          pieces.push({ fig: { is: 'C', v, or: [] } });
          i = j + 1;
        } else if (MANY.has(u) && MANY.get(u)! >= 1000n) {
          pieces.push({ fig: { is: DOLLARS.test(words[j + 1]?.t ?? '') ? 'D' : 'N', v: v * MANY.get(u)!, or: [] } });
          i = j + 1 + (DOLLARS.test(words[j + 1]?.t ?? '') ? 1 : 0);
        } else {
          pieces.push({ fig: { is: 'S', v, or: [] } });
          i++;
        }
        continue;
      }
      const times = TIMES.get(w.t.replace(/e[rmns]?$/, '')) ?? TIMES.get(w.t) ?? fold(w.t);
      if (
        times !== undefined &&
        times !== null &&
        /fach|doppelt|double|triple|fold/.test(w.t) &&
        !/^(?:double|doppelt|triple|einfach)$/.test(w.t)
      ) {
        pieces.push({ fig: { is: 'X', v: scaled(times), or: [] } });
        i++;
        continue;
      }
      pieces.push({ word: w });
      i++;
      continue;
    }
    let j = n.next,
      v = n.v,
      or = n.or,
      is: Unit = 'N';
    const u = words[j]?.t ?? '',
      u2 = words[j + 1]?.t ?? '';
    const part = PARTS[u];
    if (sign) {
      is = sign === '$' ? 'D' : 'F';
      if (sign === '$' && DOLLARS.test(u)) j++;
    } else if (part && v % ONE === 0n && v < scaled(20n) && !/^(?:half|halb|halbe[nrs]?|haelften?)$/.test(u)) {
      // "Two thirds", "drei Viertel".
      is = 'S';
      v = (v * part[0]) / part[1];
      j++;
      // "Three quarters of a percent".
      if (
        /^(?:of|von)$/.test(words[j]?.t ?? '') &&
        /^(?:a|one|1|einem)$/.test(words[j + 1]?.t ?? '') &&
        PERCENT.test(words[j + 2]?.t ?? '')
      ) {
        is = 'C';
        j += 3;
      }
    } else if (PERCENT.test(u) || (u === 'per' && u2 === 'cent')) {
      is = 'C';
      j += u === 'per' ? 2 : 1;
    } else if (DOLLARS.test(u) && inOther(words, j + 1, FOREIGN) !== null) {
      is = 'F';
      j = inOther(words, j + 1, FOREIGN)!;
    } else if (FOREIGN.test(u) && inOther(words, j + 1, DOLLARS) !== null) {
      is = 'D';
      j = inOther(words, j + 1, DOLLARS)!;
    } else if (DOLLARS.test(u)) {
      is = 'D';
      j++;
      // "Eighty-seven dollars fifty".
      const cents = /^(?:and|und)$/.test(words[j]?.t ?? '') ? null : numberAt(words, j);
      if (
        cents &&
        u !== '$' &&
        v % ONE === 0n &&
        cents.v >= scaled(10n) &&
        cents.v < scaled(100n) &&
        cents.v % ONE === 0n &&
        (!UNITS.test(words[cents.next]?.t ?? '') || /^(?:in|on|of)$/.test(words[cents.next]?.t ?? '')) &&
        !marketAt(cents.next)
      ) {
        v += cents.v / 100n;
        or = [];
        j = cents.next + (CENTS.test(words[cents.next]?.t ?? '') ? 1 : 0);
      }
    } else if (
      FOREIGN.test(u) ||
      (/^(?:canadian|australian|aussie|singapore|kiwi|swiss|schweizer|hong)$/.test(u) && /^(?:dollars?|francs?|franken|kong)$/.test(u2))
    ) {
      is = 'F';
      j += /^(?:canadian|australian|aussie|singapore|kiwi|swiss|schweizer|hong)$/.test(u) ? 2 : 1;
    } else if (CENTS.test(u)) {
      is = 'D';
      v /= 100n;
      or = [];
      j++;
    } else if (
      // "He's been right three times now", "schon 3 mal diese woche": how often.
      (u === 'times' &&
        (/^(?:now|already|today|yesterday|this|last|since|running|before|per|every)$/.test(u2) ||
          (u2 === 'a' && /^(?:day|week|month|year|night)$/.test(words[j + 2]?.t ?? '')) ||
          (u2 === 'in' && words[j + 2]?.t === 'a'))) ||
      (u === 'mal' &&
        (/^(?:hintereinander|pro|diese|dieses|heute|gestern|taeglich|woechentlich)$/.test(u2) ||
          (/^(?:am|im|die|in)$/.test(u2) && /^(?:tag|woche|monat|jahr|folge|stunde)$/.test(words[j + 2]?.t ?? '')) ||
          words[i - 1]?.t === 'schon'))
    ) {
      is = 'T';
      j++;
    } else if (
      (/^(?:x|×)$/.test(u) && !(u2 === 'r' || u2 === 'rp')) ||
      (/^(?:times|fold)$/.test(u) && !/^(?:the|my|risk)$/.test(u2)) ||
      u === 'fach'
    ) {
      is = 'X';
      j++;
    } else if (/^(?:er|ner)$/.test(u) || (/^(?:mal|ex)$/.test(u) && /^(?:hebel|leverage|long|short)$/.test(u2))) {
      is = 'X';
      j++;
    } else if (u === 'r' || u === 'rr') {
      is = 'R';
      j++;
    } else if (
      (u === 'times' || u === 'mal') &&
      /^(?:the|my|das|mein|risk|risiko)$/.test(u2) &&
      /risk|risiko/.test(`${u2} ${words[j + 2]?.t ?? ''}`)
    ) {
      is = 'R';
      j += /risk|risiko/.test(u2) ? 2 : 3;
    } else if (TIMEWORD.test(u) || (/^(?:am|a)$/.test(u) && /^(?:m)$/.test(u2))) {
      is = 'T';
      j++;
    } else if (/^(?:minute|hour|day|h|min|week)$/.test(u)) {
      is = 'T';
      j++;
    } else if (
      n.weak &&
      !marketAt(j) &&
      !(
        /^(?:one|1)$/.test(w.t) &&
        ((/^(?:more|extra|whole|full|single|entire|coin|token|share|unit|contract)$/.test(u) &&
          (marketAt(j + 1) || (/^(?:of|in|on)$/.test(u2) && marketAt(j + 2)))) ||
          false)
      )
    ) {
      pieces.push({ word: w });
      i++;
      continue;
    }
    // Nobody writes a dollar with three places: "1.000 Dollar" is a thousand.
    if (is === 'D' && or.length === 1 && or[0] === v * 1000n) {
      v = or[0]!;
      or = [];
    }
    // "Dollars' worth", "Dollars worth of" go with the amount.
    if (is === 'D' && words[j]?.t === 's' && words[j + 1]?.t === 'worth') j++;
    pieces.push({ fig: { is, v, or } });
    i = j;
  }
  let text = ' ';
  for (const p of pieces) {
    if (p.fig) {
      text += `${p.fig.is}${figures.length} `;
      figures.push(p.fig);
    } else if (p.coin) {
      text += `M${coins.length} `;
      coins.push(p.coin);
    } else text += `${p.word!.t} `;
  }
  return { text, figures, coins, unlisted };
}

/** What is written in capitals and is no market: "stop to BE", "TP 1700". */
const NEVER = new Set(
  'be sl tp smh hmu iirc afaik fyi ngl tbh fr btw pm am kk thx ty gm gn otc ath atl roi apr apy cfd etf nft kyc ok lol lfg usd atm eod fomo yolo pnl pls plz tldr wtf omg asap imo idk rn irl us eu uk oh so it is an'.split(
    ' ',
  ),
);
/** Tickers that are ordinary words. In small letters they are never the market, whatever stands beside them. */
const WORDY = new Set(
  'now be net it be bb arm app now u s w me not at so be bot ice nu now up all in on out or ar op io ip mu ho he zm bx cc met mon move pump prove layer super safe stable people meme usual virtual render turbo goat banana cake grass sand sky baby init lit chip lite bird dram snow ramp ant poly useless base gram skr pons mega alt ace bio anime hyper'.split(
    ' ',
  ),
);
/** Names of markets that are said of other things as well. */
const COMMON = new Set('gas trump near dot uni ape atom strategy meta cable intel'.split(' '));
/** Words the rules know. A name with one wrong letter is never one of them. The rules fill it. */
export const KNOWN_WORDS = new Set<string>();
export const sameName = (a: string, b: string): boolean => plain(a) === plain(b);
