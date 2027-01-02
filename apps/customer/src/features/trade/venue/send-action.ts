import { venueClientOrderId } from '@intafaced/venue-contracts';
import { wentNowhere, type ApiResult } from '../../../shared/api';
import {
  givesMoneyAway,
  isForTradingKey,
  matchesOwnerActionTypedData,
  signWithSessionKey,
  type ExpectedOwnerAction,
  type SignRequest,
  type SignResult,
  type WalletConnected,
} from '../../protocol/plain';
import {
  keys,
  preparedStep,
  walletTypedData,
  type KeptSignature,
  type PreparedAnswer,
  type VenueApi,
  type VenueIntent,
  type VenueOutcome,
} from '../venue-api';
import { freeAgain, holdMarket, type HeldMarket } from './give-back';
import { isLeave, type LeaveToSend, type SendMemory } from './send-memory';
import { orderSettled } from './account-moves';
import { reconcileCanceledOrders } from './shared-read';
import {
  byItself,
  chooseSigner,
  NOT_WHAT_WAS_ASKED,
  SESSION_SIGNED_KINDS,
  signedKindOf,
  signerOfSignature,
  whenConnected,
  type DeskSigner,
  type SessionSigning,
  type SignedOn,
} from './session-signer';
import { isExit, type Proof, type SentOrder } from './unanswered';

export type ActionResult =
  | { kind: 'outcome'; outcome: Extract<VenueOutcome, { definite: true }>; reused: boolean; clientOrderId: string | null; nonce: string }
  | { kind: 'unknown'; clientOrderId: string | null; nonce: string | null; cancel?: boolean }
  | { kind: 'refused'; code: string | undefined; message: string; beforeWallet: boolean }
  | { kind: 'rejected' }
  | { kind: 'waiting' }
  | { kind: 'wallet_failed'; message: string };

/** Somebody said no before it could take effect: the venue, our own check, or the person in their wallet. */
export const surelyNotSent = (answer: ActionResult): boolean =>
  answer.kind === 'outcome' ? !answer.outcome.accepted : answer.kind !== 'unknown' && answer.kind !== 'waiting';

/** Goes around the step in which an order leaves, after everything that can still refuse it. An order that waited is taken there first. */
export type AroundSend = (send: () => Promise<ActionResult>, proof: Proof) => Promise<ActionResult>;

/** It holds its market for nothing: no answer of the venue will ever free it. Not while another request sends that same one. */
const neverSent = (answer: ActionResult): boolean =>
  answer.kind === 'refused' ? answer.code !== 'idempotency.in_progress' : answer.kind === 'rejected' || answer.kind === 'wallet_failed';

export type RunAction = (
  intent: VenueIntent,
  opts?: {
    actionKey?: string;
    stepUpApprovalId?: string | null;
    venueId?: string;
    retryRefused?: boolean;
    removesStop?: boolean;
    /** The venue's client id of the stop that took the place of the one this cancels. The service lets the old one go only while it rests. */
    replacedBy?: string;
    instant?: boolean;
    /** The largest order this press may send without a review. The service holds it to the owner's own largest too. */
    instantMaxQuote?: string;
    /** When the person opened the review this order comes from: the same order signed after that is never sent again. */
    reviewedAt?: string;
    onSigned?: () => void;
    /** Asked in the step in which it leaves, after everything that can still refuse it. False takes it back: nothing goes out. */
    leaves?: () => boolean;
    around?: AroundSend | undefined;
    /** The person gave it up. What isn't on its way yet never goes, and its market is free for the next press. */
    givenUp?: AbortSignal;
    resendLostWithSameSignature?: boolean;
    /** It closes a whole position, so no order that is still unanswered stands in its way. */
    whole?: boolean;
  },
) => Promise<ActionResult>;

export function keyOf(intent: VenueIntent, actionKey: string | undefined): string {
  if (intent.kind === 'place_order') return intent.clientOrderKey;
  if (intent.kind === 'place_orders') return intent.actionKey;
  if (intent.kind === 'withdraw') return intent.withdrawalKey;
  if (intent.kind === 'cancel_order') return actionKey ?? keys.cancel(intent.clientOrderKey);
  if (intent.kind === 'market_margin_transfer') return intent.moveKey;
  if (intent.kind === 'update_isolated_margin' || intent.kind === 'set_account_mode' || intent.kind === 'set_position_mode')
    return intent.changeKey;
  if (
    intent.kind === 'move_position' ||
    intent.kind === 'spot_perps_transfer' ||
    intent.kind === 'vault_transfer' ||
    intent.kind === 'staking_transfer' ||
    intent.kind === 'staking_delegate' ||
    intent.kind === 'borrow' ||
    intent.kind === 'repay'
  )
    return intent.moveKey;
  return actionKey ?? '';
}

