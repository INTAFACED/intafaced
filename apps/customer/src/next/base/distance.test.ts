import { expect, it } from 'vitest';
import { farTold, highestFirst } from './distance.ts';

it('tells orders close by apart, which all read 0.0% before', () => {
  expect(['49152', '49151', '49149'].map((at) => farTold('49170', at, '1'))).toEqual(['$18', '$19', '$21']);
  expect(farTold('0.82741', '0.82700', '0.00001')).toBe('$0.00041');
  expect(farTold('49170', '49170', '1')).toBe('$0');
  expect(farTold('49170.4', '49170', '1')).toBe('<$1');
});
it('says a share from a tenth of a percent on', () => {
  expect(farTold('49170', '49120.83', '1')).toBe('0.1%');
  expect(farTold('100', '104.25', '0.01')).toBe('4.3%');
  expect(farTold('100', '99.91', '0.01')).toBe('$0.09');
  expect(farTold('100', '250', '0.01')).toBe('>99%');
  expect(farTold('0', '250', '0.01')).toBeNull();
});
it('keeps labels in the order of their prices when they share a pixel', () => {
  const as = (v: number): { v: number; at: number } => ({ v, at: 244 });
  expect(highestFirst([as(49149), as(49152), as(49151), as(49170)]).map((x) => x.v)).toEqual([49170, 49152, 49151, 49149]);
});
