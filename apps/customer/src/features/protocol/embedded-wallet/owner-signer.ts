/** How a wallet that opens with a passkey signs at its provider. A page loads it once somebody has such a wallet, after it stands. */
import type { ProtocolEmbeddedWalletMaySignInput } from '@intafaced/contracts/protocol-embedded-wallet-send';
import type { TypedDataDefinition } from 'viem';
import { base64url } from '../../session/plain';
import { onWalletLeaving, visitNow } from './leaving';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure, ClientResult, NodeRead, OwnerProviderWallet, SendResult, WalletTransaction } from './provider-client';
import type { Machines } from './owner-ways';
import { assertWalletPasskey, type createWalletPasskey } from './wallet-passkey';

export { createWalletPasskey } from './wallet-passkey';

type Viem = typeof import('./provider-client-viem');

export const OWNER_PROVIDER_API = 'https://api.turnkey.com';
const SIGN_RAW_PAYLOAD = 'ACTIVITY_TYPE_SIGN_RAW_PAYLOAD_V2';
/** The provider reads the whole transaction and not a bare hash, so what the passkey stands for can be read there too. */
const SIGN_TRANSACTION = 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2';
const PROVIDER_TIMEOUT_MS = 15_000;
/** So long until the same request is asked again. To the provider that is the same signature, neither a new one nor paid twice. */
export const PROVIDER_AGAIN_MS = [500, 1_500, 3_000];

export type Fetcher = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<Response>;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** External: The provider checks a passkey stamp against the UTF-8 bytes of the hex SHA-256 of the exact request body (its `webauthn-stamper`). */
export async function stampChallenge(body: string): Promise<string> {
  const digest = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
  return base64url(new TextEncoder().encode(digest).buffer);
}

export function joinSignature(result: unknown): `0x${string}` | null {
  if (!result || typeof result !== 'object') return null;
  const { r, s, v } = result as Record<string, unknown>;
  if (typeof r !== 'string' || typeof s !== 'string' || typeof v !== 'string') return null;
  if (!/^[0-9a-fA-F]{1,64}$/.test(r) || !/^[0-9a-fA-F]{1,64}$/.test(s) || !/^0*[01]$/.test(v)) return null;
  return `0x${r.padStart(64, '0')}${s.padStart(64, '0')}${v.endsWith('1') ? '1c' : '1b'}`.toLowerCase() as `0x${string}`;
}

/**
 * By wallet, the passkey that opened it here, so a device with several for this site offers only that one. Null: that one didn't work, so the next press lets
 * them choose. Without an entry it is the one that our service noted.
 */
const opens = new Map<string, string | null>();
onWalletLeaving(() => opens.clear());
/** A new passkey took the place of the ones before it. Everything here that still names an old one asks for this one from now on. */
const replaced = new Map<string, string>();
onWalletLeaving(() => replaced.clear());
export function opensWith(organizationId: string, credentialId: string): void {
  replaced.set(organizationId, credentialId);
  for (const its of opens.keys()) if (its.split('/')[0] === organizationId) opens.delete(its);
}

/** One thing that the provider does for a wallet's owner. */
export interface Asked {
  readonly path: string;
  readonly type: string;
  readonly parameters: Record<string, unknown>;
}

/** Whoever asked for it isn't signed in any more. A signature that was still made is given to nobody. */
const LEFT = { ok: false, failure: 'refused', nothingSent: true } as const;

export interface OwnerSignerDeps {
  readonly wallet?: OwnerProviderWallet | null;
  readonly assert?: typeof assertWalletPasskey;
  readonly fetch?: Fetcher;
  readonly read?: NodeRead;
  readonly door?: WalletDoor;
  readonly now?: () => number;
  readonly wait?: (ms: number) => Promise<void>;
  /** For a test: another provider's own signatures, and how a passkey is made. */
  readonly machines?: Machines;
  readonly createWith?: typeof createWalletPasskey;
}

/** Hands one signed request in. While it has no answer the same one is asked again, which to the provider is the same act. */
export async function askProvider({
  send,
  path,
  body,
  stamp,
  again,
  wait,
  left,
  hears,
}: {
  send: Fetcher;
  path: string;
  body: string;
  stamp: Record<string, string>;
  again: readonly number[];
  wait: (ms: number) => Promise<void>;
  left: () => boolean;
  hears?: (said: ClientResult<Record<string, unknown>>) => void;
}): Promise<ClientResult<Record<string, unknown>>> {
  for (let n = 0; ; n += 1) {
    const said = await answerOf(send, path, body, stamp);
    if (!left()) hears?.(said);
    const ms = again[n];
    if (said.ok || said.failure !== 'down' || ms === undefined) return said;
    await wait(ms);
    // The provider may have done it by now.
    if (left()) return { ok: false, failure: 'down' };
  }
}

