import type { Scaled } from '../../../data/decimal';

export type { Scaled };
export { add, compare, dec, SCALE, str, sub, sumOf, times, ZERO } from '../../../data/decimal';

export const div2 = (value: Scaled): Scaled => value / 2n;
