import { randomBytes } from 'node:crypto';
import { isExplicitDevOrTest } from '@intafaced/config';
import { getAddress as toChecksum, hashMessage, recoverMessageAddress, type Address, type Hex } from 'viem';
import { fromAnotherChain, type ChainIdentity } from '../chain/identity.js';

export const LISTING_CHALLENGE_TTL_UNSET = 'protocol.listing.challenge_ttl_unset' as const;
export const LISTING_NONCE_UNKNOWN = 'protocol.listing.nonce_unknown' as const;
export const LISTING_NONCE_USED = 'protocol.listing.nonce_used' as const;
export const LISTING_CHALLENGE_EXPIRED = 'protocol.listing.challenge_expired' as const;
export const LISTING_NOT_OWNER = 'protocol.listing.not_owner' as const;
export const LISTING_OWNER_UNKNOWN = 'protocol.listing.owner_unknown' as const;

export type ListingRefusalCode =
  | typeof LISTING_CHALLENGE_TTL_UNSET
  | typeof LISTING_NONCE_UNKNOWN
  | typeof LISTING_NONCE_USED
  | typeof LISTING_CHALLENGE_EXPIRED
  | typeof LISTING_NOT_OWNER
  | typeof LISTING_OWNER_UNKNOWN;

export class ListingRefusedError extends Error {
  constructor(
    readonly code: ListingRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'ListingRefusedError';
  }
}

export const ERC1271_MAGIC = '0x1626ba7e' as const;

const TTL_MIN_SECONDS = 30;
const TTL_MAX_SECONDS = 3600;

export function challengeTtlFromSetting(raw: string | undefined, rawAppEnv: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  const test = /^TEST:/i.exec(value);
  if (test && !isExplicitDevOrTest(rawAppEnv))
    throw new Error(
      `PROTOCOL_LISTING_CHALLENGE_TTL_SECONDS is a TEST value but APP_ENV=${rawAppEnv ?? '(unset)'} is not the local test stack. Refusing to boot.`,
    );
  const digits = test ? value.slice(test[0].length) : value;
  if (!/^\d+$/.test(digits)) throw new Error(`PROTOCOL_LISTING_CHALLENGE_TTL_SECONDS must be whole seconds, got "${value}"`);
  const seconds = Number(digits);
  if (seconds < TTL_MIN_SECONDS || seconds > TTL_MAX_SECONDS)
    throw new Error(`PROTOCOL_LISTING_CHALLENGE_TTL_SECONDS must be ${TTL_MIN_SECONDS} to ${TTL_MAX_SECONDS} seconds, got ${seconds}`);
  return seconds;
}

export interface ListingChallenge {
  readonly nonce: string;
  readonly chainId: number;
  readonly token: Address;
  readonly message: string;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  readonly genesisHash: Hex | null;
}

export interface OwnershipProof {
  readonly chainId: number;
  readonly token: Address;
  readonly signer: Address;
  readonly nonce: string;
  readonly messageHash: Hex;
  readonly signature: Hex;
  readonly blockNumber: bigint;
  readonly genesisHash: Hex;
  readonly verifiedAt: Date;
}

export interface ListingStore {
  putChallenge(challenge: Omit<ListingChallenge, 'usedAt'>): Promise<void>;
  findChallenge(nonce: string): Promise<ListingChallenge | null>;
  consume(nonce: string, usedAt: Date, proof: Omit<OwnershipProof, 'verifiedAt'>): Promise<boolean>;
  pruneExpired(before: Date): Promise<void>;
  spend(nonce: string, usedAt: Date): Promise<void>;
}

export interface OwnershipChain {
  readonly chainId: number;
  identity(): Promise<ChainIdentity>;
  owner(token: Address): Promise<{ owner: Address; blockNumber: bigint } | null>;
  hasCode(account: Address, blockNumber: bigint): Promise<boolean>;
  isValidSignature(account: Address, hash: Hex, signature: Hex, blockNumber: bigint): Promise<Hex | null>;
}

const ownerUnknown = () =>
  new ListingRefusedError(
    LISTING_OWNER_UNKNOWN,
    'This token contract names no owner that can be read, so ownership cannot be proven. Nothing is guessed.',
  );

