import { isExplicitDevOrTest } from '@intafaced/config';
import { getAddress as toChecksum, isAddress, verifyMessage, type Address, type Hex } from 'viem';
import { createSiweMessage, generateSiweNonce } from 'viem/siwe';
import type { VenueWalletAction } from '@intafaced/contracts/protocol-venue-wallet';
import type { EmbeddedWalletStore } from '../embedded-wallet/embedded.js';
import {
  WALLET_CHALLENGE_INVALID,
  WALLET_SESSION_ORIGIN_UNLISTED,
  WALLET_SESSION_UNSET,
  WALLET_SIGNATURE_NOT_OWNER,
  seal,
  unseal,
  type WalletSessionSetting,
} from '../address-book/session.js';

export const VENUE_CONNECTION_TTL_UNSET = 'protocol.venue_connection_ttl_unset' as const;
export const WALLET_SANCTIONS_UNSET = 'protocol.wallet_sanctions_unset' as const;
export const WALLET_SANCTIONED = 'protocol.wallet_sanctioned' as const;
export const VENUE_CHALLENGE_USED = 'protocol.venue_challenge_used' as const;
export const VENUE_CONNECTION_NONE = 'protocol.venue_connection_none' as const;
export const VENUE_CONNECTION_EXPIRED = 'protocol.venue_connection_expired' as const;

export type VenueConnectionRefusalCode =
  | typeof WALLET_SESSION_UNSET
  | typeof WALLET_SESSION_ORIGIN_UNLISTED
  | typeof WALLET_CHALLENGE_INVALID
  | typeof WALLET_SIGNATURE_NOT_OWNER
  | typeof VENUE_CONNECTION_TTL_UNSET
  | typeof WALLET_SANCTIONS_UNSET
  | typeof WALLET_SANCTIONED
  | typeof VENUE_CHALLENGE_USED
  | typeof VENUE_CONNECTION_NONE
  | typeof VENUE_CONNECTION_EXPIRED;

export class VenueConnectionRefusedError extends Error {
  constructor(
    readonly code: VenueConnectionRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'VenueConnectionRefusedError';
  }
}

export const VENUE_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const signableUntil = (issuedAt: number, expiresAt: number) =>
  Math.min(issuedAt + VENUE_CHALLENGE_TTL_MS, issuedAt + Math.floor((expiresAt - issuedAt) / 2));
const VENUE_CONNECTION_TTL_MIN_SECONDS = 30;
const VENUE_CONNECTION_TTL_MAX_SECONDS = 30 * 86_400;

const WALLET_SANCTIONS_REVIEWED_EMPTY = 'none';

export interface WalletSanctionsList {
  readonly addresses: ReadonlySet<string>;
}

function testValueFor(name: string, value: string, rawAppEnv: string | undefined): string {
  const test = /^TEST:/i.exec(value);
  if (!test) return value;
  if (!isExplicitDevOrTest(rawAppEnv))
    throw new Error(`${name} is a TEST value but APP_ENV=${rawAppEnv ?? '(unset)'} is not the local test stack. Refusing to boot.`);
  return value.slice(test[0].length).trim();
}

export function walletSanctionsFromSetting(raw: string | undefined, rawAppEnv: string | undefined): WalletSanctionsList | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  const text = testValueFor('PROTOCOL_WALLET_SANCTIONS', value, rawAppEnv);
  if (text.toLowerCase() === WALLET_SANCTIONS_REVIEWED_EMPTY) return { addresses: new Set() };
  const entries = text
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries)
    if (!isAddress(entry, { strict: false }))
      throw new Error(`PROTOCOL_WALLET_SANCTIONS has "${entry}", which is not an EVM address. Refusing to boot.`);
  if (entries.length === 0) return null;
  return { addresses: new Set(entries.map((entry) => entry.toLowerCase())) };
}

