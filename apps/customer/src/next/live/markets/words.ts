/**
 * What we may say about a market in words: written by hand, only what doesn't change, no figures and no promises. What isn't
 * here has no text, and the plug says so (`about: null`). A line about a share is about the company.
 */
import type { Market } from '../../plug';

type Group = Market['group'];

/** Names the market's own list gets wrong, because two things share one ticker, or doesn't have. By the coin, "xyz:STX", or by the ticker. */
export const NAMED: Readonly<Record<string, string>> = {
  OPENAI: 'OpenAI',
  OAI: 'OpenAI',
  ANTHROPIC: 'Anthropic',
  ANTH: 'Anthropic',
  ANT: 'Anthropic',
  'xyz:STX': 'Seagate',
  'para:STX': 'Seagate',
  GAS: 'Gas',
  KORU: 'South Korea 3x',
  SOXS: 'Semiconductors short 3x',
  SMH: 'Semiconductors',
  TQQQ: 'US Tech 100 3x',
  NVDL: 'NVIDIA 2x',
  XLE: 'US Energy',
  XBI: 'US Biotech',
  KRE: 'US Regional Banks',
  GDX: 'Gold Miners',
  TLT: 'US Treasuries 20+',
  '10Y': 'US 10-year yield',
  '2Y': 'US 2-year yield',
  EWT: 'Taiwan',
  EWZ: 'Brazil',
  MRNA: 'Moderna',
  NET: 'Cloudflare',
  HIMS: 'Hims & Hers',
  WDC: 'Western Digital',
  PANW: 'Palo Alto Networks',
  SOFTBANK: 'SoftBank',
  CRWD: 'CrowdStrike',
  DKNG: 'DraftKings',
  TTWO: 'Take-Two',
  QCOM: 'Qualcomm',
  RBLX: 'Roblox',
  AMAT: 'Applied Materials',
  GEV: 'GE Vernova',
  RDDT: 'Reddit',
  NOK: 'Nokia',
  LRCX: 'Lam Research',
  EBAY: 'eBay',
  VST: 'Vistra',
  ZM: 'Zoom',
  NOW: 'ServiceNow',
  SMCI: 'Supermicro',
  CVX: 'Chevron',
  GLW: 'Corning',
  SNOW: 'Snowflake',
  MELI: 'MercadoLibre',
  XIAOMI: 'Xiaomi',
  SHEIN: 'Shein',
  UNITREE: 'Unitree',
  ZHIPU: 'Zhipu',
  MINIMAX: 'MiniMax',
  APP: 'AppLovin',
  TER: 'Teradyne',
  COHR: 'Coherent',
  UMC: 'United Microelectronics',
  IREN: 'IREN',
  CASHCAT: 'Cashcat',
};