const isCancel = (intent: VenueIntent | SentOrder | null): boolean => intent?.kind === 'cancel_order' || intent?.kind === 'cancel_orders';

function confirmedCanceledIds(
  intent: VenueIntent | SentOrder | null | undefined,
  prepared: PreparedAnswer['prepared'],
  outcome: Extract<VenueOutcome, { definite: true }>,
): string[] {
  if (!outcome.accepted) return [];
  if (intent?.kind === 'cancel_order') {
    const id = prepared.venueClientOrderId ?? outcome.order?.venueClientOrderId ?? null;
    return id ? [id] : [];
  }
  if (
    intent?.kind === 'cancel_orders' &&
    'orders' in intent &&
    Array.isArray(outcome.legs) &&
    outcome.legs.length === intent.orders.length
  ) {
    const ids: string[] = [];
    for (let i = 0; i < intent.orders.length; i += 1) {
      const leg = outcome.legs[i];
      const order = intent.orders[i];
      if (leg?.definite && leg.accepted && order?.venueClientOrderId) ids.push(order.venueClientOrderId);
    }
    return ids;
  }
  return [];
}

function reconcileAcceptedCancel(opts: {
  owner: string | null;
  intent: VenueIntent | SentOrder | null | undefined;
  prepared: PreparedAnswer['prepared'];
  result: ActionResult;
}): void {
  if (!opts.owner || opts.result.kind !== 'outcome') return;
  const ids = confirmedCanceledIds(opts.intent, opts.prepared, opts.result.outcome);
  if (ids.length > 0) reconcileCanceledOrders(opts.owner, ids);
}

export const SESSION_NEEDED = 'trade.venue_session_needed';
export const SESSION_KEY_GONE = 'trade.venue_session_key_gone';
/** The press sent nothing: preparing it had no answer, or the call was never passed on. The same one may be pressed again. */
export const PREPARE_UNREAD = 'trade.venue_prepare_unread';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
/** Nobody can say what became of the call: its answer didn't come, or couldn't be read. A refusal is one only when it was read. */
const unanswered = ({ reason, messageCopy }: Failed): boolean => reason === 'uncertain' || messageCopy?.key === 'unreadableRefusal';
/** Gateway refusals that are deliberate policy decisions, not transient proxy outages. */
const DEFINITE_EDGE_CODES: ReadonlySet<string> = new Set(['edge.module_killed', 'edge.upstream_unwired']);
/** A service of ours that did answer names its reason. Anything else came from in between, such as while a new version starts. */
const saysWhy = ({ code }: Failed): boolean => /^(?!edge\.)[a-z_]+\.[a-z_.]+$/.test(code ?? '');

/** Who acts, and what it has to act with, at the moment an action starts. */
export interface Acting {
  readonly owner: string | null;
  /** The connected wallet can't sign for that owner: it is another one, or it stands on another network. */
  readonly stranger?: boolean;
  readonly venue: Pick<VenueApi, 'prepare' | 'submit' | 'release'>;
  /** `left`: they went back, so a wallet they brought isn't waited for any more and a late yes counts for nothing. */
  readonly sign: (request: SignRequest, left?: AbortSignal) => Promise<SignResult>;
  readonly connect: (address: string, left?: AbortSignal) => Promise<WalletConnected>;
  /** Absent while nobody knows the exchange yet: then nothing is approved. */
  readonly on?: SignedOn;
  /** Read again while an action runs: the key may be replaced or dropped in between. */
  readonly session: () => SessionSigning | null;
  readonly say: (words: ActionWords) => string;
  /** In a frozen account, where our service signs what only closes: the key it does that with, once the wallet has confirmed it. */
  readonly closing?: () => Promise<DeskSigner | ActionResult>;
  /** Why this action can't go out right now, said before anything is asked or signed. */
  readonly refusal?: (intent: VenueIntent) => ActionResult | null;
}
export type ActionWords =
  | 'Connect declined'
  | 'Signer not on venue network'
  | 'Session needed'
  | 'Session key gone'
  | 'Approve our fee'
  | 'Prepare unread'
  | 'Not what was asked';

