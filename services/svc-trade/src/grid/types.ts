export type GridOrderStatus = 'open' | 'filled' | 'partial' | 'cancelled';
export const gridClientOrderId = (botId: string, level: number, side: 'buy' | 'sell', cycle: number): string =>
  `grid:${botId}:${level}:${side === 'buy' ? 'b' : 's'}${cycle}`;