/** What people call a market whose own list has no name for it. One that isn't here either has the name `null`, and a screen shows its short name. */
export const NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  `BTC Bitcoin|ETH Ethereum|SOL Solana|XRP XRP|DOGE Dogecoin|HYPE Hyperliquid|BNB BNB|ADA Cardano|AVAX Avalanche|LINK Chainlink|SUI Sui|TON Toncoin|TRX TRON|DOT Polkadot|LTC Litecoin|BCH Bitcoin Cash|NEAR NEAR Protocol|APT Aptos|ARB Arbitrum|OP Optimism|UNI Uniswap|AAVE Aave|ATOM Cosmos|FIL Filecoin|ICP Internet Computer|ETC Ethereum Classic|XLM Stellar|HBAR Hedera|INJ Injective|SEI Sei|TIA Celestia|JUP Jupiter|ENA Ethena|ONDO Ondo|WLD Worldcoin|TAO Bittensor|RENDER Render|FET Artificial Superintelligence|LDO Lido|CRV Curve|MKR Maker|SKY Sky|PENDLE Pendle|DYDX dYdX|GMX GMX|SNX Synthetix|COMP Compound|IMX Immutable|STX Stacks|RUNE THORChain|KAS Kaspa|XMR Monero|ZEC Zcash|DASH Dash|ALGO Algorand|GALA Gala|SAND The Sandbox|APE ApeCoin|BLUR Blur|ENS Ethereum Name Service|PYTH Pyth|JTO Jito|STRK Starknet|ZRO LayerZero|ZK ZKsync|EIGEN EigenCloud|MORPHO Morpho|VIRTUAL Virtuals|AIXBT aixbt|TRUMP Official Trump|MELANIA Melania|PENGU Pudgy Penguins|FARTCOIN Fartcoin|FART Fartcoin|kPEPE Pepe (1000)|kBONK Bonk (1000)|kSHIB Shiba Inu (1000)|kFLOKI Floki (1000)|WIF dogwifhat|POPCAT Popcat|PUMP Pump|BERA Berachain|KAITO Kaito|IP Story|S Sonic|MNT Mantle|POL Polygon|PAXG PAX Gold|XAUT Tether Gold|WLFI World Liberty|XPL Plasma|ASTER Aster|MON Monad|MEGA MegaETH|LIT Lighter|ZORA Zora|SPX SPX6900|PURR Purr|DYM Dymension|AR Arweave|GRT The Graph|ORDI ORDI|MINA Mina|IOTA IOTA|NEO NEO|CAKE PancakeSwap|SUSHI SushiSwap|ETHFI ether.fi|TSLA Tesla|NVDA NVIDIA|AAPL Apple|MSFT Microsoft|GOOGL Alphabet|AMZN Amazon|META Meta|AMD AMD|INTC Intel|MU Micron|PLTR Palantir|COIN Coinbase|MSTR Strategy|CRCL Circle|NFLX Netflix|ORCL Oracle|TSM TSMC|AVGO Broadcom|BABA Alibaba|GME GameStop|RIVN Rivian|COST Costco|LLY Eli Lilly|SNDK SanDisk|SKHX SK Hynix|SMSN Samsung|HYUNDAI Hyundai|IONQ IonQ|NBIS Nebius|GPRO GoPro|ARM Arm|ASML ASML|DELL Dell|IBM IBM|CRWV CoreWeave|RKLB Rocket Lab|MRVL Marvell|SPACEX SpaceX|OURA Oura|SP500 S&P 500|US500 S&P 500|USA500 S&P 500|USTECH US Tech 100|XYZ100 US Tech 100|SMALL2000 US Small Cap 2000|JP225 Japan 225|KR200 Korea 200|NIFTY India 50|VIX Volatility|MAG7 Magnificent 7|SPCX SpaceX|SKHY SK Hynix|SOXL Semiconductors 3x|KIOXIA Kioxia|EWY South Korea|EWJ Japan|BX Blackstone|LITE Lumentum|DRAM Memory Chips|URNM Uranium Miners|USAR USA Rare Earth|GOLD Gold|SILVER Silver|COPPER Copper|PALLADIUM Palladium|PLATINUM Platinum|ALUMINIUM Aluminium|OIL Oil|USOIL US Oil|CL US Oil|BRENTOIL Brent Oil|NATGAS Natural Gas|GAS Natural Gas|HO Diesel|CORN Corn|WHEAT Wheat|EUR Euro|GBP British Pound|JPY Japanese Yen|KRW Korean Won|DXY US Dollar Index`
    .split('|')
    .map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]),
);

