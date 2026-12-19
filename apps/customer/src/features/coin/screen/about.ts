const ABOUT: Readonly<Record<string, readonly string[]>> = {
  BTC: [
    'Decentralised digital currency running on its own peer-to-peer network.',
    'People use it to hold value and to send money to anyone, anywhere, at any hour.',
    'Market-priced and volatile.',
  ],
  ETH: [
    'Native asset of Ethereum, a programmable blockchain network.',
    'Pays network fees and is held as a digital asset.',
    'Market-priced and volatile.',
  ],
  USDT: [
    'US-dollar stablecoin targeting $1.00.',
    'Used to hold dollar value and trade across crypto markets.',
    'Counted at $1.00 in your total.',
  ],
  USDC: [
    'US-dollar stablecoin targeting $1.00.',
    'Used to hold dollar value and trade across crypto markets.',
    'Counted at $1.00 in your total.',
  ],
};

export const aboutFor = (asset: string): readonly string[] | null => ABOUT[asset] ?? null;
