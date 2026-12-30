/** What people call the biggest coins. These are known even when the exchange's list cannot be read. */
const NICKNAMES: Readonly<Record<string, string>> = {
  bitcoin: 'BTC',
  btc: 'BTC',
  ethereum: 'ETH',
  etherum: 'ETH',
  etherium: 'ETH',
  bitcon: 'BTC',
  bittcoin: 'BTC',
  bitcoins: 'BTC',
  solona: 'SOL',
  ether: 'ETH',
  eth: 'ETH',
  solana: 'SOL',
  sol: 'SOL',
  dogecoin: 'DOGE',
  doge: 'DOGE',
  xrp: 'XRP',
  hype: 'HYPE',
  bnb: 'BNB',
  avax: 'AVAX',
  link: 'LINK',
  chainlink: 'LINK',
  ripple: 'XRP',
  hyperliquid: 'HYPE',
  avalanche: 'AVAX',
  ada: 'ADA',
  cardano: 'ADA',
  litecoin: 'LTC',
  ltc: 'LTC',
  polkadot: 'DOT',
  sui: 'SUI',
  aptos: 'APT',
  arbitrum: 'ARB',
  tron: 'TRX',
  trx: 'TRX',
  uniswap: 'UNI',
  aave: 'AAVE',
  zcash: 'ZEC',
  zec: 'ZEC',
  monero: 'XMR',
  xmr: 'XMR',
  stellar: 'XLM',
  xlm: 'XLM',
  bittensor: 'TAO',
  tao: 'TAO',
  fartcoin: 'FARTCOIN',
  toncoin: 'TON',
  celestia: 'TIA',
  injective: 'INJ',
  ethena: 'ENA',
  filecoin: 'FIL',
  worldcoin: 'WLD',
  jupiter: 'JUP',
  lido: 'LDO',
  cosmos: 'ATOM',
  algorand: 'ALGO',
  hedera: 'HBAR',
  starknet: 'STRK',
  polygon: 'POL',
  optimism: 'OP',
};

/** The reader's own words that are often written in capitals. A coin with such a name needs the "$". */
const OURS = new Set('rsi ema sma ma macd atr usd usdc usdt tp sl buy sell long short stop and or not on in at the'.split(' '));

/**
 * Words that could stand where a coin stands and mean something else: "buy near the low", "buy on Mon". A coin with such a name is only taken
 * when it stands out, as "NEAR" or "$NEAR". The first lines are names the exchange had on 30 December 2026, the rest what it may list one day.
 */
const ORDINARY = new Set(
  `near move not me alt gas people super usual stable w s ar io op met mon pump lit dash meme useless baby layer sky chip gram hyper mega
   prove init nil zen comp ace ape bio cc sand grass cake goat turbo render blur banana virtual saga purr neo anime syrup
   more some it now low high up down all any one two day week month year time buy sell long short price rise fall drop dip top bottom trend
   market coin token money profit loss cash gold oil silver stock stocks win big small fast slow early late first last next new old good bad
   best only just again still open close volume average line cross back out over under big half double entry exit size limit order signal
   wait hold run jump crash moon pop red green candle chart hour minute target risk safe`.split(/\s+/),
);

/** Stands before the name of a coin that stood out in the text. The reader turns everything into small letters, and this stays. */
const MARK = '\uE000';
/** The words without it, for whoever wrote them. */
export const unmarked = (text: string): string => text.replaceAll(MARK, '');

/** `name`: the coin it can be, where that has to be asked. */
export type CoinFound = { readonly coin: string } | { readonly ask: string; readonly name: string };

/** Finds coins in a text by the names the exchange has for them. Where a name could be an ordinary word, it asks. */
export class CoinNames {
  private readonly bySmall: ReadonlyMap<string, string>;

  /** As the exchange writes them. */
  readonly all: readonly string[];

  constructor(listed: readonly string[]) {
    // A market of another exchange inside this one is called "xyz:GOLD". It has other fees, so the lab does not test it.
    this.all = listed;
    this.bySmall = new Map(listed.filter((name) => /^[A-Za-z0-9]{1,20}$/.test(name)).map((name) => [name.toLowerCase(), name]));
  }

  /** The text with a mark before every coin that stands out: after a "$", in capitals, or as a pair such as "near-perp" or "NEARUSDT". */
  mark(text: string): string {
    const isShouted = !/[a-z]/.test(text);
    return text.replace(
      /(?<![\w.$])(\$?)([A-Za-z0-9]{1,24}(?:[-/](?:usdt|usdc|usd|perp))?)(?!\w)/gi,
      (all: string, dollar: string, word: string) => {
        const base = this.bySmall.has(word.toLowerCase()) ? word : word.replace(/[-/]?(usdt|usdc|usd|perp)$/i, '');
        const name = this.bySmall.get(base.toLowerCase()) ?? NICKNAMES[base.toLowerCase()];
        if (name === undefined || /^\d+$/.test(base)) return all;
        const inCapitals = base === name && !isShouted && !OURS.has(base.toLowerCase());
        return dollar !== '' || base !== word || inCapitals ? `${MARK}${base}` : all;
      },
    );
  }

  /** A coin as a word of the text that nobody can take for another word. */
  sure(name: string): string {
    return `${MARK}${name.toLowerCase()}`;
  }

  /** What a word of the marked text, in small letters, says about the market. */
  find(word: string): CoinFound | null {
    const small = unmarked(word);
    const [nickname, name] = [NICKNAMES[small], this.bySmall.get(small)];
    if (nickname !== undefined) return { coin: nickname };
    if (name === undefined) {
      const many = this.bySmall.get(`k${small}`);
      if (many === undefined || !/^k[A-Z]/.test(many)) return null;
      return {
        name: many,
        ask: `the exchange trades ${many.slice(1)} a thousand at a time and calls that ${many}, so its price is 1,000 times higher. If you mean that, write $${many}`,
      };
    }
    if (word === small && (ORDINARY.has(small) || OURS.has(small)))
      return { ask: `"${small}" is also an ordinary word. If you mean the coin, write $${name}`, name };
    return { coin: name };
  }
}
