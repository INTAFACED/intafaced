/**
 * Made by `node tooling/charts/tradingview.mjs` on 2027-01-02. Never by hand: run it again, it takes some twelve minutes.
 * Each of these was found on TradingView's own public page under this very name, and opened that day at the same price as at Hyperliquid.
 */
/** Their name for each list of Hyperliquid's. */
export const EXCHANGES: Readonly<Record<string, string>> = { '': 'HYPERLIQUID', 'xyz:': 'HIP3XYZ' };
/** Futures. There each is called by its coin in capitals and `USDC.P`: kPEPE is KPEPEUSDC.P. */
export const FUTURES =
  'AAVE ADA AERO ALGO APT ARB AVAX BANANA BCH BNB BTC CASHCAT CHIP CRV DASH DOGE ENA ETH ETHFI FARTCOIN GRAM HBAR HYPE ICP INJ JUP LINK LIT LTC MON NEAR ONDO PAXG PENGU POL PONS POPCAT PUMP RENDER S SKY SOL STRK STX SUI TAO TIA TRUMP TRX TURBO UNI USELESS VVV WLD WLFI XLM XMR XPL XRP ZEC ZRO kBONK kFLOKI kLUNC kNEIRO kPEPE kSHIB xyz:AAPL xyz:AMD xyz:AMZN xyz:ANT xyz:AVGO xyz:BRENTOIL xyz:CL xyz:COIN xyz:COPPER xyz:CRCL xyz:DRAM xyz:EUR xyz:EWY xyz:GOLD xyz:GOOGL xyz:INTC xyz:IREN xyz:JP225 xyz:JPY xyz:KORU xyz:META xyz:MSFT xyz:MSTR xyz:MU xyz:NATGAS xyz:NBIS xyz:NVDA xyz:PALLADIUM xyz:PLATINUM xyz:PLTR xyz:PURRDAT xyz:SILVER xyz:SKHY xyz:SMSN xyz:SNDK xyz:SNXX xyz:SOXL xyz:SOXS xyz:SP500 xyz:SPCX xyz:STX xyz:TLT xyz:TSLA xyz:TSM xyz:USAR xyz:XYZ100';
/** Coins to own: our market, then their name for it. */
export const SPOT =
  'DRV-USDC=DRVUSDC HXMR-USDC=HXMRUSDC HYPE-USDC=HYPEUSDC KNTQ-USDC=KNTQUSDC ONEAR-USDC=ONEARUSDC PURR-USDC=PURRUSDC UBTC-USDC=BTCUSDC UETH-USDC=ETHUSDC UPUMP-USDC=UPUMPUSDC USOL-USDC=SOLUSDC UZEC-USDC=ZECUSDC XMR2-USDC=XMR2USDC';
