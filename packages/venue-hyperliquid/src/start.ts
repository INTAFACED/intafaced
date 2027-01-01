import { RealMoneyLock, RealMoneyRefusedError, TallyFile } from '@intafaced/real-money-lock';
import { HL_TESTNET } from './network.js';
import { HL_MAINNET } from './real-network.js';
import { startHyperliquidVenueServer, type StartHyperliquidVenueOptions } from './http-server.js';
import type { HlStart } from './venue.js';

type Settings = Readonly<Record<string, string | undefined>>;

/**
 * Which of the two networks this process is on, decided once. The real one is never the default and never comes without the lock: blank or anything
 * else stops the start. A release that has ended still starts it, so that people can close, cancel and take their money out.
 */
export async function networkFrom(env: Settings): Promise<HlStart> {
  const network = env.HL_NETWORK?.trim() ?? '';
  if (network === 'testnet') return { network: HL_TESTNET };
  if (network !== 'mainnet') throw new Error(`HL_NETWORK is "testnet" or "mainnet", not ${JSON.stringify(network)}`);
  const path = env.REAL_MONEY_TALLY_FILE?.trim() ?? '';
  if (path === '' || path === ':memory:')
    throw new RealMoneyRefusedError('tally_unreadable', 'REAL_MONEY_TALLY_FILE names no file that outlives this process');
  return { network: HL_MAINNET, lock: await RealMoneyLock.open({ tally: new TallyFile(path), env, evenIfEnded: true }) };
}

export async function startFrom(env: Settings, extra: Partial<StartHyperliquidVenueOptions> = {}) {
  const start = await networkFrom(env);
  return await startHyperliquidVenueServer({
    host: '127.0.0.1',
    port: Number(env.HL_VENUE_PORT?.trim() || '8546'),
    appEnv: env.APP_ENV,
    betaPosture: env.INTAFACED_BETA_POSTURE ?? null,
    start,
    ...extra,
  });
}
