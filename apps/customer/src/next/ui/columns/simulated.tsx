/**
 * That the money isn't real, once and quietly, on the account itself: where the trading account opens and at the head of Money. Nothing else carries
 * it, and nothing at all does on the real exchange.
 */
import type { JSX } from 'react';
import { usePart } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';

export const SIMULATED = 'Simulated funds';
export function useSimulated(plug: Plug): boolean {
  const as = usePart(plug.who, (who) => who.as);
  return 'value' in as && as.value === 'person' && plug.mode === 'practice' && !plug.borrowed;
}
export const Simulated = ({ plug, as: Tag = 'p' }: { plug: Plug; as?: 'p' | 'small' }): JSX.Element | null =>
  useSimulated(plug) ? <Tag>{SIMULATED}</Tag> : null;
