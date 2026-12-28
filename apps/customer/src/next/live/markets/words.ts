/** What a market is called, written by hand. What it is, and what else people say for it, stands in `said.ts`. */
import type { Market } from '../../plug';

type Group = Market['group'];

/** Names the market's own list gets wrong, because two things share one ticker, or doesn't have. By the coin, "xyz:STX", or by the ticker. */
export const NAMED: Readonly<Record<string, string>> = {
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
