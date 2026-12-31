import type { TestIdea as Test } from '../../../plug/rooms/ai.ts';

export function sentence(p: Test): string {
  if (p.rule === 'sma_above_hold')
    return `Buy ${p.market} on the 1 minute chart when the ${p.fast} SMA is above the ${p.slow} SMA, stop at ${p.stopPercent}%. Start with $${p.money} and use $${p.order} per trade.`;
  const average = p.rule === 'ema_cross' ? 'EMA' : 'SMA';
  return `Buy ${p.market} on the 1 hour chart when the ${p.fast} ${average} crosses above the ${p.slow} ${average}, sell when it crosses back below, stop at ${p.stopPercent}%. Start with $${p.money} and use $${p.order} per trade.`;
}