/** What a person says, what we answer, and for what. The words are looked up from their first three letters. */
const TAGS: readonly [words: string, why: string, symbols: string][] = [
  ['korea korean', 'Korean company', 'SKHX SKHY SMSN HYUNDAI'],
  ['korea korean kospi', 'Korean shares', 'KR200 EWY KORU'],
  ['korea korean', 'Korean money', 'KRW'],
  ['japan japanese', 'Japanese company', 'KIOXIA SOFTBANK'],
  ['japan japanese nikkei', 'Japanese shares', 'JP225 EWJ'],
  ['japan japanese', 'Japanese money', 'JPY'],
  ['china chinese', 'Chinese company', 'BABA XIAOMI CXMT UNITREE ZHIPU MINIMAX GIGADEV'],
  ['taiwan taiwanese', 'Taiwanese company', 'TSM UMC'],
  ['taiwan', 'Taiwanese shares', 'EWT'],
  ['brazil brazilian', 'Brazilian shares', 'EWZ'],
  ['india indian', 'Indian shares', 'NIFTY'],
  ['dutch netherlands europe', 'Dutch company', 'ASML'],
  ['europe european', 'Money of the euro area', 'EUR'],
  ['england british uk sterling', 'British money', 'GBP'],
  ['ai artificial intelligence', 'AI company', 'ANT ANTH ANTHROPIC OAI OPENAI ZHIPU MINIMAX'],
  ['ai artificial intelligence', 'Makes chips for AI', 'NVDA AMD AVGO TSM'],
  ['ai artificial intelligence', 'Runs computers for AI', 'CRWV NBIS'],
  ['ai artificial intelligence', 'AI coin', 'TAO FET RENDER VIRTUAL'],
  ['claude', 'Makes Claude', 'ANT ANTH ANTHROPIC'],
  ['chatgpt gpt', 'Makes ChatGPT', 'OAI OPENAI'],
  [
    'chips semiconductors',
    'Chip company',
    'NVDA AMD INTC MU AVGO MRVL ARM ASML TSM SKHX SKHY SMSN SNDK KIOXIA QCOM AMAT LRCX UMC TER CXMT GIGADEV',
  ],
  ['chips semiconductors', 'Chip shares', 'SOXL SOXS SMH DRAM'],
  ['memory', 'Makes memory chips', 'MU SKHX SKHY SMSN SNDK KIOXIA CXMT'],
  ['google youtube android', 'Owns Google', 'GOOGL'],
  ['facebook instagram whatsapp', 'Owns Facebook and Instagram', 'META'],
  ['iphone mac', 'Makes the iPhone', 'AAPL'],
  ['windows xbox', 'Makes Windows', 'MSFT'],
  ['cars electric', 'Car maker', 'TSLA RIVN HYUNDAI'],
  ['elon musk', 'Run by Elon Musk', 'TSLA SPCX SPACEX'],
  ['space rockets', 'Space company', 'SPCX SPACEX RKLB'],
  ['starlink', 'Runs Starlink', 'SPCX SPACEX'],
  ['robots', 'Makes robots', 'UNITREE'],
  ['games gaming', 'Games company', 'RBLX TTWO GME'],
  ['gold', 'Follows gold', 'PAXG XAUT XAUT0'],
  ['oil energy', 'Oil company', 'CVX'],
  ['oil energy', 'Energy shares', 'XLE'],
  ['energy', 'Energy', 'CL BRENTOIL NATGAS HO'],
  ['uranium nuclear', 'Uranium', 'URNM'],
  ['nasdaq', 'Follows the Nasdaq 100', 'XYZ100 USTECH TQQQ'],
  ['america american us usa wall street', 'US shares', 'SP500 US500 USA500 XYZ100 USTECH SMALL2000'],
  ['bonds interest rates treasury', 'US government debt', 'TLT 10Y 2Y'],
  ['fear vix', 'Expected swings of US shares', 'VIX'],
  ['banks', 'Bank shares', 'KRE'],
  ['dollar', 'The dollar against other money', 'DXY'],
  ['meme memecoin joke', 'Meme coin', 'DOGE kSHIB kPEPE kBONK kFLOKI WIF FARTCOIN PENGU TRUMP MELANIA POPCAT MOODENG BRETT PURR'],
  ['dog', 'Dog coin', 'DOGE kSHIB kBONK kFLOKI WIF'],
  ['cat', 'Cat coin', 'POPCAT PURR CASHCAT'],
  ['trump', 'The Trump family’s project', 'WLFI'],
  ['private privacy anonymous', 'Private payments', 'XMR ZEC DASH'],
  ['exchange', 'Coin of an exchange', 'BNB HYPE UNI CAKE SUSHI DYDX GMX'],
  ['lending loans', 'Lends and borrows', 'AAVE COMP MORPHO'],
  ['bitcoin', 'Holds a lot of bitcoin', 'MSTR'],
  ['bitcoin crypto', 'Crypto exchange', 'COIN'],
  ['medicine drugs health', 'Makes medicine', 'LLY MRNA'],
];
/** By ticker: every word it answers to, with the reason. */
export const SAID: ReadonlyMap<string, readonly { word: string; why: string }[]> = (() => {
  const out = new Map<string, { word: string; why: string }[]>();
  for (const [words, why, symbols] of TAGS)
    for (const symbol of symbols.split(' ')) {
      const have = out.get(symbol) ?? [];
      for (const word of words.split(' ')) have.push({ word, why });
      out.set(symbol, have);
    }
  return out;
})();
/** Other spellings of the thing itself. No reason is needed: it is what they asked for. */
export const ALSO: Readonly<Record<string, string>> = {
  xbt: 'BTC',
  satoshi: 'BTC',
  ether: 'ETH',
  etherium: 'ETH',
  ripple: 'XRP',
  matic: 'POL',
  shib: 'kSHIB',
  pepe: 'kPEPE',
  bonk: 'kBONK',
  floki: 'kFLOKI',
  microstrategy: 'MSTR',
  crude: 'CL',
  wti: 'CL',
  brent: 'BRENTOIL',
  spx500: 'SP500',
  spy: 'SP500',
  's&p': 'SP500',
  sp: 'SP500',
  qqq: 'XYZ100',
  gas: 'NATGAS',
  yen: 'JPY',
  eur: 'EUR',
  kospi200: 'KR200',
  nikkei225: 'JP225',
};
/** A whole group by its word. */
export const GROUPS: Readonly<Record<string, Group>> = {
  crypto: 'crypto',
  cryptos: 'crypto',
  coins: 'crypto',
  stocks: 'stock',
  shares: 'stock',
  equities: 'stock',
  companies: 'stock',
  index: 'index',
  indexes: 'index',
  indices: 'index',
  metals: 'metal',
  metal: 'metal',
  commodities: 'commodity',
  commodity: 'commodity',
  currencies: 'currency',
  currency: 'currency',
  forex: 'currency',
  fx: 'currency',
};

