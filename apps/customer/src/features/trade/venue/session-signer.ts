import {
  freshKey,
  joinLiveSession,
  keepKey,
  keyFor,
  matchesOwnerActionTypedData,
  unheldKey,
  type HeldKey,
  type SessionView,
  type SignResult,
  type TradingSessionApi,
  type TypedDataDocument,
  type WalletConnected,
} from '../../protocol/plain';
import { isReversal } from '@intafaced/venue-contracts';
import type { ApiResult } from '../../../shared/api';
import { preparedAnswerSchema, walletTypedData, type SubmitAnswer, type VenueIntent } from '../venue-api';

/** External: Hyperliquid's L1 actions name chain 1337, which a wallet refuses as another network. */
export const SESSION_SIGNED_KINDS: ReadonlySet<VenueIntent['kind']> = new Set<VenueIntent['kind']>([
  'place_order',
  'cancel_order',
  'amend_order',
  'replace_order',
  'cancel_orders',
  'schedule_cancel',
  'update_leverage',
  'update_isolated_margin',
]);

/** External: Hyperliquid takes an entry with its exits, and a close with an open, as one order action, which a session key signs like a single order. */
export const signedKindOf = (intent: VenueIntent): VenueIntent['kind'] =>
  intent.kind === 'place_orders' && (intent.orders.some((order) => order.parentClientOrderKey) || isReversal(intent.orders))
    ? 'place_order'
    : intent.kind;

export type DeskSigner = { readonly role: 'owner' | 'agent'; readonly address: string };

export interface SessionSigning {
  readonly tradesSignedBy: 'owner_wallet' | 'session_key';
  readonly live: HeldKey | null;
}

export type SignerChoice = { readonly signer: DeskSigner } | { readonly needs: 'session' };

export function chooseSigner(kind: VenueIntent['kind'], owner: string, session: SessionSigning | null, earlier?: DeskSigner): SignerChoice {
  const asOwner = { signer: { role: 'owner', address: owner.toLowerCase() } } as const;
  if (!SESSION_SIGNED_KINDS.has(kind)) return asOwner;
  if (earlier) return { signer: earlier };
  if (session?.live) return { signer: { role: 'agent', address: session.live.address.toLowerCase() } };
  if (session?.tradesSignedBy === 'session_key') return { needs: 'session' };
  return asOwner;
}

export function signerOfSignature(owner: string, signedBy: string): DeskSigner {
  const by = signedBy.toLowerCase();
  return by === owner.toLowerCase() ? { role: 'owner', address: by } : { role: 'agent', address: by };
}

export type SessionLine =
  | { readonly line: 'live'; readonly offer: 'end'; readonly validUntil: string | null }
  | {
      readonly line: 'none' | 'unsigned' | 'pending' | 'expired' | 'ended' | 'replaced' | 'refused' | 'elsewhere';
      readonly offer: 'start';
    };

export function sessionLine(current: SessionView | null, held: HeldKey | null): SessionLine {
  const use = keyFor(current, held);
  if (current && use === 'use') return { line: 'live', offer: 'end', validUntil: current.validUntil };
  if (!current) return { line: 'none', offer: 'start' };
  if (current.state === 'awaiting_signature') return { line: 'unsigned', offer: 'start' };
  if (use === 'pending' || current.state === 'approving') return { line: 'pending', offer: 'start' };
  if (current.state === 'live') return { line: 'elsewhere', offer: 'start' };
  if (current.state === 'expired' || current.state === 'ended' || current.state === 'replaced' || current.state === 'refused')
    return { line: current.state, offer: 'start' };
  return { line: 'none', offer: 'start' };
}

export type SessionStartResult =
  | { readonly kind: 'joined' }
  | { readonly kind: 'sent'; readonly answer: 'accepted' | 'refused' | 'unknown'; readonly detail: string | null }
  | { readonly kind: 'refused'; readonly code: string | null; readonly message: string }
  | { readonly kind: 'unconnected'; readonly detail: string | null }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'wallet_failed'; readonly message: string };

type Store = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The exchange a signature is for. A page never signs for another one, nor for real money where it plays. */
export interface SignedOn {
  readonly venueId: string;
  readonly test: boolean;
}
export const NOT_WHAT_WAS_ASKED = 'next.not_what_was_asked';