export function venueConnectionTtlFromSetting(raw: string | undefined, rawAppEnv: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  const digits = testValueFor('PROTOCOL_VENUE_CONNECTION_TTL_SECONDS', value, rawAppEnv);
  if (!/^\d+$/.test(digits))
    throw new Error(`PROTOCOL_VENUE_CONNECTION_TTL_SECONDS must be whole seconds, got "${value}". Refusing to boot.`);
  const seconds = Number(digits);
  if (!Number.isInteger(seconds) || seconds < VENUE_CONNECTION_TTL_MIN_SECONDS || seconds > VENUE_CONNECTION_TTL_MAX_SECONDS)
    throw new Error(
      `PROTOCOL_VENUE_CONNECTION_TTL_SECONDS must be a whole number of seconds from ${VENUE_CONNECTION_TTL_MIN_SECONDS} to ${VENUE_CONNECTION_TTL_MAX_SECONDS}. Refusing to boot.`,
    );
  return seconds;
}

function screenWallet(list: WalletSanctionsList | null, address: string): void {
  if (!list)
    throw new VenueConnectionRefusedError(
      WALLET_SANCTIONS_UNSET,
      'The wallet sanctions list is not set, so no wallet can be screened or connected. Nothing was connected.',
    );
  if (list.addresses.has(address.toLowerCase()))
    throw new VenueConnectionRefusedError(
      WALLET_SANCTIONED,
      'This wallet is on the sanctions list, so it cannot be connected or used. Nothing was connected.',
    );
}

export interface VenueConnectionRecord {
  readonly userId: string;
  readonly chainId: number;
  readonly address: Address;
  readonly connectedAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export interface NewVenueConnection {
  readonly userId: string;
  readonly chainId: number;
  readonly address: Address;
  readonly nonce: string;
  readonly connectedAt: Date;
  readonly expiresAt: Date;
}

export const venueConnectKey = (chainId: number, nonce: string) => `venue-connect:${chainId}:${nonce}`;

export interface VenueWalletLookupInput {
  readonly userId: string;
  readonly chainId: number;
  readonly address: Address;
  readonly checksummed?: boolean;
}

export type VenueWalletLookupResult =
  { readonly kind: 'connection'; readonly record: VenueConnectionRecord } | { readonly kind: 'embedded'; readonly address: Address } | null;

export interface VenueConnectionStore {
  open(input: NewVenueConnection): Promise<VenueConnectionRecord | null>;
  list(userId: string, chainId: number): Promise<VenueConnectionRecord[]>;
  find(userId: string, chainId: number, address: Address): Promise<VenueConnectionRecord | null>;
  findConnectionOrEmbedded?(input: VenueWalletLookupInput): Promise<VenueWalletLookupResult>;
  canLookupEmbedded?(embedded: Pick<EmbeddedWalletStore, 'find'>): boolean;
  revoke(userId: string, chainId: number, address: Address, at: Date): Promise<boolean>;
}

export class MemoryVenueConnectionStore implements VenueConnectionStore {
  readonly rows = new Map<string, VenueConnectionRecord>();
  readonly spent = new Set<string>();
  private key = (userId: string, chainId: number, address: string) => `${userId}:${chainId}:${address.toLowerCase()}`;