/** For what can't be owned here, the second sentence says what a trade is. It matters more than anything else about it. */
const TRADED: Readonly<Record<Group, string | null>> = {
  crypto: null,
  stock: 'You trade its price here: you don’t own a share, so there is no dividend and no vote.',
  index: 'You trade its price here: you don’t own the shares in it.',
  metal: 'You trade its price here: you don’t own any metal.',
  commodity: 'This contract has no physical delivery.',
  currency: 'You trade its price here: you don’t hold the money itself.',
};
const ABOUT: Readonly<Record<string, string>> = Object.fromEntries(
  `BTC|Digital money that no company or state runs, and the first of its kind.|There will never be more than 21 million of them.
ETH|The coin of Ethereum, a network that runs programs nobody can switch off.|Every use of the network is paid in it.
SOL|The coin of Solana, a network built for many fast and cheap payments.|Every use of the network is paid in it.
HYPE|The coin of Hyperliquid, the exchange network these markets run on.|It pays for the network, and holding it at stake lowers fees there.
XRP|The coin of the XRP Ledger, a network made for payments.|Much of it is held by the company Ripple.
DOGE|A coin that started as a joke about a dog and stayed.|New ones are made for ever, so there is no upper limit.
ADA|The coin of Cardano, a network for payments and programs.|Every use of the network is paid in it.
AVAX|The coin of Avalanche, a network on which others can build their own.|Every use of the network is paid in it.
LINK|The coin of Chainlink, which brings prices and other facts from outside to blockchains.|Those who deliver the facts are paid in it.
SUI|The coin of Sui, a network for payments and programs.|Every use of the network is paid in it.
LTC|An early copy of Bitcoin with faster blocks.|There will never be more than 84 million of them.
BCH|A coin that split off from Bitcoin in 2017 to fit more payments in a block.|There will never be more than 21 million of them.
BNB|The coin of BNB Chain, which the exchange Binance started.|It pays for that network and lowers fees at Binance.
DOT|The coin of Polkadot, a network that connects other networks.|Holders vote on its rules.
NEAR|The coin of NEAR, a network for payments and programs.|Every use of the network is paid in it.
TRX|The coin of TRON, a network much used to send digital dollars.|Every use of the network is paid in it.
UNI|The coin of Uniswap, an exchange that runs as a program.|Holders vote on its rules.
AAVE|The coin of Aave, a program through which people lend and borrow coins.|Holders vote on its rules.
XMR|Digital money that hides who paid whom and how much.|Many exchanges don’t list it for that reason.
ZEC|Digital money that can hide who paid whom.|There will never be more than 21 million of them.
TAO|The coin of Bittensor, a network that pays people for useful AI work.|There will never be more than 21 million of them.
ENA|The coin of Ethena, which makes a digital dollar called USDe.|Holders vote on its rules.
ONDO|The coin of Ondo, which puts shares and government bonds on blockchains.|Owning it gives no share in those.
WLD|The coin of World, a project that proves people are human by a scan of the eye.|Sam Altman helped to start it.
PAXG|A token that stands for one fine troy ounce of gold, kept by the company Paxos.|Its price follows gold.
PURR|A cat coin, one of the first on Hyperliquid.|It has no use beyond that.
kPEPE|A thousand PEPE, a coin about a cartoon frog.|It has no use beyond that.
kSHIB|A thousand Shiba Inu, a coin about a dog.|It began as an answer to Dogecoin.
ANT|The AI company that makes Claude.
OAI|The AI company that makes ChatGPT.
NVDA|An American company whose chips run most of today’s AI.
TSLA|An American maker of electric cars and batteries.
AAPL|The American company behind the iPhone and the Mac.
MSFT|The American company behind Windows, Office and the Azure cloud.
GOOGL|The American company that owns Google, YouTube and Android.
AMZN|An American company with the largest online shop and cloud service in the West.
META|The American company behind Facebook, Instagram and WhatsApp.
AMD|An American designer of chips for computers, games and AI.
INTC|An American company that designs and makes chips.
MU|An American maker of memory chips.
SNDK|An American maker of storage chips and memory cards.
SKHX|A Korean maker of memory chips.
SMSN|A Korean company that makes phones, screens and memory chips.
HYUNDAI|A Korean car maker.
TSM|A Taiwanese company that makes the chips others design.
ASML|A Dutch company whose machines print the most advanced chips.
PLTR|An American company whose software helps armies and companies use their data.
COIN|An American exchange for crypto.
MSTR|An American company known for the large amount of bitcoin it owns.
HOOD|An American app to trade shares and crypto.
CRCL|The American company behind the digital dollar USDC.
SPCX|The American company that flies the Falcon rockets and runs Starlink.
NFLX|An American company that streams films and series.
BABA|A Chinese company with large online shops and a cloud service.
LLY|An American maker of medicine, known for its weight-loss drugs.
SOXL|A fund that aims at three times the daily move of American chip shares. Over more than a day its result can differ a lot from three times.
SP500|The shares of about 500 of the largest American companies, in one number.
XYZ100|About 100 large companies of the American Nasdaq exchange, most of them in technology, in one number.
JP225|The shares of 225 large Japanese companies, in one number.
KR200|The shares of 200 large Korean companies, in one number.
EWY|A fund that holds the shares of Korean companies.
GOLD|The price of one troy ounce of gold.
SILVER|The price of one troy ounce of silver.
COPPER|A metal in every cable, watched as a sign of how busy the world is.
CL|American crude oil.
BRENTOIL|Crude oil from the North Sea, the yardstick for most of the world’s oil.
NATGAS|American natural gas, used to heat homes and make electricity.
EUR|The price of one euro in dollars.
GBP|The price of one British pound in dollars.
JPY|The Japanese yen against the dollar.`
    .split('\n')
    .map((line) => [line.slice(0, line.indexOf('|')), line.slice(line.indexOf('|') + 1)]),
);
/** Tickers of the same thing at another venue. */
const SAME: Readonly<Record<string, string>> = {
  ANTH: 'ANT',
  ANTHROPIC: 'ANT',
  OPENAI: 'OAI',
  SPACEX: 'SPCX',
  SKHY: 'SKHX',
  US500: 'SP500',
  USA500: 'SP500',
  USTECH: 'XYZ100',
};

export function aboutOf(symbol: string, group: Group): readonly [string, string] | null {
  const [first, second] = (ABOUT[symbol] ?? ABOUT[SAME[symbol] ?? ''] ?? '').split('|');
  const last = second ?? TRADED[group];
  return first && last ? [first, last] : null;
}
