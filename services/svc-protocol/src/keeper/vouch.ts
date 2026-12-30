import type { Address, Hex } from 'viem';
import { getAddress } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { Keeper } from './look.js';

const { abi } = loadArtifact('AccountKeeper');

/** What guardians sign: this account, for this new key, in this round, until then. */
export interface Recovery {
  readonly chainId: number;
  readonly account: Address;
  readonly newOwner: Address;
  readonly round: string;
  readonly deadline: number;
}
export interface Vouch {
  readonly signer: Address;
  readonly signature: Hex;
}
/** Kept until the deadline. No name of the person who signed stands beside it. */
export interface VouchStore {
  /** False: this guardian has as many open signatures for this account as one may have. */
  add(recovery: Recovery, vouch: Vouch, most: number): Promise<boolean>;
  of(recovery: Recovery): Promise<readonly Vouch[]>;
}
/** The contract takes no signature for longer than seven days ahead. */
const MOST_AHEAD = 7 * 86_400;
export const VOUCHES_EACH = 20;

const address = z.string().transform((value) => getAddress(value));
const stateSchema = z.object({ guardians: z.array(address), threshold: z.number(), round: z.bigint().transform(String) });
const hexSchema = z.custom<Hex>((value) => typeof value === 'string' && /^0x[0-9a-fA-F]*$/.test(value));

export interface Vouched {
  readonly round: string | null;
  readonly threshold: number;
  readonly signatures: readonly Vouch[];
}
const NOTHING: Vouched = { round: null, threshold: 0, signatures: [] };
type Asked = Omit<Recovery, 'round'>;

export function vouching(store: VouchStore) {
  async function read({ client, keeper }: Keeper, asked: Asked) {
    const ask = (functionName: string, args: readonly unknown[]) => client.readContract({ address: keeper, abi, functionName, args });
    const state = stateSchema.parse(await ask('accountOf', [asked.account]));
    return { ask, state };
  }
  async function vouched(at: Keeper, asked: Asked): Promise<Vouched> {
    const { state } = await read(at, asked);
    if (state.threshold === 0) return NOTHING;
    const { round, threshold } = state;
    // Whoever is no guardian any more would spoil the others: the contract refuses all of them for one.
    const signatures = (await store.of({ ...asked, round })).filter(({ signer }) => state.guardians.includes(signer));
    signatures.sort((a, b) => (a.signer.toLowerCase() < b.signer.toLowerCase() ? -1 : 1));
    return { round, threshold, signatures };
  }
  return {
    vouched,
    /** Null: it is no signature of a guardian of this account for exactly this. */
    async vouch(at: Keeper, asked: Asked, vouch: Vouch): Promise<Vouched | null> {
      const { ask, state } = await read(at, asked);
      const { timestamp } = await at.client.getBlock();
      const ahead = asked.deadline - Number(timestamp);
      if (state.threshold === 0 || !state.guardians.includes(vouch.signer) || ahead <= 0 || ahead > MOST_AHEAD) return null;
      const digest = hexSchema.parse(await ask('recoverDigest', [asked.account, asked.newOwner, BigInt(asked.deadline)]));
      // Also a guardian whose wallet is a contract, the way the contract itself asks it.
      const { signer, signature } = vouch;
      if (!(await at.client.verifyHash({ address: signer, hash: digest, signature }))) return null;
      if (!(await store.add({ ...asked, round: state.round }, vouch, VOUCHES_EACH))) return null;
      return vouched(at, asked);
    },
  };
}
