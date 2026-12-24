import type { Amount } from '@intafaced/ledger-client/money';

export function floorTo(value: Amount, step: Amount): Amount {
  if (step <= 0n) return value;
  return (value / step) * step;
}
