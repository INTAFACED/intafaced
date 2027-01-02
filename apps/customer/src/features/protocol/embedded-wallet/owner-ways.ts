/**
 * The ways into a wallet that opens with a passkey, beside that one passkey: another one, a code mailed by its provider, and its key taken out. Each is its
 * owner's own act at the provider, and neither the key nor the code ever reaches us.
 */
import {
  IDENTITY_EMBEDDED_WALLET_KEPT,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_CODE,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_DONE,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_PROVE,
  type IdentityEmbeddedWalletKept,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { passkeySynced } from '@intafaced/contracts/passkey-synced';
import type { EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { onWalletLeaving, visitNow } from './leaving';
import { keyComesOut, pageKey, sealCode, toHex } from './owner-sealed';
import { askProvider, opensWith, PROVIDER_AGAIN_MS, type Asked, type Fetcher } from './owner-signer';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure, ClientResult, KnownPasskey } from './provider-client';
import { createWalletPasskey } from './wallet-passkey';

export type Kept = NonNullable<IdentityEmbeddedWalletKept['wallet']>;
/** What the provider signs as its own two machines. Left out: as the real one does. */
export interface Machines {
  readonly givesKeys?: string;
  readonly takesCodes?: string;
}

const as0x = (bytes: Uint8Array): `0x${string}` => `0x${toHex(bytes)}`;
/** External: how the provider writes the ways a passkey can be reached. */
const transportOf = (way: string): string => `AUTHENTICATOR_TRANSPORT_${way.toUpperCase().replace('-', '_')}`;
const newPasskey = ({ credentialId, registration }: EmbeddedWalletPasskey, ownerId: string): Asked | null =>
  registration
    ? {
        path: 'create_authenticators',
        type: 'ACTIVITY_TYPE_CREATE_AUTHENTICATORS_V2',
        parameters: {
          userId: ownerId,
          authenticators: [
            {
              authenticatorName: `passkey ${credentialId.slice(0, 12)}`,
              challenge: registration.challenge,
              attestation: {
                credentialId,
                clientDataJson: registration.clientDataJson,
                attestationObject: registration.attestationObject,
                transports: registration.transports.map(transportOf),
              },
            },
          ],
        },
      }
    : null;
const known = ({ credentialId, registration }: EmbeddedWalletPasskey): KnownPasskey => ({
  credentialId,
  synced: passkeySynced(registration?.attestationObject),
});

/** `ask`: the passkey confirms exactly this, and then the provider does it. */
export function ownerWays(deps: {
  readonly wallet: { readonly address: string; readonly organizationId: string };
  readonly door: WalletDoor;
  readonly ask: (what: Asked) => Promise<ClientResult<Record<string, unknown>>>;
  readonly visit: number;
  readonly create?: typeof createWalletPasskey;
  readonly machines?: Machines;
}) {
  const { wallet, door, ask, visit, create = createWalletPasskey, machines = {} } = deps;
  const LEFT = { ok: false, failure: 'refused', nothingSent: true } as const;
  const no = (failure: ClientFailure) => ({ ok: false, failure, nothingSent: true }) as const;
  /** Asked before any passkey, so that nobody makes one that then opens nothing. */
  async function may(): Promise<ReturnType<typeof no> | null> {
    const why = await door.maySign({ what: 'key' }).catch((): ClientFailure => 'down');
    return visitNow() === visit ? why && no(why) : LEFT;
  }
  async function kept(): Promise<Kept | null> {
    const now = (await door.kept?.().catch(() => null)) ?? null;
    return now?.organizationId === wallet.organizationId && visitNow() === visit ? now : null;
  }

  return {
    async exportKey(): Promise<ClientResult<{ privateKey: string }>> {
      const not = await may();
      if (not) return not;
      const [{ privateKeyToAccount }, { getAddress }, comes] = await Promise.all([
        import('viem/accounts'),
        import('./provider-client-viem'),
        keyComesOut(machines.givesKeys),
      ]);
      const answer = await ask({
        path: 'export_wallet_account',
        type: 'ACTIVITY_TYPE_EXPORT_WALLET_ACCOUNT',
        parameters: { address: getAddress(wallet.address), targetPublicKey: comes.to },
      });
      if (!answer.ok) return answer;
      const result = answer.data.exportWalletAccountResult as { exportBundle?: unknown } | undefined;
      try {
        const privateKey = as0x(await comes.open(result?.exportBundle, wallet.organizationId));
        if (privateKeyToAccount(privateKey).address.toLowerCase() !== wallet.address.toLowerCase()) return no('refused');
        return visitNow() === visit ? { ok: true, data: { privateKey } } : LEFT;
      } catch {
        // It is for nobody but this page, so nobody else has it either.
        return no('refused');
      }
    },

    async addRecoveryPasskey(): Promise<ClientResult<{ passkeys: number; added: KnownPasskey }>> {
      const not = await may();
      if (not) return not;
      const now = await kept();
      if (!now) return no('down');
      const passkey = await create(now.passkeys.map((one) => one.credentialId));
      if (!passkey.ok) return passkey;
      if (visitNow() !== visit) return LEFT;
      const asked = newPasskey(passkey.data, now.ownerId);
      if (!asked) return no('unsupported');
      const answer = await ask(asked);
      return answer.ok ? { ok: true, data: { passkeys: now.passkeys.length + 1, added: known(passkey.data) } } : answer;
    },

    /** `mail` null: none lets them back in any more, and that is never held up by anything of ours. */
    async letMailIn(mail: string | null): Promise<ClientResult<{ on: boolean }>> {
      const not = mail === null ? null : await may();
      if (not) return not;
      const now = await kept();
      if (!now) return no('down');
      const answer = await ask({
        path: 'update_user_email',
        type: 'ACTIVITY_TYPE_UPDATE_USER_EMAIL',
        parameters: { userId: now.ownerId, userEmail: mail ?? '' },
      });
      return answer.ok ? { ok: true, data: { on: mail !== null } } : answer;
    },
  };
}

// ---------------------------------------------------------------- back in, without any passkey

/** External: a proof of the provider is good for as long as it was asked for, which is ten minutes. */
const PROOF_MS = 9 * 60_000;
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
export type BackIn =
  /** `earlier`: whether the ones before it still open it. While they may, the next press takes them away. */
  | { readonly is: 'in'; readonly passkey: KnownPasskey; readonly earlier: 'gone' | 'may open it' }
  /** What our service said no to. */
  | { readonly is: 'no'; readonly failure: Failed }
  /** The code was right. Only the new passkey is missing, and the next press takes it up from there. */
  | { readonly is: 'passkey'; readonly failure: ClientFailure }
  /** It took too long, or this page no longer holds what the code gave it. */
  | { readonly is: 'again' };

/**
 * For whoever lost the passkey, once the wait is over. A key that this page makes for it and never lets out gets, by the mailed code, the right to let one
 * new passkey in, and then takes the ones before it away.
 */
export function wayBackIn(
  api: Pick<ApiClient, 'call'>,
  {
    create = createWalletPasskey,
    send = (url, init) => fetch(url, { ...init, credentials: 'omit' }),
    machines = {},
    now = Date.now,
    wait = (ms) => new Promise<void>((go) => setTimeout(go, ms)),
  }: {
    create?: typeof createWalletPasskey;
    send?: Fetcher;
    machines?: Machines;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  } = {},
) {
  let target: string | null = null;
  let proven: {
    readonly key: Awaited<ReturnType<typeof pageKey>>;
    readonly proof: string;
    readonly until: number;
    /** Made already, and its answer got lost: the next press goes on with it, so that nobody collects passkeys that open nothing. */
    passkey?: EmbeddedWalletPasskey;
  } | null = null;
  const forget = (): void => {
    target = null;
    proven = null;
  };
  onWalletLeaving(forget);

  async function letIn(visit: number): Promise<BackIn> {
    const by = proven;
    if (!by || now() > by.until) {
      proven = null;
      return { is: 'again' };
    }
    const said = await api.call(IDENTITY_EMBEDDED_WALLET_KEPT, undefined);
    if (!said.ok) return { is: 'no', failure: said };
    const { wallet } = said.data;
    if (!wallet || visitNow() !== visit) return { is: 'again' };
    const ask = async ({ path, type, parameters }: Asked): Promise<ClientResult<Record<string, unknown>>> => {
      const body = JSON.stringify({ type, timestampMs: String(Date.now()), organizationId: wallet.organizationId, parameters });
      const stamp = JSON.stringify({
        publicKey: by.key.publicKey,
        scheme: 'STAMP_ATTESTED_SCHEME_P256_VERIFICATION_TOKEN',
        signature: await by.key.sign(body),
        publicKeyAttestation: by.proof,
      });
      return askProvider({
        send,
        path,
        body,
        stamp: { 'X-Stamp-Attested': stamp },
        again: PROVIDER_AGAIN_MS,
        wait,
        left: () => visitNow() !== visit,
      });
    };
    if (!by.passkey) {
      const fresh = await create();
      if (!fresh.ok) return { is: 'passkey', failure: fresh.failure };
      by.passkey = fresh.data;
    }
    const { passkey } = by,
      { credentialId } = passkey;
    if (!wallet.passkeys.some((one) => one.credentialId === credentialId)) {
      const asked = visitNow() === visit ? newPasskey(passkey, wallet.ownerId) : null;
      if (!asked) return { is: 'passkey', failure: 'unsupported' };
      const made = await ask(asked);
      if (!made.ok) return { is: 'passkey', failure: made.failure };
    }
    opensWith(wallet.organizationId, credentialId);
    // Whoever holds the lost device holds those.
    const before = wallet.passkeys.filter((one) => one.credentialId !== credentialId).map((one) => one.id);
    const taken =
      before.length === 0 ||
      (
        await ask({
          path: 'delete_authenticators',
          type: 'ACTIVITY_TYPE_DELETE_AUTHENTICATORS',
          parameters: { userId: wallet.ownerId, authenticatorIds: before },
        })
      ).ok;
    // Its keeper says which ones are left, also one that somebody added meanwhile. Without that only its own yes counts.
    const after = await api.call(IDENTITY_EMBEDDED_WALLET_KEPT, undefined);
    const left = after.ok ? after.data.wallet?.passkeys : undefined;
    if (left ? left.some((one) => one.credentialId !== credentialId) : !taken)
      return { is: 'in', passkey: known(passkey), earlier: 'may open it' };
    await api.call(IDENTITY_EMBEDDED_WALLET_RECOVERY_DONE, { credentialId });
    forget();
    return { is: 'in', passkey: known(passkey), earlier: 'gone' };
  }

  return {
    /** What this page already holds of it. */
    stage: (): 'nothing' | 'code sent' | 'proven' => (proven && now() <= proven.until ? 'proven' : target ? 'code sent' : 'nothing'),
    async sendCode(): Promise<ApiResult<{ sentTo: string }>> {
      const visit = visitNow();
      forget();
      const said = await api.call(IDENTITY_EMBEDDED_WALLET_RECOVERY_CODE, undefined);
      if (!said.ok) return said;
      if (visitNow() === visit) target = said.data.target;
      return { ok: true, data: { sentTo: said.data.sentTo } };
    },
    async open(code: string): Promise<BackIn> {
      const visit = visitNow();
      if (!target) return { is: 'again' };
      const key = await pageKey();
      const sealed = await sealCode(target, code, key.publicKey, machines.takesCodes).catch(() => null);
      if (!sealed) return { is: 'again' };
      const said = await api.call(IDENTITY_EMBEDDED_WALLET_RECOVERY_PROVE, { sealed });
      if (!said.ok) return { is: 'no', failure: said };
      if (visitNow() !== visit) return { is: 'again' };
      proven = { key, proof: said.data.proof, until: now() + PROOF_MS };
      target = null;
      return letIn(visit);
    },
    finish: (): Promise<BackIn> => letIn(visitNow()),
    forget,
  };
}
export type WayBackIn = ReturnType<typeof wayBackIn>;