async function answerOf(
  send: Fetcher,
  path: string,
  body: string,
  stamp: Record<string, string>,
): Promise<ClientResult<Record<string, unknown>>> {
  let res: Response;
  let answer: unknown;
  try {
    res = await send(`${OWNER_PROVIDER_API}/public/v1/submit/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...stamp },
      body,
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
    if (res.status >= 500) return { ok: false, failure: 'down' };
    // External: it checks the stamp before anything else, and one from a passkey that this wallet doesn't have is a 401.
    if (res.status === 401) return { ok: false, failure: 'other_passkey' };
    if (res.status !== 200 && res.status !== 429) return { ok: false, failure: 'refused' };
    const text = await res.text();
    // External: its "rate limited" and "over its allotted quota" are both a 429, and only the second lasts until the next month.
    if (res.status === 429) return { ok: false, failure: /allotted quota/i.test(text) ? 'spent' : 'busy' };
    answer = JSON.parse(text);
  } catch {
    return { ok: false, failure: 'down' };
  }
  const activity = (answer as { activity?: { status?: unknown; result?: unknown } } | null)?.activity;
  if (activity?.status === 'ACTIVITY_STATUS_PENDING' || activity?.status === 'ACTIVITY_STATUS_CREATED')
    return { ok: false, failure: 'down' };
  if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED') return { ok: false, failure: 'refused' };
  return {
    ok: true,
    data: typeof activity.result === 'object' && activity.result !== null ? (activity.result as Record<string, unknown>) : {},
  };
}

/** `visit`: the one it was asked in, by the number of `visitNow`. */
export function ownerSigner(deps: OwnerSignerDeps & { readonly loadViem: () => Promise<Viem> }) {
  const { assert = assertWalletPasskey, loadViem } = deps;
  const send: Fetcher = deps.fetch ?? ((url, init) => fetch(url, { ...init, credentials: 'omit' }));
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  /**
   * Asks the passkey for exactly this request, then our service to count it, and then the provider. So a passkey that was turned away uses nothing up, and
   * the provider makes none that isn't counted. `again`: while it has no answer the same request is asked again.
   */
  async function submit(
    path: string,
    request: { type: string; organizationId: string; parameters: Record<string, unknown> },
    { again = [], count, visit }: { again?: readonly number[]; count: () => Promise<ClientFailure | null>; visit: number },
  ): Promise<ClientResult<Record<string, unknown>>> {
    const { type, organizationId, parameters } = request;
    const left = (): boolean => visitNow() !== visit;
    const body = JSON.stringify({ type, timestampMs: String(Date.now()), organizationId, parameters });
    const challenge = await stampChallenge(body);
    if (left()) return LEFT;
    const its = deps.wallet?.providerWalletId ?? organizationId;
    const first = replaced.get(organizationId) ?? deps.wallet?.credentialId;
    const known = opens.has(its) ? opens.get(its) : first;
    // Before anybody opened it here, any of its passkeys may be the one on this device.
    const any = !opens.has(its) && !replaced.has(organizationId) ? (deps.wallet?.passkeys ?? []) : [];
    const assertion = await assert(challenge, any.length > 1 ? any : known ? [known] : []);
    if (left()) return LEFT;
    if (!assertion.ok) {
      // It may not be on this device any more. After a second no it is offered again: then it was the person who said it.
      if (known) opens.set(its, null);
      else opens.delete(its);
      return assertion;
    }
    const uncounted = await count().catch((): ClientFailure => 'down');
    if (left()) return LEFT;
    if (uncounted) return { ok: false, failure: uncounted, nothingSent: true };
    const stamp = JSON.stringify({
      authenticatorData: assertion.data.authenticatorData,
      clientDataJson: assertion.data.clientDataJSON,
      credentialId: assertion.data.credentialId,
      signature: assertion.data.signature,
    });
    return askProvider({
      send,
      path,
      body,
      stamp: { 'X-Stamp-WebAuthn': stamp },
      again,
      wait,
      left,
      hears(said) {
        if (said.ok) opens.set(its, assertion.data.credentialId);
        else if (said.failure === 'other_passkey') opens.set(its, null);
      },
    });
  }

  async function sendTransaction(walletId: string, transaction: WalletTransaction, visit: number): Promise<SendResult> {
    const { wallet, door, read } = deps;
    const organizationId = walletId.split('/')[0];
    // Whether something of theirs is out from before, only our service can say.
    if (!door || !read) return { ok: false, failure: 'unsupported' };
    if (!wallet || wallet.providerWalletId !== walletId || !organizationId) return { ok: false, failure: 'down' };
    const sending = await import('./owner-transaction').catch(() => null);
    // Before this page was loaded something of theirs may have gone out, and without it nobody can say.
    if (!sending) return { ok: false, failure: 'down' };
    // Nobody asked yet whether the same one is out from before.
    if (visitNow() !== visit) return { ok: false, failure: 'down' };
    return sending.sendAsOwner(
      {
        read,
        door,
        viem: loadViem,
        wait,
        ...(deps.now ? { now: deps.now } : {}),
        async sign(unsigned, count) {
          const { getAddress } = await loadViem();
          const signed = await submit(
            'sign_transaction',
            {
              type: SIGN_TRANSACTION,
              organizationId,
              parameters: {
                signWith: getAddress(wallet.address),
                // External: without the 0x, as the provider's own library sends it.
                unsignedTransaction: unsigned.replace(/^0x/, ''),
                type: 'TRANSACTION_TYPE_ETHEREUM',
              },
            },
            { again: PROVIDER_AGAIN_MS, count, visit },
          );
          if (!signed.ok) return signed;
          const result = signed.data.signTransactionResult as { signedTransaction?: unknown } | undefined;
          return { ok: true, data: result?.signedTransaction };
        },
      },
      { address: wallet.address, walletId, sendsOn: wallet.sendsOn },
      transaction,
    );
  }

  async function signHash(
    walletId: string,
    what: () => ProtocolEmbeddedWalletMaySignInput,
    makeHash: (viem: Viem) => `0x${string}` | null,
    recover: (viem: Viem, signature: `0x${string}`) => Promise<string>,
    visit: number,
  ): Promise<ClientResult<{ signature: string; address: string }>> {
    const { wallet, door } = deps;
    const subOrganizationId = walletId.split('/')[0];
    if (!wallet || wallet.providerWalletId !== walletId || !subOrganizationId) return { ok: false, failure: 'refused' };
    if (!door) return { ok: false, failure: 'unsupported', nothingSent: true };
    let viem: Viem;
    try {
      viem = await loadViem();
    } catch {
      return { ok: false, failure: 'down', nothingSent: true };
    }
    if (!viem.isAddress(wallet.address)) return { ok: false, failure: 'refused' };
    const hash = makeHash(viem);
    if (!hash) return { ok: false, failure: 'refused' };
    const checksummed = viem.getAddress(wallet.address);
    const answer = await submit(
      'sign_raw_payload',
      {
        type: SIGN_RAW_PAYLOAD,
        organizationId: subOrganizationId,
        parameters: {
          signWith: checksummed,
          payload: hash,
          encoding: 'PAYLOAD_ENCODING_HEXADECIMAL',
          hashFunction: 'HASH_FUNCTION_NO_OP',
        },
      },
      { count: () => door.maySign(what()), visit },
    );
    if (!answer.ok) return answer;
    const signature = joinSignature(answer.data.signRawPayloadResult);
    if (!signature) return { ok: false, failure: 'down' };
    let signer: string;
    try {
      signer = await recover(viem, signature);
    } catch {
      return { ok: false, failure: 'refused' };
    }
    if (signer.toLowerCase() !== wallet.address.toLowerCase()) return { ok: false, failure: 'refused' };
    if (visitNow() !== visit) return LEFT;
    return { ok: true, data: { signature, address: checksummed } };
  }

  /** Its ways in. None of them signs anything for the wallet, so none is counted. */
  async function waysOf(walletId: string, visit: number) {
    const { wallet, door } = deps;
    const organizationId = walletId.split('/')[0];
    if (!wallet || !door?.kept || wallet.providerWalletId !== walletId || !organizationId) return null;
    const { ownerWays } = await import('./owner-ways');
    return ownerWays({
      wallet: { address: wallet.address, organizationId },
      door,
      visit,
      ask: ({ path, type, parameters }) =>
        submit(path, { type, organizationId, parameters }, { again: PROVIDER_AGAIN_MS, count: async () => null, visit }),
      ...(deps.createWith ? { create: deps.createWith } : {}),
      ...(deps.machines ? { machines: deps.machines } : {}),
    });
  }
  const NO_WAY = { ok: false, failure: 'unsupported', nothingSent: true } as const;

  return {
    sendTransaction,
    exportKey: async (walletId: string, visit: number) => (await waysOf(walletId, visit))?.exportKey() ?? NO_WAY,
    addRecoveryPasskey: async (walletId: string, visit: number) => (await waysOf(walletId, visit))?.addRecoveryPasskey() ?? NO_WAY,
    letMailIn: async (walletId: string, mail: string | null, visit: number) => (await waysOf(walletId, visit))?.letMailIn(mail) ?? NO_WAY,
    signMessage: (walletId: string, message: string, visit: number) =>
      signHash(
        walletId,
        () => ({ what: 'message', message }),
        (viem) => viem.hashMessage(message),
        (viem, signature) => viem.recoverMessageAddress({ message, signature }),
        visit,
      ),
    signTypedData: (walletId: string, typedData: unknown, visit: number) => {
      const t = typedData as TypedDataDefinition;
      return signHash(
        walletId,
        // Its numbers can be too big for JSON, and as text they are the same number.
        () => ({ what: 'typed data', json: JSON.stringify(t, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value)) }),
        (viem) => {
          try {
            return viem.hashTypedData(t);
          } catch {
            return null;
          }
        },
        (viem, signature) => viem.recoverTypedDataAddress({ ...t, signature }),
        visit,
      );
    },
  };
}