export interface SessionStartDeps {
  readonly sessions: Pick<TradingSessionApi, 'start'>;
  readonly submit: (
    actionKey: string,
    signature: { digest: string; signature: string; signedBy: string },
  ) => Promise<ApiResult<SubmitAnswer>>;
  readonly sign: (typedData: TypedDataDocument) => Promise<SignResult>;
  readonly connect: (owner: string) => Promise<WalletConnected>;
  readonly userId: string;
  readonly owner: string;
  readonly on: SignedOn;
  readonly current: SessionView | null;
  readonly held: HeldKey | null;
  readonly hold: (key: HeldKey | null) => void;
  readonly forget: () => void;
  readonly store?: Store | null;
  readonly make?: () => `0x${string}`;
  readonly join?: (address: string, session: string) => Promise<HeldKey | null>;
}

const NOT_CONNECTED: ReadonlySet<string | undefined> = new Set(['trade.wallet_connection_none', 'trade.wallet_connection_expired']);

export async function whenConnected<T>(
  d: Pick<SessionStartDeps, 'connect' | 'owner'>,
  call: () => Promise<ApiResult<T>>,
): Promise<ApiResult<T> | Extract<SessionStartResult, { kind: 'unconnected' }>> {
  const answer = await call();
  if (answer.ok || !NOT_CONNECTED.has(answer.code)) return answer;
  const connected = await d.connect(d.owner);
  return connected.ok ? call() : { kind: 'unconnected', detail: connected.detail };
}

export async function startSession(d: SessionStartDeps): Promise<SessionStartResult> {
  const joined = await joinLiveSession(d.userId, d.current, d.held, d.join);
  if (joined) {
    d.hold(joined);
    return { kind: 'joined' };
  }
  const use = keyFor(d.current, d.held);
  if (use === 'use') return renewSession(d);
  const readBack = use !== 'pending' && d.current?.state === 'approving';
  const key = use === 'pending' && d.held ? d.held : readBack ? null : await freshKey(d.userId, d.store, d.make);
  if (key) d.hold(key);
  return approveKey(d, key?.address ?? d.current?.agentAddress ?? '');
}

async function renewSession(d: SessionStartDeps): Promise<SessionStartResult> {
  const next = await unheldKey(d.make);
  const result = await approveKey({ ...d, forget: () => undefined }, next.address);
  if (result.kind === 'sent' && result.answer !== 'refused') d.hold(keepKey(d.userId, next, d.store));
  return result;
}

async function approveKey(d: SessionStartDeps, address: string): Promise<SessionStartResult> {
  const started = await whenConnected(d, () => d.sessions.start(d.owner, address));
  if ('kind' in started) return started;
  if (!started.ok) {
    if (started.code === 'trade.venue_session_key_reused') d.forget();
    return { kind: 'refused', code: started.code ?? null, message: started.message };
  }
  const parsed = preparedAnswerSchema.safeParse(started.data);
  if (!parsed.success) return { kind: 'refused', code: null, message: '' };
  const answer = parsed.data;
  const p = answer.prepared;
  if (answer.signed && answer.lastOutcome?.definite) return sentOf(answer.lastOutcome);
  let signature = { digest: p.digest, signature: '0x', signedBy: d.owner.toLowerCase() };
  if (!answer.signed) {
    // The wallet would let whatever stands in here trade: only this very key, on this exchange, is signed for.
    if (!matchesOwnerActionTypedData(p.typedData, { kind: 'approve_agent', agentAddress: address }, { owner: d.owner, ...d.on }))
      return { kind: 'refused', code: NOT_WHAT_WAS_ASKED, message: '' };
    const signed = await d.sign(walletTypedData(p.typedData));
    if (signed.status === 'rejected') return { kind: 'rejected' };
    if (signed.status !== 'signed') return { kind: 'wallet_failed', message: signed.status === 'failed' ? signed.message : '' };
    signature = { digest: p.digest, signature: signed.signature, signedBy: d.owner.toLowerCase() };
  }
  const sent = await whenConnected(d, () => d.submit(answer.actionKey, signature));
  if ('kind' in sent) return sent;
  if (!sent.ok) {
    if (sent.reason === 'uncertain') return { kind: 'sent', answer: 'unknown', detail: null };
    return { kind: 'refused', code: sent.code ?? null, message: sent.message };
  }
  return sentOf(sent.data.outcome);
}

function sentOf(outcome: SubmitAnswer['outcome']): SessionStartResult {
  if (!outcome.definite) return { kind: 'sent', answer: 'unknown', detail: null };
  return outcome.accepted
    ? { kind: 'sent', answer: 'accepted', detail: null }
    : { kind: 'sent', answer: 'refused', detail: outcome.refusal.detail };
}
