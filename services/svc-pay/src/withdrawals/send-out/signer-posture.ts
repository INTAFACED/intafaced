import { RAIL_POSTURE_ENFORCED_ENVS } from '../../rails/posture.js';

export const PAY_TEST_WITHDRAW_SIGNER_NETWORKS_ENV = 'PAY_TEST_WITHDRAW_SIGNER_NETWORKS';

export const SIGNED_SEND_RAIL = 'crypto-native';

const TEST_SIGNER_ENVS: readonly string[] = ['dev', 'test'];

const NETWORK_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface WithdrawSignerPosture {
  readonly appEnv: string;
  readonly testNetworks: ReadonlySet<string>;
}

export const NO_WITHDRAW_SIGNER: WithdrawSignerPosture = Object.freeze({ appEnv: '', testNetworks: new Set<string>() });

export function assertWithdrawSignerPosture(env: Record<string, string | undefined> = process.env): WithdrawSignerPosture {
  const appEnv = env.APP_ENV ?? '';
  const raw = env[PAY_TEST_WITHDRAW_SIGNER_NETWORKS_ENV]?.trim() ?? '';
  if (!raw) return { appEnv, testNetworks: new Set() };
  if (!TEST_SIGNER_ENVS.includes(appEnv)) {
    throw new Error(
      `${PAY_TEST_WITHDRAW_SIGNER_NETWORKS_ENV} connects a TEST withdrawal signer, which only APP_ENV dev or test may have ` +
        `(APP_ENV is ${JSON.stringify(env.APP_ENV ?? null)}); refusing to boot`,
    );
  }
  const networks = raw.split(',').map((part) => part.trim());
  if (networks.length > 1) {
    throw new Error(
      `${PAY_TEST_WITHDRAW_SIGNER_NETWORKS_ENV} names ${networks.length} networks; the crypto-native rail is one chain, so at most ` +
        'one network can have a TEST signer; refusing to boot',
    );
  }
  for (const network of networks) {
    if (!NETWORK_ID.test(network)) {
      throw new Error(
        `${PAY_TEST_WITHDRAW_SIGNER_NETWORKS_ENV} names ${JSON.stringify(network)}, which is not a network id; refusing to boot`,
      );
    }
  }
  return { appEnv, testNetworks: new Set(networks) };
}

export function signerFor(posture: WithdrawSignerPosture, rail: string, networkId: string | null | undefined): 'test' | null {
  if (rail !== SIGNED_SEND_RAIL || !networkId) return null;
  if ((RAIL_POSTURE_ENFORCED_ENVS as readonly string[]).includes(posture.appEnv)) return null;
  if (!TEST_SIGNER_ENVS.includes(posture.appEnv)) return null;
  return posture.testNetworks.has(networkId) ? 'test' : null;
}