function challengeMessage(args: { chainId: number; token: Address; nonce: string; issuedAt: Date; expiresAt: Date }): string {
  return [
    'INTAFACED — prove you control this token',
    '',
    'Signing this proves you control the wallet that owns the token below, so you can request an update to its listed',
    'information. It moves no funds and grants no approval.',
    '',
    `token: ${toChecksum(args.token)}`,
    `chain id: ${args.chainId}`,
    `nonce: ${args.nonce}`,
    `issued at: ${args.issuedAt.toISOString()}`,
    `expires at: ${args.expiresAt.toISOString()}`,
  ].join('\n');
}

export const PRUNE_GRACE_MS = 10 * 60 * 1000;

export async function issueChallenge(
  store: ListingStore,
  chain: OwnershipChain,
  ttlSeconds: number | null,
  token: Address,
  now: Date,
  nonce: string = randomBytes(16).toString('hex'),
): Promise<Omit<ListingChallenge, 'usedAt'>> {
  if (ttlSeconds === null)
    throw new ListingRefusedError(LISTING_CHALLENGE_TTL_UNSET, 'The ownership challenge lifetime is not set, so no challenge is issued.');
  if (!(await chain.owner(token))) throw ownerUnknown();
  await store.pruneExpired(new Date(now.getTime() - PRUNE_GRACE_MS));
  const { chainId, genesisHash } = await chain.identity();
  const issuedAt = new Date(now.getTime());
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const challenge = { nonce, chainId, genesisHash, token: toChecksum(token), issuedAt, expiresAt, message: '' };
  const stored = { ...challenge, message: challengeMessage(challenge) };
  await store.putChallenge(stored);
  return stored;
}

export async function verifyOwnership(
  store: ListingStore,
  chain: OwnershipChain,
  input: { nonce: string; signature: Hex },
  now: Date,
): Promise<OwnershipProof> {
  const challenge = await store.findChallenge(input.nonce);
  const identity = await chain.identity();
  if (!challenge || challenge.chainId !== identity.chainId || fromAnotherChain(challenge.genesisHash, identity))
    throw new ListingRefusedError(LISTING_NONCE_UNKNOWN, 'This challenge was not issued here. Ask for a new one.');
  if (challenge.usedAt) throw new ListingRefusedError(LISTING_NONCE_USED, 'This challenge was already used. Ask for a new one.');
  if (now.getTime() >= challenge.expiresAt.getTime())
    throw new ListingRefusedError(LISTING_CHALLENGE_EXPIRED, 'This challenge has expired. Ask for a new one.');

  const read = await chain.owner(challenge.token);
  if (!read) throw ownerUnknown();
  if ((await chain.identity()).genesisHash !== identity.genesisHash)
    throw new ListingRefusedError(LISTING_NONCE_UNKNOWN, 'This challenge was not issued here. Ask for a new one.');
  const owner = toChecksum(read.owner);
  const messageHash = hashMessage(challenge.message);

  let signer: Address | null = null;
  try {
    const recovered = toChecksum(await recoverMessageAddress({ message: challenge.message, signature: input.signature }));
    if (recovered === owner) signer = recovered;
  } catch {
  }
  if (!signer && (await chain.hasCode(owner, read.blockNumber))) {
    const answer = await chain.isValidSignature(owner, messageHash, input.signature, read.blockNumber);
    if (answer?.toLowerCase() === ERC1271_MAGIC) signer = owner;
  }
  if (!signer) {
    await store.spend(challenge.nonce, now);
    throw new ListingRefusedError(LISTING_NOT_OWNER, 'The signature is not from the wallet that owns this token. Ask for a new challenge.');
  }

  const proof = {
    chainId: challenge.chainId,
    token: challenge.token,
    signer,
    nonce: challenge.nonce,
    messageHash,
    signature: input.signature,
    blockNumber: read.blockNumber,
    genesisHash: identity.genesisHash,
  };
  if (!(await store.consume(challenge.nonce, now, proof)))
    throw new ListingRefusedError(LISTING_NONCE_USED, 'This challenge was already used. Ask for a new one.');
  return { ...proof, verifiedAt: now };
}