type ResendOptions = { actionKey?: string; venueId?: string; signature?: KeptSignature; around?: AroundSend | undefined };
export interface VenueActions {
  readonly run: RunAction;
  readonly resend: (intent: VenueIntent, opts?: ResendOptions) => Promise<ActionResult>;
  readonly keptSignature: (key: string) => KeptSignature | undefined;
  /** Signs and submits an action another door prepared. */
  readonly sendPrepared: (answer: PreparedElsewhere, opts: SendPreparedOptions) => Promise<ActionResult>;
}
export interface SendPreparedOptions {
  /** The order it is. Null says that it is none: a stop, a moved stop, a cancel. */
  readonly intent: SentOrder | null;
  /** What the wallet is asked for, where the page knows it: anything else is never signed. */
  readonly expects?: ExpectedOwnerAction;
  readonly onSigned?: () => void;
  readonly signatures?: Map<string, KeptSignature>;
  readonly around?: AroundSend | undefined;
}
type PreparedElsewhere = Pick<PreparedAnswer, 'actionKey' | 'prepared'> & Partial<Pick<PreparedAnswer, 'signed' | 'lastOutcome'>>;

/** An approval that says itself what it allows. */
const approvalOf = (intent: VenueIntent | SentOrder | null): ExpectedOwnerAction | undefined =>
  intent?.kind === 'approve_builder_fee' && 'builder' in intent
    ? { kind: intent.kind, builder: intent.builder, maxFeeBps: intent.maxFeeBps }
    : undefined;
/** Whether it is the withdrawal they reviewed: this amount, to this address, on this network. Null: the part that knows couldn't be loaded. */
const isOwnWithdrawal = async (
  typedData: unknown,
  intent: Extract<VenueIntent, { kind: 'withdraw' }>,
  { on, owner }: Acting,
): Promise<boolean | null> => {
  const part = await import('../../protocol/embedded-wallet/own-withdrawal').catch(() => null);
  return part && !!on && !!owner && part.isOwnWithdrawal(typedData, intent, { owner, ...on });
};
/** Whether what the wallet is handed is the reviewed close or cancel and nothing more (`closesByWallet`). Null: the part that knows couldn't be loaded. */
const isAsReviewed = async (typedData: unknown, intent: VenueIntent | SentOrder, { on, owner }: Acting): Promise<boolean | null> => {
  const part = await import('../../protocol/embedded-wallet/own-close').catch(() => null);
  if (!part) return null;
  if (!on || !owner || !byItself(intent)) return false;
  const context = { owner, ...on };
  if (intent.kind === 'cancel_orders') return part.isOwnTakeBack(typedData, intent.orders, context);
  return intent.kind === 'place_order' && 'price' in intent && part.isOwnClose(typedData, intent, context);
};

/**
 * What the exchange shows an order under. Of several sent as one, that is the first one that isn't an exit. A cancel names the order it
 * takes away, which says nothing about the cancel itself.
 */
function proofOf(
  { action: { intent, venueId: on } }: LeaveToSend,
  actionKey: string,
  { venueId, venueClientOrderId: id }: PreparedAnswer['prepared'],
): Proof {
  if (isCancel(intent)) return { by: 'answer', key: actionKey };
  const entry = intent?.kind === 'place_orders' ? intent.orders.find((order) => !isExit(order)) : undefined;
  const shown = entry ? venueClientOrderId(venueId, entry.clientOrderKey) : id;
  return shown ? { by: 'order', id: shown, key: actionKey, ...(on ? { venue: on } : {}) } : { by: 'answer', key: actionKey };
}

/**
 * The one way an action reaches the exchange: prepare it, sign what came back, submit the signature. It draws nothing, so
 * every front uses it. One action key is one action: a second call while the first runs gets the first one's answer.
 * `memory` keeps the orders that have no answer. It is asked before anything is signed, and gives the leave that signing
 * and sending need.
 */