  async open(input: NewVenueConnection): Promise<VenueConnectionRecord | null> {
    const idem = venueConnectKey(input.chainId, input.nonce);
    if (this.spent.has(idem)) return null;
    this.spent.add(idem);
    const row: VenueConnectionRecord = {
      userId: input.userId,
      chainId: input.chainId,
      address: input.address,
      connectedAt: input.connectedAt,
      expiresAt: input.expiresAt,
      revokedAt: null,
    };
    this.rows.set(this.key(input.userId, input.chainId, input.address), row);
    return row;
  }
  async list(userId: string, chainId: number): Promise<VenueConnectionRecord[]> {
    return [...this.rows.values()]
      .filter((r) => r.userId === userId && r.chainId === chainId && r.revokedAt === null)
      .sort((a, b) => b.connectedAt.getTime() - a.connectedAt.getTime());
  }
  async find(userId: string, chainId: number, address: Address): Promise<VenueConnectionRecord | null> {
    return this.rows.get(this.key(userId, chainId, address)) ?? null;
  }
  async revoke(userId: string, chainId: number, address: Address, at: Date): Promise<boolean> {
    const k = this.key(userId, chainId, address);
    const row = this.rows.get(k);
    if (!row || row.revokedAt !== null) return false;
    this.rows.set(k, { ...row, revokedAt: at });
    return true;
  }
}

export interface VenueConnectionDeps {
  chainId: () => number;
  store: VenueConnectionStore;
  session: () => WalletSessionSetting | null;
  ttlSeconds: () => number | null;
  sanctions: () => WalletSanctionsList | null;
}

interface ChallengeFields {
  readonly userId: string;
  readonly address: Address;
  readonly chainId: number;
  readonly origin: string;
  readonly nonce: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

const statement = (expiresAt: number) =>
  `Connect this wallet to your INTAFACED account until ${new Date(expiresAt).toISOString()}, to trade and to pay from it. ` +
  'INTAFACED receives no key and cannot move this wallet’s funds; you sign every payment in this wallet yourself.';

function venueConnectionMessage(fields: ChallengeFields): string {
  const origin = new URL(fields.origin);
  return createSiweMessage({
    domain: origin.host,
    address: fields.address,
    statement: statement(fields.expiresAt),
    uri: origin.origin,
    version: '1',
    chainId: fields.chainId,
    nonce: fields.nonce,
    issuedAt: new Date(fields.issuedAt),
    expirationTime: new Date(fields.expiresAt),
  });
}

function requireSession(setting: WalletSessionSetting | null): WalletSessionSetting {
  if (!setting)
    throw new VenueConnectionRefusedError(
      WALLET_SESSION_UNSET,
      'Wallet messages are not configured (secret or origins unset), so no wallet can be connected.',
    );
  return setting;
}
function requireTtl(seconds: number | null): number {
  if (seconds === null)
    throw new VenueConnectionRefusedError(
      VENUE_CONNECTION_TTL_UNSET,
      'How long a wallet connection lasts is not set, so no wallet can be connected.',
    );
  return seconds;
}

export interface VenueChallenge {
  readonly message: string;
  readonly challenge: string;
  readonly expiresAt: Date;
}

export function issueVenueChallenge(
  deps: VenueConnectionDeps,
  input: { userId: string; address: string; origin: string },
  now: Date = new Date(),
): VenueChallenge {
  const session = requireSession(deps.session());
  const ttl = requireTtl(deps.ttlSeconds());
  let origin: string;
  try {
    origin = new URL(input.origin).origin;
  } catch {
    origin = '';
  }
  if (!origin || !session.origins.includes(origin))
    throw new VenueConnectionRefusedError(WALLET_SESSION_ORIGIN_UNLISTED, 'Wallet messages are not written for this page’s origin.');
  const address = toChecksum(input.address.toLowerCase());
  screenWallet(deps.sanctions(), address);
  const fields: ChallengeFields = {
    userId: input.userId,
    address,
    chainId: deps.chainId(),
    origin,
    nonce: generateSiweNonce(),
    issuedAt: now.getTime(),
    expiresAt: now.getTime() + ttl * 1000,
  };
  const challenge = seal(session.secret, 'venue-challenge', {
    u: fields.userId,
    a: fields.address,
    c: fields.chainId,
    o: fields.origin,
    n: fields.nonce,
    i: fields.issuedAt,
    e: fields.expiresAt,
  });
  return { message: venueConnectionMessage(fields), challenge, expiresAt: new Date(fields.expiresAt) };
}

function readChallenge(secret: string, token: string): ChallengeFields | null {
  const p = unseal(secret, 'venue-challenge', token);
  if (!p) return null;
  const { u, a, c, o, n, i, e } = p;
  if (typeof u !== 'string' || typeof a !== 'string' || typeof c !== 'number' || typeof o !== 'string' || typeof n !== 'string')
    return null;
  if (typeof i !== 'number' || typeof e !== 'number' || e <= i) return null;
  return { userId: u, address: a as Address, chainId: c, origin: o, nonce: n, issuedAt: i, expiresAt: e };
}

export async function openVenueConnection(
  deps: VenueConnectionDeps,
  input: { userId: string; challenge: string; signature: string },
  now: Date = new Date(),
): Promise<VenueConnectionRecord> {
  const session = requireSession(deps.session());
  const fields = readChallenge(session.secret, input.challenge);
  const t = now.getTime();
  if (
    !fields ||
    fields.userId !== input.userId ||
    fields.chainId !== deps.chainId() ||
    t >= signableUntil(fields.issuedAt, fields.expiresAt) ||
    !session.origins.includes(fields.origin)
  )
    throw new VenueConnectionRefusedError(WALLET_CHALLENGE_INVALID, 'This connect message is not valid any more. Ask for a new one.');
  let verified = false;
  try {
    verified = await verifyMessage({ address: fields.address, message: venueConnectionMessage(fields), signature: input.signature as Hex });
  } catch {
    verified = false;
  }
  if (!verified) throw new VenueConnectionRefusedError(WALLET_SIGNATURE_NOT_OWNER, 'The signature does not come from this wallet address.');
  screenWallet(deps.sanctions(), fields.address);
  const opened = await deps.store.open({
    userId: fields.userId,
    chainId: fields.chainId,
    address: fields.address,
    nonce: fields.nonce,
    connectedAt: now,
    expiresAt: new Date(fields.expiresAt),
  });
  if (!opened)
    throw new VenueConnectionRefusedError(
      VENUE_CHALLENGE_USED,
      'This connect message was already used. Connecting again needs a new signature.',
    );
  return opened;
}

export type VenueConnectionStatus = 'live' | 'expired' | 'blocked';
export function connectionStatus(row: VenueConnectionRecord, now: Date, sanctions: WalletSanctionsList | null): VenueConnectionStatus {
  if (!sanctions || sanctions.addresses.has(row.address.toLowerCase())) return 'blocked';
  return now.getTime() < row.expiresAt.getTime() ? 'live' : 'expired';
}

export async function assertVenueConnectionLive(
  deps: VenueConnectionDeps,
  input: { userId: string; address: string },
  now: Date = new Date(),
): Promise<VenueConnectionRecord> {
  const address = toChecksum(input.address.toLowerCase());
  const row = await deps.store.find(input.userId, deps.chainId(), address);
  if (!row || row.revokedAt !== null)
    throw new VenueConnectionRefusedError(VENUE_CONNECTION_NONE, 'This wallet is not connected to your account. Connect it first.');
  screenWallet(deps.sanctions(), row.address);
  if (connectionStatus(row, now, deps.sanctions()) === 'expired')
    throw new VenueConnectionRefusedError(
      VENUE_CONNECTION_EXPIRED,
      'This wallet’s connection has expired. Sign again in the wallet to connect it before any signed action.',
    );
  return row;
}

export async function authorizeVenueAction(
  deps: VenueConnectionDeps,
  input: { userId: string; address: string; action: VenueWalletAction },
  now: Date = new Date(),
): Promise<{ address: string; action: VenueWalletAction; live: true; expiresAt: string }> {
  const row = await assertVenueConnectionLive(deps, input, now);
  return { address: row.address, action: input.action, live: true, expiresAt: row.expiresAt.toISOString() };
}

interface LiveVenueWallet {
  readonly address: string;
  readonly live: true;
  readonly expiresAt: string | null;
}
async function checkNormalizedVenueWalletLive(
  deps: VenueConnectionDeps & { embedded?: Pick<EmbeddedWalletStore, 'find'> },
  input: { readonly userId: string; readonly address: Address; readonly lower: string },
  now: Date,
): Promise<LiveVenueWallet> {
  return (await standingOf(deps, input, now)).live;
}
/** `since`: when this very connection was made. Each new one has another, also of the same wallet. Null: the wallet we made for them, which needs none. */
async function standingOf(
  deps: VenueConnectionDeps & { embedded?: Pick<EmbeddedWalletStore, 'find'> },
  input: { readonly userId: string; readonly address: Address; readonly lower: string },
  now: Date,
): Promise<{ readonly live: LiveVenueWallet; readonly since: Date | null }> {
  const { userId, address, lower } = input;
  screenWallet(deps.sanctions(), address);
  const chainId = deps.chainId();
  let row: VenueConnectionRecord | null;
  let embeddedAddress: Address | null = null;
  if (
    deps.embedded &&
    deps.store.findConnectionOrEmbedded &&
    (deps.store.canLookupEmbedded ? deps.store.canLookupEmbedded(deps.embedded) : true)
  ) {
    const found = await deps.store.findConnectionOrEmbedded({ userId, chainId, address, checksummed: true });
    if (found?.kind === 'connection') {
      row = found.record;
    } else {
      row = null;
      embeddedAddress = found?.kind === 'embedded' ? found.address : null;
    }
  } else {
    row = await deps.store.find(userId, chainId, address);
    if (!row) {
      const embedded = await deps.embedded?.find(userId);
      if (embedded && embedded.address.toLowerCase() === lower) {
        embeddedAddress = embedded.address;
      }
    }
  }
  if (row) {
    if (row.revokedAt !== null) {
      throw new VenueConnectionRefusedError(VENUE_CONNECTION_NONE, 'This wallet is not connected to your account. Connect it first.');
    }
    if (connectionStatus(row, now, deps.sanctions()) !== 'expired') {
      return { live: { address: row.address, live: true, expiresAt: row.expiresAt.toISOString() }, since: row.connectedAt };
    }
    throw new VenueConnectionRefusedError(
      VENUE_CONNECTION_EXPIRED,
      'This wallet’s connection has expired. Sign again in the wallet to connect it before any signed action.',
    );
  }
  if (embeddedAddress !== null) {
    return { live: { address: embeddedAddress, live: true, expiresAt: null }, since: null };
  }
  throw new VenueConnectionRefusedError(VENUE_CONNECTION_NONE, 'This wallet is not connected to your account. Connect it first.');
}

export async function checkVenueWalletLive(
  deps: VenueConnectionDeps & { embedded?: Pick<EmbeddedWalletStore, 'find'> },
  input: { userId: string; address: string },
  now: Date = new Date(),
): Promise<{ address: string; live: true; expiresAt: string | null }> {
  const lower = input.address.toLowerCase();
  const address = toChecksum(lower);
  return checkNormalizedVenueWalletLive(deps, { userId: input.userId, address, lower }, now);
}
/** As `checkVenueWalletLive`, and under which connection. Whoever signed under one before it signed for nothing now. */
export async function venueWalletSince(
  deps: VenueConnectionDeps & { embedded?: Pick<EmbeddedWalletStore, 'find'> },
  input: { userId: string; address: string },
  now: Date = new Date(),
): Promise<Date | null> {
  const lower = input.address.toLowerCase();
  return (await standingOf(deps, { userId: input.userId, address: toChecksum(lower), lower }, now)).since;
}

export type MadeWalletStatus = 'live' | 'expired' | 'disconnected' | 'blocked';

export async function madeWalletVerdict(
  deps: VenueConnectionDeps & { embedded?: Pick<EmbeddedWalletStore, 'find'> },
  userId: string,
  now: Date = new Date(),
): Promise<{ address: string; status: MadeWalletStatus } | null> {
  const made = await deps.embedded?.find(userId);
  if (!made) return null;
  const lower = made.address.toLowerCase();
  const address = toChecksum(lower);
  try {
    await checkNormalizedVenueWalletLive(deps, { userId, address, lower }, now);
    return { address, status: 'live' };
  } catch (err) {
    if (!(err instanceof VenueConnectionRefusedError)) throw err;
    if (err.code === WALLET_SANCTIONED || err.code === WALLET_SANCTIONS_UNSET) return { address, status: 'blocked' };
    if (err.code === VENUE_CONNECTION_NONE) return { address, status: 'disconnected' };
    if (err.code === VENUE_CONNECTION_EXPIRED) return { address, status: 'expired' };
    throw err;
  }
}

export function screenVenueWalletAddress(
  deps: Pick<VenueConnectionDeps, 'sanctions'>,
  input: { address: string },
): { address: string; clear: true } {
  const address = toChecksum(input.address.toLowerCase());
  screenWallet(deps.sanctions(), address);
  return { address, clear: true };
}
