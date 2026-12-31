import { describe, expect, it } from 'vitest';
import { draftFrom } from '../../src/intake/intake.js';
import { Refusal } from '../../src/refusal.js';

/** What the exchange listed on 30 December 2026. */
const LISTED =
  'BTC ETH ATOM DYDX SOL AVAX BNB APE OP LTC ARB DOGE INJ SUI kPEPE CRV LDO LINK STX CFX GMX SNX XRP BCH APT AAVE COMP WLD YGG TRX kSHIB UNI SEI RUNE ZRO DOT BANANA TRB BIGTIME KAS BLUR TIA BSV ADA MINA POLYX GAS PENDLE FET NEAR MEME ORDI NEO ZEN FIL PYTH SUSHI IMX kBONK GMT SUPER JUP kLUNC RSR GALA JTO ACE WIF CAKE PEOPLE ENS ETC XAI MANTA UMA ONDO ALT ZETA DYM W STRK TAO AR kFLOKI BOME ETHFI ENA MNT TNSR SAGA MERL HBAR POPCAT EIGEN REZ NOT TURBO BRETT IO ZK RENDER POL CELO HMSTR kNEIRO GOAT MOODENG GRASS PURR XLM SAND IOTA ALGO HYPE ME MOVE VIRTUAL PENGU USUAL FARTCOIN AIXBT BIO GRIFFAIN SPX S MORPHO TRUMP MELANIA ANIME VVV BERA LAYER KAITO NIL PAXG BABY WCT HYPER ZORA INIT NXPC SOPH RESOLV SYRUP PUMP PROVE XPL WLFI LINEA SKY ASTER AVNT STBL 0G HEMI 2Z ZEC MON MET MEGA CC ICP AERO STABLE FOGO LIT XMR AXS DASH SKR AZTEC CHIP GRAM CASHCAT PONS USELESS XTEN'.split(
    ' ',
  );
const REST = 'on the 1 hour chart when the 14 RSI falls below 30. Sell when it rises above 60. Use a 3% stop and $200 per trade.';
const all = (text: string, listed: readonly string[] = LISTED) => draftFrom({ from: 'words', text }, listed);
const read = (coin: string, listed: readonly string[] = LISTED) => all(`Buy ${coin} ${REST}`, listed);
/** What a sentence is refused with, or the coin it was understood as. */
const said = (work: () => ReturnType<typeof draftFrom>): string => {
  try {
    return work().strategy.coin;
  } catch (error) {
    if (error instanceof Refusal) return `${error.code}: ${error.problems?.map((p) => p.why).join(' ')}`;
    throw error;
  }
};

describe('every coin the exchange lists can be named', () => {
  it.each(LISTED)('%s, as the exchange writes it and with a $', (coin) => {
    // People write "NOT" in capitals too, so that coin always needs the sign.
    if (coin === 'NOT') expect(said(() => read(coin))).toContain('write $NOT');
    else expect(read(coin).strategy.coin).toBe(coin);
    expect(read(`$${coin}`).strategy.coin).toBe(coin);
    // In small letters it is the same coin, or a question. Never another coin.
    const small = said(() => read(coin.toLowerCase()));
    if (small !== coin) expect(small).toContain(`write $${coin}`);
  });

  it('a name nobody would take for a word needs no capitals', () => {
    for (const coin of ['cashcat', 'xten', 'Pendle', 'wif', '0g', '2z', 'fartcoin'])
      expect(read(coin).strategy.coin).toBe(coin.toUpperCase());
    expect(read('ONDO/USDT').strategy.coin).toBe('ONDO');
    expect(read('near-perp').strategy.coin).toBe('NEAR');
  });

  it('an ordinary word is asked about and never guessed', () => {
    expect(said(() => read('near'))).toBe('lab.not_understood: "near" is also an ordinary word. If you mean the coin, write $NEAR');
    // Nothing stands out where everything is in capitals.
    expect(said(() => all(`BUY MOVE ${REST.toUpperCase()}`))).toContain('write $MOVE');
    // With a coin named, the word is only a word.
    const near = said(() => all('Buy BTC on the 1 hour chart near the 20 EMA, 3% stop, $200 per trade.'));
    expect(near).toContain('lab.not_understood');
    expect(near).not.toContain('$NEAR');
    // "me" in "want me to" is nobody's coin.
    expect(said(() => all('I want to buy when the 14 RSI falls below 30, 3% stop'))).toContain('say the market');
  });

  it('what trades a thousand at a time is said, because its price is another one', () => {
    const pepe = read('PEPE');
    expect(pepe.strategy.coin).toBe('kPEPE');
    expect(pepe.notes.map((n) => n.why)).toContain(
      'PEPE is traded here a thousand at a time, as kPEPE, so its price is 1,000 times higher.',
    );
    expect(read('kpepe').strategy.coin).toBe('kPEPE');
    // A price somebody names for one PEPE would be a thousand times too low.
    expect(said(() => all('Buy PEPE when it falls below 0.00001, sell at 0.00002, 5% stop'))).toContain('1,000');
    expect(all('Buy kPEPE when it falls below 0.01, sell at 0.02, 5% stop').strategy.coin).toBe('kPEPE');
  });

  it('a coin that is not listed is not understood, and without the list the best known ones still are', () => {
    expect(said(() => read('NOSUCH'))).toContain('lab.not_understood');
    expect(read('bitcoin', []).strategy.coin).toBe('BTC');
    expect(read('SOL', []).strategy.coin).toBe('SOL');
    expect(said(() => read('CASHCAT', []))).toContain('lab.not_understood');
  });

  it('a coin that is called like something the reader knows needs the $', () => {
    const listed = [...LISTED, 'RSI', 'STOP'];
    expect(read('BTC', listed).strategy.coin).toBe('BTC');
    expect(read('$RSI', listed).strategy.coin).toBe('RSI');
  });
});