export function createVenueActions(acting: () => Acting, memory: SendMemory): VenueActions {
  const signers = new Map<string, DeskSigner>();
  const inFlight = new Map<string, Promise<ActionResult>>();
  const signatures = new Map<string, KeptSignature>();
  const refusedBeforeSend = new Set<string>();
  const promptedHere = new Set<string>();
  /** Keys that our service holds. What they are to sign goes back to it unsigned. */
  const atService = new Set<string>();
  /** What was sent and has no answer yet. Only the exchange's own answer ends it: whatever goes wrong with a second try says nothing about it. */
  const lost = new Map<string, Extract<ActionResult, { kind: 'unknown' }>>();

  const noted = (key: string, result: ActionResult): ActionResult => {
    if (result.kind === 'unknown') lost.set(key, result);
    else if (result.kind === 'outcome') lost.delete(key);
    return result;
  };

  /**
   * Preparing sends nothing to the exchange: it only fetches what is to be signed. So when it fails, this press sent nothing,
   * and nobody refused anything unless a refusal could be read. What went out before under the same key stays without an answer.
   */
  const notPrepared = ({ say }: Acting, key: string, failed: Failed): ActionResult => {
    const before = lost.get(key);
    const nobodySaid = unanswered(failed) || wentNowhere(failed);
    if (before && nobodySaid) return before;
    if (failed.code !== undefined && DEFINITE_EDGE_CODES.has(failed.code))
      return { kind: 'refused', code: failed.code, message: say('Prepare unread'), beforeWallet: true };
    if (nobodySaid && !saysWhy(failed))
      return {
        kind: 'refused',
        code: PREPARE_UNREAD,
        message: wentNowhere(failed) ? failed.message : say('Prepare unread'),
        beforeWallet: true,
      };
    return { kind: 'refused', code: failed.code, message: failed.message, beforeWallet: true };
  };

  /** The one place that signs. */
  const signatureFor = async (
    now: Acting,
    { action: { intent } }: LeaveToSend,
    p: PreparedAnswer['prepared'],
    signer: DeskSigner,
    expects: ExpectedOwnerAction | undefined = approvalOf(intent),
  ): Promise<KeptSignature | ActionResult> => {
    const { say } = now;
    if (atService.has(signer.address)) return { digest: p.digest, signature: '0x', signedBy: signer.address };
    if (signer.role === 'agent') {
      const live = now.session()?.live ?? null;
      if (!live || live.address.toLowerCase() !== signer.address.toLowerCase())
        return { kind: 'refused', code: SESSION_KEY_GONE, message: say('Session key gone'), beforeWallet: true };
      if (!isForTradingKey(p.typedData, { owner: now.owner ?? '', agent: live.address, on: now.on }))
        return { kind: 'refused', code: NOT_WHAT_WAS_ASKED, message: say('Not what was asked'), beforeWallet: true };
      return signWithSessionKey(live, p);
    }
    if (expects && !(now.on && matchesOwnerActionTypedData(p.typedData, expects, { owner: now.owner ?? '', ...now.on })))
      return { kind: 'refused', code: NOT_WHAT_WAS_ASKED, message: say('Not what was asked'), beforeWallet: true };
    if (intent?.kind === 'withdraw') {
      const is = await isOwnWithdrawal(p.typedData, intent, now);
      if (is === null) return { kind: 'refused', code: PREPARE_UNREAD, message: say('Prepare unread'), beforeWallet: true };
      if (!is) return { kind: 'refused', code: NOT_WHAT_WAS_ASKED, message: say('Not what was asked'), beforeWallet: true };
    } else if (!expects && givesMoneyAway(p.typedData, now.owner ?? ''))
      return { kind: 'refused', code: NOT_WHAT_WAS_ASKED, message: say('Not what was asked'), beforeWallet: true };
    if (intent && SESSION_SIGNED_KINDS.has(intent.kind) && now.session()?.tradesSignedBy === 'session_key') {
      const is = await isAsReviewed(p.typedData, intent, now);
      if (is === null) return { kind: 'refused', code: PREPARE_UNREAD, message: say('Prepare unread'), beforeWallet: true };
      if (!is) return { kind: 'refused', code: NOT_WHAT_WAS_ASKED, message: say('Not what was asked'), beforeWallet: true };
    }
    const signed = await now.sign({
      kind: 'typedData',
      typedData: walletTypedData(p.typedData),
      ...(intent?.kind === 'approve_builder_fee' ? { purpose: say('Approve our fee') } : {}),
      // The exchange takes this one as a hash. A wallet signs a hash only when somebody says what it stands for, and that is worked out again there.
      ...(intent?.kind === 'set_referrer' ? { hashed: { kind: 'name_referrer', code: intent.code, nonce: p.nonce } } : {}),
    });
    if (signed.status === 'rejected') return { kind: 'rejected' };
    if (signed.status !== 'signed') return { kind: 'wallet_failed', message: signed.status === 'failed' ? signed.message : '' };
    return { digest: p.digest, signature: signed.signature, signedBy: now.owner ?? '' };
  };

  const submitSigned = async (
    { connect, owner, venue, say }: Acting,
    key: string,
    prepared: PreparedAnswer['prepared'],
    signature: KeptSignature,
    cancel: boolean,
  ): Promise<ActionResult> => {
    const sent = await whenConnected({ connect, owner: owner ?? '' }, () => venue.submit(key, signature));
    if ('kind' in sent) {
      const before = lost.get(key);
      if (before) return before;
      refusedBeforeSend.add(key);
      return { kind: 'wallet_failed', message: sent.detail ?? say('Connect declined') };
    }
    if (!sent.ok) {
      if (unanswered(sent)) {
        refusedBeforeSend.delete(key);
        return { kind: 'unknown', clientOrderId: prepared.venueClientOrderId, nonce: prepared.nonce, ...(cancel ? { cancel } : {}) };
      }
      if (wentNowhere(sent)) {
        const before = lost.get(key);
        if (before) {
          refusedBeforeSend.delete(key);
          return {
            kind: 'unknown',
            clientOrderId: before.clientOrderId ?? prepared.venueClientOrderId,
            nonce: before.nonce ?? prepared.nonce,
            ...(cancel ? { cancel } : {}),
          };
        }
        refusedBeforeSend.add(key);
        return { kind: 'refused', code: PREPARE_UNREAD, message: sent.message, beforeWallet: false };
      }
      refusedBeforeSend.add(key);
      return { kind: 'refused', code: sent.code, message: sent.message, beforeWallet: false };
    }
    refusedBeforeSend.delete(key);
    const outcome = sent.data.outcome;
    if (!outcome.definite)
      return { kind: 'unknown', clientOrderId: prepared.venueClientOrderId, nonce: prepared.nonce, ...(cancel ? { cancel } : {}) };
    if (outcome.accepted && owner) orderSettled(owner);
    return { kind: 'outcome', outcome, reused: false, clientOrderId: prepared.venueClientOrderId, nonce: prepared.nonce };
  };

  /** Sends what was signed. An order is written down first, where every front can see it. */
  const sendSigned = (
    now: Acting,
    leave: LeaveToSend,
    actionKey: string,
    prepared: PreparedAnswer['prepared'],
    signature: KeptSignature,
    { leaves = () => true, around = (send) => send() }: Pick<NonNullable<Parameters<RunAction>[1]>, 'leaves' | 'around'> = {},
  ): Promise<ActionResult> => {
    const { intent } = leave.action;
    const send = async (): Promise<ActionResult> => {
      if (!leaves()) return { kind: 'rejected' };
      const result = noted(actionKey, await submitSigned(now, actionKey, prepared, signature, isCancel(intent)));
      reconcileAcceptedCancel({ owner: now.owner, intent, prepared, result });
      return result;
    };
    const proof = proofOf(leave, actionKey, prepared);
    return memory.leaving(leave, proof, () => around(send, proof));
  };

  /** Whoever pressed hears what broke from the press itself. Here it is only written down, as with any fault of the app. */
  const ended = (key: string, job: Promise<ActionResult>): void =>
    void job.finally(() => inFlight.delete(key)).catch((why: unknown) => globalThis.reportError?.(why));

  const run: RunAction = (intent, opts = {}) => {
    const key = keyOf(intent, opts.actionKey);
    const cancel = isCancel(intent);
    const running = inFlight.get(key);
    if (running) return running;
    const now = acting();
    const { owner, venue, connect, say } = now;
    let market: HeldMarket | null = null;
    let left = false;
    const leaves = () => {
      if (opts.givenUp?.aborted || opts.leaves?.() === false) return false;
      left = true;
      market?.leaves();
      return true;
    };
    const job = (async (): Promise<ActionResult> => {
      if (!owner) return { kind: 'wallet_failed', message: say('Signer not on venue network') };
      const refusal = now.refusal?.(intent);
      if (refusal) return refusal;
      const choice = chooseSigner(signedKindOf(intent), owner, now.session(), signers.get(key), intent);
      const closing = 'needs' in choice && choice.needs === 'closing' ? await now.closing?.() : undefined;
      if (closing && 'kind' in closing) return closing;
      if (closing) atService.add(closing.address);
      const signer = closing ?? ('signer' in choice ? choice.signer : null);
      if (!signer) return { kind: 'refused', code: SESSION_NEEDED, message: say('Session needed'), beforeWallet: true };
      const leave = await memory.before({ intent, key, whole: opts.whole, venueId: opts.venueId });
      if (!isLeave(leave)) return leave;
      await freeAgain(intent);
      if (opts.givenUp?.aborted) return { kind: 'rejected' };
      market = holdMarket(intent, key, { venue, signal: opts.givenUp });
      const prepared = await whenConnected({ connect, owner }, () =>
        venue.prepare({
          owner,
          signer,
          intent,
          actionKey: opts.actionKey,
          stepUpApprovalId: opts.stepUpApprovalId,
          ...(opts.venueId ? { venueId: opts.venueId } : {}),
          ...(opts.retryRefused ? { retryRefused: true } : {}),
          ...(opts.removesStop ? { removesStop: true } : {}),
          ...(opts.replacedBy ? { replacedBy: opts.replacedBy } : {}),
          ...(opts.instant ? { instant: true } : {}),
          ...(opts.instantMaxQuote ? { instantMaxQuote: opts.instantMaxQuote } : {}),
          ...(opts.reviewedAt ? { reviewedAt: opts.reviewedAt } : {}),
        }),
      );
      // A refusal that was read holds nothing. Without an answer it may.
      if ('kind' in prepared || (!prepared.ok && !unanswered(prepared))) market.over(false);
      if ('kind' in prepared) return { kind: 'wallet_failed', message: prepared.detail ?? say('Connect declined') };
      if (!prepared.ok) return notPrepared(now, key, prepared);
      const answer = prepared.data;
      const p = answer.prepared;
      market.named(answer.actionKey);
      if (opts.givenUp?.aborted) return { kind: 'rejected' };
      signers.set(key, signer);
      const next = preparedStep(answer, {
        kept: signatures.get(answer.actionKey),
        refusedBeforeSend: refusedBeforeSend.has(answer.actionKey),
        promptedHere: promptedHere.has(answer.actionKey),
      });
      switch (next.step) {
        case 'outcome': {
          memory.answered(key);
          const reusedResult: ActionResult = {
            kind: 'outcome',
            outcome: next.outcome,
            reused: true,
            clientOrderId: p.venueClientOrderId,
            nonce: p.nonce,
          };
          reconcileAcceptedCancel({ owner, intent, prepared: p, result: reusedResult });
          return reusedResult;
        }
        case 'unknown': {
          const kept = signatures.get(answer.actionKey);
          if (opts.resendLostWithSameSignature && kept) {
            opts.onSigned?.();
            return sendSigned(now, leave, answer.actionKey, p, kept, { leaves, around: opts.around });
          }
          return { kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce, ...(cancel ? { cancel } : {}) };
        }
        case 'resend':
          opts.onSigned?.();
          return sendSigned(now, leave, answer.actionKey, p, next.signature, { leaves, around: opts.around });
        case 'wait':
          if (signer.role === 'agent') break;
          promptedHere.add(answer.actionKey);
          return { kind: 'waiting' };
        case 'sign':
          break;
      }
      if (signer.role === 'owner') promptedHere.add(answer.actionKey);
      const signature = await signatureFor(now, leave, p, signer);
      if ('kind' in signature) return signature;
      if (opts.givenUp?.aborted) return { kind: 'rejected' };
      signatures.set(answer.actionKey, signature);
      opts.onSigned?.();
      return sendSigned(now, leave, answer.actionKey, p, signature, { leaves, around: opts.around });
    })().then(
      (result) => {
        noted(key, result);
        market?.over(neverSent(result) && !lost.has(key));
        return result;
      },
      (error: unknown) => {
        market?.over(!left);
        throw error;
      },
    );
    inFlight.set(key, job);
    ended(key, job);
    return job;
  };

  const resend = (intent: VenueIntent, opts: ResendOptions = {}): Promise<ActionResult> => {
    const key = keyOf(intent, opts.actionKey);
    const running = inFlight.get(key);
    if (running) return running;
    const kept = signatures.get(key) ?? opts.signature;
    if (!kept) return run(intent, opts);
    signatures.set(key, kept);
    const job = (async (): Promise<ActionResult> => {
      const leave = await memory.before({ intent, key, venueId: opts.venueId });
      if (!isLeave(leave)) return leave;
      const now = acting();
      const owner = now.owner ?? '';
      const signer = signers.get(key) ?? signerOfSignature(owner, kept.signedBy);
      const prepared = await whenConnected({ connect: now.connect, owner }, () =>
        now.venue.prepare({ owner, signer, intent, actionKey: opts.actionKey, ...(opts.venueId ? { venueId: opts.venueId } : {}) }),
      );
      if ('kind' in prepared) {
        const before = lost.get(key);
        if (!before && refusedBeforeSend.has(key))
          return { kind: 'wallet_failed', message: prepared.detail ?? now.say('Connect declined') };
        return noted(key, before ?? { kind: 'unknown', clientOrderId: null, nonce: null, ...(isCancel(intent) ? { cancel: true } : {}) });
      }
      if (!prepared.ok) {
        if ((unanswered(prepared) || wentNowhere(prepared)) && !refusedBeforeSend.has(key))
          return noted(
            key,
            lost.get(key) ?? { kind: 'unknown', clientOrderId: null, nonce: null, ...(isCancel(intent) ? { cancel: true } : {}) },
          );
        return notPrepared(now, key, prepared);
      }
      const neverLeft = refusedBeforeSend.has(key);
      const { venueClientOrderId: clientOrderId, nonce } = prepared.data.prepared;
      const sent = await sendSigned(now, leave, key, prepared.data.prepared, kept, opts);
      if (sent.kind !== 'refused' || sent.code !== PREPARE_UNREAD || neverLeft) return noted(key, sent);
      // Only this second try went nowhere. The first may stand, also when it was sent before the page was loaded again.
      refusedBeforeSend.delete(key);
      const before = lost.get(key);
      return noted(key, {
        kind: 'unknown',
        clientOrderId: before?.clientOrderId ?? clientOrderId,
        nonce: before?.nonce ?? nonce,
        ...(isCancel(intent) ? { cancel: true } : {}),
      });
    })();
    inFlight.set(key, job);
    ended(key, job);
    return job;
  };

  const sendPrepared: VenueActions['sendPrepared'] = async (
    answer,
    { intent, expects, onSigned, signatures: known = signatures, around },
  ) => {
    const now = acting();
    const { actionKey, prepared: p } = answer;
    const kept = known.get(actionKey);
    const again = kept?.digest === p.digest ? kept : undefined;
    if (answer.signed && !again) {
      const last = answer.lastOutcome;
      if (!last?.definite) return noted(actionKey, { kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce });
      memory.answered(actionKey);
      const reusedResult: ActionResult = {
        kind: 'outcome',
        outcome: last,
        reused: true,
        clientOrderId: p.venueClientOrderId,
        nonce: p.nonce,
      };
      reconcileAcceptedCancel({ owner: now.owner, intent, prepared: p, result: reusedResult });
      return noted(actionKey, reusedResult);
    }
    const leave = await memory.before({ intent, key: actionKey });
    if (!isLeave(leave)) return leave;
    if (!again && p.signer.role === 'owner' && (!now.owner || now.stranger))
      return { kind: 'wallet_failed', message: now.say('Signer not on venue network') };
    const signature = again ?? (await signatureFor(now, leave, p, p.signer, expects));
    if ('kind' in signature) return signature;
    known.set(actionKey, signature);
    onSigned?.();
    return noted(actionKey, await sendSigned(now, leave, actionKey, p, signature, { around }));
  };

  return { run, resend, keptSignature: (key) => signatures.get(key), sendPrepared };
}
