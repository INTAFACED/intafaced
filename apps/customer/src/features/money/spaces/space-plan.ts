import { SCALE, compare, dec, ratio, str, type Scaled } from '../../../data/decimal';

const CENT = SCALE / 100n;
const WEEKS_A_YEAR = 52n;
const MONTHS_A_YEAR = 12n;

const PACES = [
  [1n, 2n],
  [1n, 1n],
  [3n, 2n],
  [2n, 1n],
  [3n, 1n],
] as const;

export type SpacePlan = {
  left: string;
  month: string;
  week: string;
  rows: { add: string; total: string; share: string | null }[];
  paces: { month: string; months: number; chosen: boolean }[];
};

const upToCent = (value: Scaled, parts: Scaled): Scaled => {
  const unit = CENT * parts;
  return ((value + unit - 1n) / unit) * CENT;
};

export function spacePlan(input: { target: string; saved: string; months: number }): SpacePlan | null {
  const target = dec(input.target);
  const saved = dec(input.saved === '' ? '0' : input.saved);
  if (target === null || saved === null || saved < 0n || compare(target, saved) <= 0) return null;
  const left = target - saved;
  const months = BigInt(input.months);
  const month = upToCent(left, months);
  let total = saved;
  const rows = Array.from({ length: input.months }, () => {
    const add = target - total < month ? target - total : month;
    total += add;
    const share = ratio(total, target);
    return { add: str(add), total: str(total), share: share === null ? null : str(share) };
  });
  const paces = PACES.map(([times, over]) => {
    const amount = upToCent(month * times, over);
    return { month: str(amount), months: Number((left + amount - 1n) / amount), chosen: amount === month };
  }).filter((pace, index, all) => all.findIndex((one) => one.month === pace.month) === index);
  return { left: str(left), month: str(month), week: str(upToCent(left * MONTHS_A_YEAR, months * WEEKS_A_YEAR)), rows, paces };
}
