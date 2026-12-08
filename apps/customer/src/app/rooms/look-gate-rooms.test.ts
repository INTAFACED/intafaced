import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { rooms } from '../navigation';

// The look gate's own list, read in Node as the gate reads it.
const sweepRoutes = (): string[] =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { sweepRoutes } from '../../tooling/ci/look-gate/rooms.mjs'; console.log(JSON.stringify(sweepRoutes()))",
      ],
      { encoding: 'utf8' },
    ),
  );

describe('the look gate opens every room (#14328)', () => {
  it('has every room in the room table with a fixed address as a target', () => {
    const targets = new Set(sweepRoutes());
    const fixed = rooms.map((room) => room.path).filter((path) => !/[:*]/.test(path));
    expect(fixed.length).toBeGreaterThan(300);
    expect(fixed.filter((path) => !targets.has(path))).toEqual([]);
  });
});
