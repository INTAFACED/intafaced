// @vitest-environment happy-dom
/** Whole dollars. TEST figures. */
import { expect, it } from 'vitest';
import { rough, whole } from './kit.tsx';

// Catches: "$3,599" on Home for a trade that the desk says is worth $3,599.89, because the cents were cut off (seen on the beta).
it('writes whole dollars to the nearest one, never cut off', () => {
  expect(['3599.89', '20121.4', '12020', '497.5'].map((v) => whole(v))).toEqual(['$3,600', '$20,121', '$12,020', '$498']);
  expect([whole('-968.5', true), rough('250.99'), rough('99.99')]).toEqual(['−$969', '+$251', '+$99.99']);
});
