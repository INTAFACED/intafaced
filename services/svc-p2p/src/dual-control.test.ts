import { describe, expect, it } from 'vitest';
import { DualControlError, requireDualControl } from './dual-control.js';

const OP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONFIRM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

describe('dualControlRefuse', () => {



  it('a padded or same-case confirm id is not a second operator', () => {
    const paddedSame = `  ${OP}  `;
    const differentCase = OP.toUpperCase();
    expect(() => requireDualControl(OP, '')).toThrow(DualControlError);
    expect(() => requireDualControl(OP, '   ')).toThrow(DualControlError);
    expect(() => requireDualControl(OP, paddedSame)).toThrow(DualControlError);
    expect(() => requireDualControl(OP, differentCase)).toThrow(DualControlError);
    expect(() => requireDualControl(` ${OP.toUpperCase()} `, ` ${OP.toLowerCase()} `)).toThrow(DualControlError);
    expect(requireDualControl(OP, `  ${CONFIRM}  `)).toBe(CONFIRM);
    expect(requireDualControl(`  ${OP}  `, `  ${CONFIRM.toUpperCase()}  `)).toBe(CONFIRM.toUpperCase());
  });

});
