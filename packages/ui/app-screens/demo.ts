/**
 * TEST data for the APP system's built screens: TEST network, test USDC, invented prices. Every screen shows the TEST
 * bar. Amounts are decimal strings; a chart's walk is drawn only from the demo shape.
 */
export const DEMO = {
  total: '12480.52',
  today: '184.20',
  start: '12296.32',
  wallet: '4210.00',
  trading: '7520.52',
  spending: '750.00',
} as const;

export type Mover = { market: string; name: string; price: string; change: string; volume: string; decimals: number; seed: number };

export const MOVERS: readonly Mover[] = [
  { market: 'SOL-PERP', name: 'Solana', price: '96.42', change: '5.62', volume: '412', decimals: 2, seed: 3 },
  { market: 'BTC-PERP', name: 'Bitcoin', price: '46923.0', change: '2.14', volume: '2840', decimals: 1, seed: 7 },
  { market: 'PURR/USDC', name: 'Purr, spot', price: '4.5342', change: '1.08', volume: '18', decimals: 4, seed: 11 },
  { market: 'xyz:GOLD-PERP', name: 'Gold', price: '4012.8', change: '-0.84', volume: '96', decimals: 1, seed: 5 },
  { market: 'ETH-PERP', name: 'Ethereum', price: '1449.80', change: '-1.31', volume: '1530', decimals: 2, seed: 2 },
  { market: 'xyz:XYZ100-PERP', name: 'Index', price: '28039.0', change: '0.62', volume: '64', decimals: 1, seed: 13 },
  { market: 'xyz:TSLA-PERP', name: 'Tesla, tokenised', price: '389.24', change: '-2.10', volume: '121', decimals: 2, seed: 17 },
  { market: 'xyz:AAPL-PERP', name: 'Apple, tokenised', price: '330.98', change: '-0.05', volume: '77', decimals: 2, seed: 19 },
];

export const POSITIONS = [
  { market: 'BTC-PERP', side: 'Long 5×', size: '0.150 BTC', pnl: '+256.95', pct: '▲ 3.79%', trend: 'gain' },
  { market: 'ETH-PERP', side: 'Short 3×', size: '2.00 ETH', pnl: '+64.60', pct: '▲ 2.18%', trend: 'gain' },
  { market: 'SOL-PERP', side: 'Long 10×', size: '40 SOL', pnl: '−93.20', pct: '▼ 2.36%', trend: 'loss' },
] as const;

export const ACTIVITY = [
  { what: 'Deposit to trading account', when: 'Today, 14:32', amount: '−2,000.00', status: 'Completed', icon: 'deposit' },
  { what: 'BTC-PERP long opened', when: 'Today, 09:05', amount: '−2.71', status: 'Fee paid', icon: 'trade' },
  { what: 'Received USDC', when: 'Yesterday, 18:40', amount: '+1,500.00', status: 'Completed', icon: 'receive' },
  { what: 'Funding paid, ETH-PERP', when: '9 Dec, 08:00', amount: '−0.84', status: 'Settled', icon: 'clock' },
  { what: 'Sent USDC', when: '8 Dec, 21:12', amount: '−250.00', status: 'Completed', icon: 'send' },
] as const;

/** A signed two-place change as hundredths, so movers sort without a float. */
export const hundredths = (change: string): bigint => BigInt(change.replace('.', ''));
