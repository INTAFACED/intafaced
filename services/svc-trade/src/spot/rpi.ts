import { TradeError } from './types.js';

const RPI_FLAGS = ['rpi', 'retailPriceImprovement', 'priceImprovement'] as const;

export function refuseRetailPriceImprovement(body: unknown): void {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return;
  const asked = RPI_FLAGS.find((key) => Object.hasOwn(body, key));
  if (asked === undefined) return;
  throw new TradeError(
    `retail price improvement is not available: priority class not specified (${asked} is not accepted on any order)`,
    'trade.rpi_unavailable',
  );
}
