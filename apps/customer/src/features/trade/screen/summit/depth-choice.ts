import { isRecord } from '@intafaced/contracts/guards';
import type { DepthUnit } from './depth-rows';

export interface DepthChoice {
  readonly view: 'book' | 'ladder';
  readonly group: number | null;
  readonly unit: DepthUnit;
  readonly mine: boolean;
  readonly total: boolean;
  readonly bars: boolean;
  readonly follow: boolean;
}

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const on = (value: unknown) => value !== false;

export function readDepthChoice(kept: unknown): DepthChoice {
  const held = isRecord(kept) ? kept : {};
  return {
    view: held.view === 'ladder' ? 'ladder' : 'book',
    group: whole(held.group) ? held.group : null,
    unit: held.unit === 'quote' ? 'quote' : 'base',
    mine: on(held.mine),
    total: on(held.total),
    bars: on(held.bars),
    follow: on(held.follow),
  };
}

export const TAPE_FLOORS = ['100', '1000', '10000', '100000'] as const;
export const TAPE_LARGE = ['1000', '10000', '50000', '100000', '1000000'] as const;
export interface TapeChoice {
  readonly from: (typeof TAPE_FLOORS)[number] | null;
  readonly large: (typeof TAPE_LARGE)[number] | null;
  readonly unit: DepthUnit;
}

export function readTapeChoice(kept: unknown): TapeChoice {
  const held = isRecord(kept) ? kept : {};
  return {
    from: TAPE_FLOORS.find((floor) => floor === held.from) ?? null,
    large: TAPE_LARGE.find((large) => large === held.large) ?? null,
    unit: held.unit === 'quote' ? 'quote' : 'base',
  };
}
