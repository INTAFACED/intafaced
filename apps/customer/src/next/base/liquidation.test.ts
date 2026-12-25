// Catches: "none" shown for an open trade whose liquidation price couldn't be read, instead of saying it is unknown.
import { expect, it } from 'vitest';
import type { Position } from '../plug.ts';
import { liquidationOf } from './liquidation.ts';

type LiqPosition = Pick<Position, 'liquidation' | 'noLiquidation' | 'unread'>;
const position = (more: Partial<LiqPosition> = {}): LiqPosition => ({
  liquidation: more.liquidation ?? null,
  ...(more.noLiquidation !== undefined ? { noLiquidation: more.noLiquidation } : {}),
  ...(more.unread !== undefined ? { unread: more.unread } : {}),
});

it('tells a price, no liquidation at this size, and an unread liquidation apart', () => {
  expect(liquidationOf(position({ liquidation: '42000' }))).toEqual({ is: 'price', price: '42000' });
  expect(liquidationOf(position({ noLiquidation: true }))).toEqual({ is: 'none' });
  expect(liquidationOf(position())).toEqual({ is: 'unknown' });
  expect(liquidationOf(position({ noLiquidation: false }))).toEqual({ is: 'unknown' });
});

it('never reports a price or "none" when liquidation is marked unread', () => {
  expect(liquidationOf(position({ liquidation: '42000', unread: ['liquidation'] }))).toEqual({ is: 'unknown' });
  expect(liquidationOf(position({ noLiquidation: true, unread: ['liquidation'] }))).toEqual({ is: 'unknown' });
  // Other unread fields don't hide a known liquidation state.
  expect(liquidationOf(position({ liquidation: '42000', unread: ['paid'] }))).toEqual({ is: 'price', price: '42000' });
  expect(liquidationOf(position({ noLiquidation: true, unread: ['paid'] }))).toEqual({ is: 'none' });
});
