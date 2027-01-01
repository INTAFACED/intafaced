import { expect, it } from 'vitest';
import { networkFrom } from './start.js';

const REAL = { APP_ENV: 'prod', HL_NETWORK: 'mainnet', REAL_MONEY_TALLY_FILE: '/nowhere-at-all/tally.sqlite' };
const no = async (env: Record<string, string>) =>
  await networkFrom(env).then(
    () => 'started',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

// Catches: the real exchange as the default, or a start of it that goes round the lock, its tally or APP_ENV.
it('names its network, and the real one never starts without the lock', async () => {
  for (const wrong of ['', 'real', 'Mainnet', 'testnet,mainnet']) expect(await no({ ...REAL, HL_NETWORK: wrong })).toMatch(/HL_NETWORK is/);
  expect((await networkFrom({ HL_NETWORK: 'testnet' })).network.venueId).toBe('hyperliquid-testnet');
  for (const tally of ['', ':memory:']) expect(await no({ ...REAL, REAL_MONEY_TALLY_FILE: tally })).toMatch(/outlives this process/);
  const here = { ...REAL, REAL_MONEY_TALLY_FILE: `${process.env.TMPDIR ?? '/tmp'}/intafaced-start-${process.pid}/tally.sqlite` };
  for (const appEnv of ['', 'dev', 'test', 'staging', 'production'])
    expect(await no({ ...here, APP_ENV: appEnv })).toMatch(/APP_ENV exactly "prod"/);
  expect(await no({ ...here, INTAFACED_BETA_POSTURE: 'test-networks' })).toMatch(/beta posture/);
  // On this checkout nothing says which commit it was built from, so prod itself is refused as well.
  expect(await no(here)).toMatch(/does not know the commit/);
});
