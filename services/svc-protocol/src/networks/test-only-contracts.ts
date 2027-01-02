import { isZeroAddress } from '../chain/availability.js';
import { chainIsMainnet } from './registry.js';

/** The settings that name one of our own contracts which nobody outside has audited yet. Each stays on test networks. */
const TEST_ONLY_CONTRACTS = [
  'PROTOCOL_FACTORY_ADDRESS',
  'PROTOCOL_IMPLEMENTATION_ADDRESS',
  'PROTOCOL_AMM_FACTORY_ADDRESS',
  'PROTOCOL_PQ_FACTORY_ADDRESS',
  'PROTOCOL_P2P_ESCROW_ADDRESS',
  'PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS',
] as const;

export type TestOnlyContracts = Record<(typeof TEST_ONLY_CONTRACTS)[number], string>;

/** A network the registry doesn't list counts as a real one. Blank settings start anywhere. */
export function assertContractsOnTestNetwork(
  settings: TestOnlyContracts & { PROTOCOL_CHAIN_ID: number },
  networks: ReadonlyArray<{ chainId: number; kind: string }>,
): void {
  if (!chainIsMainnet(settings.PROTOCOL_CHAIN_ID, networks)) return;
  const set = TEST_ONLY_CONTRACTS.filter((name) => !isZeroAddress(settings[name]));
  if (set.length === 0) return;
  throw new Error(
    `${set.join(', ')} may be set on a test network only, and chain ${settings.PROTOCOL_CHAIN_ID} is not one. Refusing to boot.`,
  );
}
