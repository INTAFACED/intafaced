import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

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

describe('the wallet pages on the desk kit (#13339)', () => {
  it('puts /wallet, /wallet/embedded, /wallet/send and /wallet/venue in the look gate', () => {
    expect(sweepRoutes()).toEqual(expect.arrayContaining(['/wallet', '/wallet/embedded', '/wallet/send', '/wallet/venue']));
  });
});
