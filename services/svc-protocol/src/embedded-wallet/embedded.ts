import {
  embeddedWalletKey,
  type EmbeddedProviderOutcome,
  type EmbeddedWalletPasskey,
  type EmbeddedWalletProviderId,
  type ProtocolEmbeddedWalletBackedUp,
  type ProtocolEmbeddedWalletProvider,
  type ProtocolEmbeddedWalletRefusal,
  type ProtocolEmbeddedWalletTicketInput,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { passkeySynced } from '@intafaced/contracts/passkey-synced';
import { getAddress, type Address } from 'viem';
import {
  OWNER_PROVIDER_INFO,
  ProviderRefusedError,
  ProviderUnavailableError,
  testProviderInfo,
  type EmbeddedWalletProviderAdapter,
  type NoPasskeyProvider,
  type EmbeddedWalletSetting,
} from './provider.js';

export const EMBEDDED_PROVIDER_UNSET = 'wallet.embedded_provider_unset' as const;
export const EMBEDDED_PROVIDER_UNWIRED = 'wallet.embedded_provider_unwired' as const;
export const EMBEDDED_PROVIDER_DOWN = 'wallet.embedded_provider_down' as const;
export const EMBEDDED_WALLET_MISMATCH = 'wallet.embedded_wallet_mismatch' as const;

export class EmbeddedWalletRefusedError extends Error {
  constructor(
    readonly code: ProtocolEmbeddedWalletRefusal,
    message: string,
  ) {
    super(message);
    this.name = 'EmbeddedWalletRefusedError';
  }
}

export interface EmbeddedWalletRow {
  readonly userId: string;
  readonly idempotencyKey: string;
  readonly provider: EmbeddedWalletProviderId;
  readonly providerWalletId: string;
  readonly address: Address;
  readonly test: boolean;
  /** The passkey that opens it, as the browser names it. */
  readonly credentialId?: string;
  readonly createdAt: Date;
  readonly backedUpAt?: Date | null;
  /** Every passkey that opens it, as far as anybody told us. */
  readonly passkeys?: readonly KnownPasskey[];
  readonly keyOutAt?: Date | null;
  /** They had something beside it, and nobody asked what. */
  readonly unsaidAt?: Date | null;
  readonly mailBackAt?: Date | null;
}
export interface KnownPasskey {
  readonly credentialId: string;
  /** Whoever keeps it has a copy beside the device. Null: nobody said. */
  readonly synced: boolean | null;
}
/** As many as the provider lets open one wallet are far fewer. */
const MOST_PASSKEYS = 20;
/** With one more, or with what is known of it by now. The newest ones stay. */
export const withPasskey = (all: readonly KnownPasskey[], { credentialId, synced }: KnownPasskey): KnownPasskey[] =>
  [...all.filter((x) => x.credentialId !== credentialId), { credentialId, synced }].slice(-MOST_PASSKEYS);
type Ways = Pick<EmbeddedWalletRow, 'passkeys' | 'backedUpAt' | 'keyOutAt' | 'unsaidAt' | 'mailBackAt'>;
type Noted = Required<Ways> & Pick<EmbeddedWalletRow, 'credentialId'>;
function noted(was: Noted, at: Date, what: ProtocolEmbeddedWalletBackedUp | undefined): Noted {
  switch (what?.with) {
    case 'key':
      return { ...was, keyOutAt: was.keyOutAt ?? at };
    case 'passkey':
      return { ...was, passkeys: withPasskey(was.passkeys, what) };
    // The ones before it are gone, and what nobody named may have been one of them. A key that was written down still opens it.
    case 'new passkey':
      return { ...was, credentialId: what.credentialId, passkeys: withPasskey([], what), unsaidAt: null };
    case 'mail':
      return { ...was, mailBackAt: what.on ? (was.mailBackAt ?? at) : null };
    case undefined:
      return { ...was, unsaidAt: was.unsaidAt ?? at };
  }
}
/** What is noted of a wallet once its owner has done this. It has a second way in only while one of them is there. */
export function backedUp(
  row: Ways & Pick<EmbeddedWalletRow, 'credentialId'>,
  at: Date,
  what: ProtocolEmbeddedWalletBackedUp | undefined,
): Noted {
  const { credentialId, backedUpAt = null, keyOutAt = null, unsaidAt = null, mailBackAt = null } = row;
  const now = noted(
    { ...(credentialId === undefined ? {} : { credentialId }), passkeys: passkeysOf(row), backedUpAt, keyOutAt, unsaidAt, mailBackAt },
    at,
    what,
  );
  const second = now.keyOutAt !== null || now.unsaidAt !== null || now.mailBackAt !== null || now.passkeys.length > 1;
  return { ...now, backedUpAt: second ? (backedUpAt ?? at) : null };
}
/**
 * Since when they can open it without us, for whoever closes their account: a passkey and a mailed code both open it only through this app. What they had
 * before we asked what it was counts as it did then.
 */
export const keptAlone = ({ keyOutAt, unsaidAt }: Pick<EmbeddedWalletRow, 'keyOutAt' | 'unsaidAt'>) => keyOutAt ?? unsaidAt ?? null;
/** Also the one from before they were all noted. */
export const passkeysOf = ({
  credentialId,
  passkeys = [],
}: Pick<EmbeddedWalletRow, 'credentialId' | 'passkeys'>): readonly KnownPasskey[] =>
  credentialId === undefined || passkeys.some((x) => x.credentialId === credentialId)
    ? passkeys
    : [{ credentialId, synced: null }, ...passkeys];

export interface EmbeddedWalletStore {
  find(userId: string): Promise<EmbeddedWalletRow | null>;
  insert(row: EmbeddedWalletRow): Promise<{ row: EmbeddedWalletRow; created: boolean }>;
  /** `what` left out: a page from before we asked. */
  markBackedUp(userId: string, at: Date, what?: ProtocolEmbeddedWalletBackedUp): Promise<EmbeddedWalletRow | null>;
  /** How many people have a wallet whose signatures are paid for. */
  paidFor(): Promise<number>;
}

export class MemoryEmbeddedWalletStore implements EmbeddedWalletStore {
  readonly rows = new Map<string, EmbeddedWalletRow>();
  async find(userId: string) {
    return this.rows.get(embeddedWalletKey(userId)) ?? null;
  }
  async insert(row: EmbeddedWalletRow) {
    const existing = this.rows.get(row.idempotencyKey);
    if (existing) return { row: existing, created: false };
    this.rows.set(row.idempotencyKey, row);
    return { row, created: true };
  }
  async markBackedUp(userId: string, at: Date, what?: ProtocolEmbeddedWalletBackedUp) {
    const row = await this.find(userId);
    if (!row) return null;
    const marked = { ...row, ...backedUp(row, at, what) };
    this.rows.set(row.idempotencyKey, marked);
    return marked;
  }
  async paidFor() {
    return [...this.rows.values()].filter((row) => !row.test).length;
  }
}

export interface EmbeddedWalletDeps {
  store: EmbeddedWalletStore;
  setting: () => EmbeddedWalletSetting;
  /** Only where the beta leaves the passkey out: new wallets are made here, and every TEST wallet signs without one. */
  noPasskey?: NoPasskeyProvider;
  /** Where the beta keeps the TEST wallet that somebody asked for beside one that opens only with its passkey. */
  seconds?: SecondWalletStore;
}
export type SecondWalletStore = Pick<EmbeddedWalletStore, 'find' | 'insert'>;

function providerInfo(setting: EmbeddedWalletSetting): ProtocolEmbeddedWalletProvider | null {
  if (setting.kind === 'unset') return null;
  if (setting.kind === 'unwired')
    return { id: setting.id, displayName: 'your wallet provider', test: false, capabilities: { export: false, recovery: false } };
  return setting.adapter.info;
}

function keptAt(row: EmbeddedWalletRow, setting: EmbeddedWalletSetting): ProtocolEmbeddedWalletProvider | null {
  if (setting.kind === 'ready' && setting.adapter.info.id === row.provider) return setting.adapter.info;
  if (row.provider === 'test') return testProviderInfo();
  if (row.provider === 'turnkey') return OWNER_PROVIDER_INFO;
  return { id: row.provider, displayName: 'your wallet provider', test: row.test, capabilities: { export: false, recovery: false } };
}

export interface WalletStatus {
  provider: ProtocolEmbeddedWalletProvider | null;
  wallet: EmbeddedWalletRow | null;
  second?: 'offered';
  first?: { provider: ProtocolEmbeddedWalletProvider; wallet: EmbeddedWalletRow };
}

export async function embeddedWalletStatus(deps: EmbeddedWalletDeps, userId: string): Promise<WalletStatus> {
  const setting = deps.setting();
  const wallet = await deps.store.find(userId);
  if (deps.noPasskey && (!wallet || wallet.test)) {
    return { provider: deps.noPasskey.info, wallet };
  }
  const own = { provider: wallet ? keptAt(wallet, setting) : providerInfo(setting), wallet };
  if (!deps.noPasskey || !deps.seconds || !wallet || !own.provider) return own;
  const second = await deps.seconds.find(userId);
  if (!second) return { ...own, second: 'offered' };
  return {
    provider: deps.noPasskey.info,
    wallet: second,
    first: { provider: own.provider, wallet },
  };
}

/** Lets the TEST wallet of whoever is signed in do this one thing. What a passkey alone opens needs none, and gets none. */
export async function ticketOf(
  deps: EmbeddedWalletDeps,
  by: { readonly userId: string; readonly sessionId: string },
  wanted: ProtocolEmbeddedWalletTicketInput,
): Promise<string | null> {
  const [own, setting] = [await deps.store.find(by.userId), deps.setting()];
  const wallet = own?.test ? own : await deps.seconds?.find(by.userId);
  const at =
    deps.noPasskey ?? (setting.kind !== 'ready' ? undefined : setting.adapter.info.test ? setting.adapter : setting.testRoute?.adapter);
  if (!wallet?.test || !at?.ticketFor) return null;
  return at.ticketFor({ ...wanted, walletId: wallet.providerWalletId, ownerRef: wallet.userId, sessionId: by.sessionId });
}

export interface EmbeddedProviderOutcomeLine {
  readonly msg: 'protocol.embedded_provider_outcome';
  readonly provider: EmbeddedWalletProviderId;
  readonly outcome: EmbeddedProviderOutcome;
  readonly status: number | null;
  readonly at: string;
}

export async function recordProviderOutcome(
  deps: Pick<EmbeddedWalletDeps, 'store'> & { outcomes?: (line: EmbeddedProviderOutcomeLine) => void },
  input: { userId: string; outcome: EmbeddedProviderOutcome; status: number | null; now: Date },
): Promise<boolean> {
  const wallet = await deps.store.find(input.userId);
  if (!wallet || wallet.test || !deps.outcomes) return false;
  deps.outcomes({
    msg: 'protocol.embedded_provider_outcome',
    provider: wallet.provider,
    outcome: input.outcome,
    status: input.status,
    at: input.now.toISOString(),
  });
  return true;
}

async function adapterFor(setting: EmbeddedWalletSetting, forwarded: Record<string, string> | undefined) {
  const adapter = readyAdapter(setting);
  if (setting.kind !== 'ready' || !setting.testRoute) return adapter;
  try {
    return (await setting.testRoute.route(forwarded)) === 'test' ? setting.testRoute.adapter : adapter;
  } catch (err) {
    if (err instanceof ProviderUnavailableError)
      throw new EmbeddedWalletRefusedError(
        EMBEDDED_PROVIDER_DOWN,
        `Your wallet provider (${err.providerName}) ${err.detail}, so no wallet was made. Nothing was made or recorded.`,
      );
    throw err;
  }
}

function readyAdapter(setting: EmbeddedWalletSetting) {
  if (setting.kind === 'unset')
    throw new EmbeddedWalletRefusedError(
      EMBEDDED_PROVIDER_UNSET,
      'No embedded-wallet provider is set, so no wallet can be made. Nothing was made.',
    );
  if (setting.kind === 'unwired')
    throw new EmbeddedWalletRefusedError(
      EMBEDDED_PROVIDER_UNWIRED,
      'The wallet provider that is set has no adapter in this build yet, so no wallet can be made. Nothing was made.',
    );
  return setting.adapter;
}

export async function createEmbeddedWallet(
  deps: EmbeddedWalletDeps,
  input: { userId: string; passkey?: EmbeddedWalletPasskey | undefined; second?: true | undefined; forwarded?: Record<string, string> },
  now: Date = new Date(),
): Promise<{ row: EmbeddedWalletRow; created: boolean }> {
  readyAdapter(deps.setting());
  const existing = await deps.store.find(input.userId);
  // Only because they asked, and only at the TEST provider. The wallet they had stays as it is, and still signs only with its passkey.
  if (existing && !existing.test && input.second && deps.noPasskey && deps.seconds)
    return deps.seconds.insert(await madeAt(deps.noPasskey, { ...input, passkey: undefined }, now));
  if (existing) return { row: existing, created: false };
  const bare = input.passkey === undefined ? deps.noPasskey : undefined;
  if (!input.passkey && !bare)
    throw new EmbeddedWalletRefusedError(EMBEDDED_WALLET_MISMATCH, 'A wallet needs a passkey, so nothing was made or recorded.');
  const adapter = bare ?? (await adapterFor(deps.setting(), input.forwarded));
  return deps.store.insert(await madeAt(adapter, input, now));
}

async function madeAt(
  adapter: EmbeddedWalletProviderAdapter,
  input: { userId: string; passkey?: EmbeddedWalletPasskey | undefined; forwarded?: Record<string, string> },
  now: Date,
): Promise<EmbeddedWalletRow> {
  const idempotencyKey = embeddedWalletKey(input.userId);
  let wallet;
  try {
    wallet = await adapter.createWallet({
      ownerRef: input.userId,
      idempotencyKey,
      ...(input.passkey ? { passkey: input.passkey } : {}),
      ...(input.forwarded ? { forwarded: input.forwarded } : {}),
    });
  } catch (err) {
    if (err instanceof ProviderRefusedError)
      throw new EmbeddedWalletRefusedError(
        EMBEDDED_WALLET_MISMATCH,
        `Your wallet provider (${err.providerName}) would not make a wallet with this passkey, so nothing was made or recorded. Try again with a new passkey.`,
      );
    if (err instanceof ProviderUnavailableError)
      throw new EmbeddedWalletRefusedError(
        EMBEDDED_PROVIDER_DOWN,
        `Your wallet provider (${err.providerName}) is not answering, so no wallet was made. Nothing was made or recorded.`,
      );
    throw err;
  }
  if (wallet.ownerRef !== input.userId)
    throw new EmbeddedWalletRefusedError(
      EMBEDDED_WALLET_MISMATCH,
      'Your wallet provider returned a wallet that is not yours, so nothing was recorded.',
    );
  return {
    userId: input.userId,
    idempotencyKey,
    provider: adapter.info.id,
    providerWalletId: wallet.walletId,
    address: getAddress(wallet.address),
    test: adapter.info.test,
    ...(input.passkey
      ? {
          credentialId: input.passkey.credentialId,
          passkeys: [{ credentialId: input.passkey.credentialId, synced: passkeySynced(input.passkey.registration?.attestationObject) }],
        }
      : {}),
    createdAt: now,
  };
}
