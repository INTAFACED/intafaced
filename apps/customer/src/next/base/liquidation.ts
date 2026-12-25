/**
 * Whether an open trade has a liquidation price, has none at this size, or couldn't be read.
 * A null price alone never means "none": only `noLiquidation: true` without an unread liquidation flag does.
 */
import type { Dec, Position } from '../plug.ts';

export type LiquidationState = { readonly is: 'price'; readonly price: Dec } | { readonly is: 'none' } | { readonly is: 'unknown' };

export function liquidationOf(p: Pick<Position, 'liquidation' | 'noLiquidation' | 'unread'>): LiquidationState {
  if (p.unread?.includes('liquidation')) return { is: 'unknown' };
  if (p.liquidation !== null) return { is: 'price', price: p.liquidation };
  if (p.noLiquidation === true) return { is: 'none' };
  return { is: 'unknown' };
}
