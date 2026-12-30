import type { Address, Hex } from 'viem';
import { getAddress } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { standsNeeded, type Keeper } from './look.js';

const { abi } = loadArtifact('AccountKeeper');

/**
 * What guardians sign: this account, for this new key, with this claim, until then, and whether they want to overrule the main key. For the owner of now
 * it is that they stand with them, in the claim that runs.
 */
export interface Recovery {
  readonly chainId: number;
  readonly account: Address;
  readonly newOwner: Address;
  readonly overrules: boolean;
  readonly claim: string;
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
  /** What was asked for this key and at least one guardian signed, while it can still be used. The newest first. */
  asking(chainId: number, newOwner: Address, now: number): Promise<readonly Omit<Asked, 'chainId' | 'newOwner'>[]>;
}
/** The contract takes no signature for longer than seven days ahead. */
const MOST_AHEAD = 7 * 86_400;
export const VOUCHES_EACH = 20;

const address = z.string().transform((value) => getAddress(value));
const stateSchema = z.object({
  owner: address,
  guardians: z.array(address),
  threshold: z.number(),
  overrule: z.number(),
  claims: z.bigint().transform(String),
});
const hexSchema = z.custom<Hex>((value) => typeof value === 'string' && /^0x[0-9a-fA-F]*$/.test(value));

export interface Vouched {
  readonly claim: string | null;
  readonly threshold: number;
  readonly signatures: readonly Vouch[];
}
const NOTHING: Vouched = { claim: null, threshold: 0, signatures: [] };
type Asked = Omit<Recovery, 'claim'>;

export function vouching(store: VouchStore) {
  async function read({ client, keeper }: Keeper, asked: Asked) {
    const ask = (functionName: string, args: readonly unknown[]) => client.readContract({ address: keeper, abi, functionName, args });
    const state = stateSchema.parse(await ask('accountOf', [asked.account]));
    return { ask, state };
  }
  type Read = Awaited<ReturnType<typeof read>>;
  const digestOf = async ({ ask, state }: Read, { account, newOwner, overrules, deadline }: Asked) =>
    hexSchema.parse(
      await (newOwner === state.owner
        ? ask('standDigest', [account, BigInt(deadline)])
        : ask('recoverDigest', [account, newOwner, overrules, BigInt(deadline)])),
    );
  async function vouched(at: Keeper, asked: Asked): Promise<Vouched> {
    const now = await read(at, asked);
    const { state } = now;
    const { claims: claim } = state;
    const threshold = asked.newOwner === state.owner ? standsNeeded(state) : asked.overrules ? state.overrule : state.threshold;
    if (threshold === 0) return NOTHING;
    // The contract takes none of them any more, so nobody may believe that enough have signed.
    if (Number((await at.client.getBlock()).timestamp) >= asked.deadline) return { ...NOTHING, threshold };
    const kept = (await store.of({ ...asked, claim })).filter(({ signer }) => state.guardians.includes(signer));
    // A guardian whose wallet is a contract can answer otherwise than when they signed. Whoever doesn't count any more isn't counted here either.
    const hash = kept.length > 0 ? await digestOf(now, asked) : '0x';
    const good = await Promise.all(kept.map(({ signer: address, signature }) => at.client.verifyHash({ address, hash, signature })));
    const signatures = kept.filter((_, i) => good[i]);
    signatures.sort((a, b) => (a.signer.toLowerCase() < b.signer.toLowerCase() ? -1 : 1));
    return { claim, threshold, signatures };
  }
  return {
    vouched,
    async asking({ client }: Keeper, chainId: number, newOwner: Address) {
      return store.asking(chainId, newOwner, Number((await client.getBlock()).timestamp));
    },
    /** Null: it is no signature of a guardian of this account for exactly this. */
    async vouch(at: Keeper, asked: Asked, vouch: Vouch): Promise<Vouched | null> {
      const now = await read(at, asked);
      const { state } = now;
      const { timestamp } = await at.client.getBlock();
      const ahead = asked.deadline - Number(timestamp);
      if (state.threshold === 0 || !state.guardians.includes(vouch.signer) || ahead <= 0 || ahead > MOST_AHEAD) return null;
      const digest = await digestOf(now, asked);
      // Also a guardian whose wallet is a contract, the way the contract itself asks it.
      const { signer, signature } = vouch;
      if (!(await at.client.verifyHash({ address: signer, hash: digest, signature }))) return null;
      if (!(await store.add({ ...asked, claim: state.claims }, vouch, VOUCHES_EACH))) return null;
      return vouched(at, asked);
    },
  };
}
