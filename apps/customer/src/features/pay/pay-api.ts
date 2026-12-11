import type { P2pCancelReason } from '@intafaced/contracts/p2p-cancel';
import { BANK_SPACES_LIST } from '@intafaced/contracts/bank-spaces-list';
import {
  P2P_ACCESS_ELIGIBILITY,
  P2P_CHAT_MESSAGES_LIST,
  P2P_CHAT_MESSAGES_SEND,
  P2P_CHAT_UNREAD,
  P2P_CONTACTS_BLOCK,
  P2P_CONTACTS_FOLLOW,
  P2P_CONTACTS_LIST,
  P2P_CONTACTS_UNBLOCK,
  P2P_CONTACTS_UNFOLLOW,
  P2P_FIAT_LIST,
  P2P_HEALTH,
  P2P_INSTRUMENTS_CREATE,
  P2P_INSTRUMENTS_LIST,
  P2P_INSTRUMENTS_METHODS_LIST,
  P2P_INSTRUMENTS_REMOVAL_IMPACT,
  P2P_INSTRUMENTS_REMOVE,
  P2P_INSTRUMENTS_REVEAL_MASKED,
  P2P_LIMITS_VERIFICATION,
  P2P_MERCHANTS_ACCEPT_ADVERTISER_TERMS,
  P2P_MERCHANTS_ADVERTISER_TERMS,
  P2P_MERCHANTS_API_ACCESS,
  P2P_MERCHANTS_ME,
  P2P_MERCHANTS_POSTING_ELIGIBILITY,
  P2P_MERCHANTS_PRESENCE,
  P2P_MERCHANTS_SET_PRESENCE,
  P2P_MERCHANTS_SUBMIT_APPLICATION,
  P2P_MERCHANTS_TODOS,
  P2P_MERCHANTS_WITHDRAW,
  P2P_OFFERS_BULK,
  P2P_OFFERS_CLOSE,
  P2P_OFFERS_CREATE,
  P2P_OFFERS_EDIT_QUOTA,
  P2P_OFFERS_GET,
  P2P_OFFERS_LIST,
  P2P_OFFERS_MINE,
  P2P_OFFERS_PAGE,
  P2P_OFFERS_PAUSE,
  P2P_OFFERS_RELIST,
  P2P_OFFERS_RESUME,
  P2P_OFFERS_SELL_BALANCE,
  P2P_OFFERS_SET_VISIBILITY,
  P2P_OFFERS_SHARE_LINKS_CREATE,
  P2P_OFFERS_SHARE_LINKS_LIST,
  P2P_OFFERS_SHARE_LINKS_REVOKE,
  P2P_OFFERS_UPDATE,
  P2P_REPUTATION_APPEAL,
  P2P_REPUTATION_GET,
  P2P_REPUTATION_MY_APPEAL,
  P2P_REVIEWS_EDIT,
  P2P_REVIEWS_FOR_TRADE,
  P2P_REVIEWS_LEAVE,
  P2P_REVIEWS_REPLY,
  P2P_SHARE_TOKEN,
  P2P_TRADES_ATTACH_CONTRACT_DEAL,
  P2P_TRADES_CANCEL,
  P2P_TRADES_CONFIRM_RECEIVED,
  P2P_TRADES_CONTRACT_ESCROW,
  P2P_TRADES_EXPORT,
  P2P_TRADES_GET,
  P2P_TRADES_LOCK_QUOTE,
  P2P_TRADES_MARK_FIAT_SENT,
  P2P_TRADES_PAGE,
  P2P_TRADES_PAYMENT_INSTRUMENT,
  P2P_TRADES_QUOTE,
  P2P_TRADES_RECEIPT,
  P2P_TRADES_RELEASE_STEP_UP_WINDOW,
  P2P_TRADES_REMARK_CASE,
  P2P_TRADES_REMIND,
  P2P_TRADES_REPORT_MISMATCH,
  P2P_TRADES_REPORT_SENSITIVE_REMARK,
  P2P_TRADES_STEP_UP_WINDOW,
  P2P_TRADES_SYNC_CONTRACT_DEAL,
  P2P_TRADES_TAKE,
  P2P_TRADES_VALIDATE_PAYMENT,
} from '@intafaced/contracts/p2p-procedures';
import { payRefusal } from './copy';
import { z } from 'zod';
import type { ApiClient, ApiResult, AppProcedure } from '../../shared/api';
import type { ProcedureInput } from '@intafaced/contracts/procedure';
import { parseAmount } from '../../shared/money';
import { createMoneyClient } from '../money';
import { createMerchantRefundApi } from './merchant-refund-api';
import * as s from './schemas';
import { checkoutOpenInputSchema, webhookDisabledSchema } from '@intafaced/contracts/customer-pay-schemas';
import { shareCopy } from './personal/p2p-share-copy';
import {
  isOwnOffer,
  quoteIsConsistent,
  sameQuoteFigures,
  sameTakeTerms,
  takeRefusalIsDefinite,
  tradeMatchesTake,
  type TakeRequest,
} from './personal/p2p-model';
import {
  createMinimalOriginalJournal,
  type JournalPorts,
  type JournalProblem,
  type JournalStorage,
  type JournalLocks,
} from '../../shared/minimal-original-journal';
import { P2P_DISPUTES_GET, P2P_DISPUTES_OPEN, P2P_DISPUTES_APPEND_EVIDENCE } from '@intafaced/contracts/p2p-disputes-procedures';
import { PAY_MERCHANT_ME } from '@intafaced/contracts/pay-merchant-procedures';
import { PAY_RESOLVE_LINK } from '@intafaced/contracts/pay-resolve-link-procedures';
import { PAY_CHECKOUT_STATUS, PAY_CHECKOUT_OPEN } from '@intafaced/contracts/pay-checkout-procedures';
import {
  IDENTITY_API_KEYS_REVOKE,
  IDENTITY_API_KEYS_CREATE,
  IDENTITY_API_KEYS_LIST,
} from '@intafaced/contracts/identity-api-keys-procedures';
import { BANK_TRANSFERS_QUOTE, BANK_TRANSFERS_SENT, BANK_TRANSFERS_TO_USER } from '@intafaced/contracts/bank-transfers-procedures';
import { callAs } from '../../shared/api';

export type PayBusinessAuthority = {
  verified: true;
  companyId: string;
  companyName: string;
  userId: string;
  merchantId: string;
  scopes: readonly string[];
  confirmable?: readonly ('pay:refund' | 'pay:payout')[];
};

export type PayRecord = AppProcedure & { readonly module: 'pay' };
type PayScope = 'pay:write' | 'pay:refund' | 'pay:payout';

type PayOriginal = { status: 'uncertain'; reference?: string; path?: string; priceId?: string };
function decodePayOriginal(raw: string): PayOriginal {
  if (raw === 'pending' || raw === 'uncertain') return { status: 'uncertain' };
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid Pay original');
  const value = parsed as Record<string, unknown>;
  if (
    value.status !== 'uncertain' ||
    Object.keys(value).some((key) => !['status', 'reference', 'path', 'priceId'].includes(key)) ||
    ('path' in value && !['crypto_invoice', 'card', 'card_mandate'].includes(value.path as string)) ||
    ('priceId' in value && !s.id.safeParse(value.priceId).success) ||
    ('reference' in value && (typeof value.reference !== 'string' || !value.reference || value.reference.length > 200))
  )
    throw new Error('Invalid Pay original');
  return value as PayOriginal;
}

function isolatedPorts(storage?: JournalStorage): JournalPorts {
  const values = new Map<string, string>();
  const held = new Set<string>();
  const durable = storage ?? {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  return {
    durable: () => durable,
    locks: () =>
      ({
        request: async (name: string, _options: unknown, work: (lock: unknown) => unknown) => {
          if (held.has(name)) return work(null);
          held.add(name);
          try {
            return await work({ name });
          } finally {
            held.delete(name);
          }
        },
      }) as JournalLocks,
  };
}

export function createPayMutationGuard(storage?: JournalStorage, requirePersistence = false, suppliedPorts?: JournalPorts) {
  const ports =
    suppliedPorts ?? (requirePersistence ? { durable: () => storage, locks: () => globalThis.navigator?.locks } : isolatedPorts(storage));
  const journals = new Map<string, ReturnType<typeof createMinimalOriginalJournal<PayOriginal>>>();
  const states = new Map<string, { raw: string; status: 'pending' | 'uncertain'; run: object }>();
  const problems = new Map<string, JournalProblem>();
  const known = new Map<string, { raw: string; current: () => boolean; confirmed: boolean }>();
  const journal = (key: string) => {
    if (!journals.has(key)) journals.set(key, createMinimalOriginalJournal(`pay.unresolved:${key}`, decodePayOriginal, ports));
    return journals.get(key)!;
  };
  function inspect(key: string) {
    const original = journal(key).read();
    if (original.status === 'unreadable') problems.set(key, original.reason);
    else if (original.status === 'empty' && states.has(key)) problems.set(key, 'mismatch');
    return original;
  }
  function status(key: string) {
    const original = inspect(key);
    if (original.status === 'unreadable' || problems.has(key)) return 'uncertain' as const;
    if (original.status === 'present') return states.get(key)?.raw === original.raw ? states.get(key)!.status : ('uncertain' as const);
    return null;
  }
  const unavailable = (key: string, reason: JournalProblem) => {
    problems.set(key, reason);
    return payRefusal(key.endsWith(':send') ? 'recoveryStorageBody' : 'deviceRecoveryStorageIsUnavailableEnableSession', {
      code: 'pay.recovery_journal_unavailable',
      reason: 'not_supported',
    });
  };
  async function restore(key: string) {
    const original = journal(key).read();
    if (original.status === 'unreadable') return unavailable(key, original.reason);
    if (original.status === 'present' && original.origin === 'durable') {
      problems.delete(key);
      return { ok: true as const, data: null };
    }
    const result = await journal(key).coordinate(async (lease) => lease.migrateLegacy());
    if (!result.ok && result.reason === 'busy') {
      const returned = journal(key).read();
      if (returned.status === 'empty' && !states.has(key)) {
        problems.delete(key);
        return { ok: true as const, data: null };
      }
    }
    if (!result.ok) return unavailable(key, result.reason);
    if (!result.value.ok) return unavailable(key, result.value.reason);
    problems.delete(key);
    inspect(key);
    return { ok: true as const, data: null };
  }
  async function resolve(key: string, originalRaw: string | null) {
    if (originalRaw === null) return false;
    const result = await journal(key).coordinate(async (lease) => lease.finishExact(originalRaw));
    if (!result.ok || !result.value.ok) {
      problems.set(key, !result.ok ? result.reason : !result.value.ok ? result.value.reason : 'mismatch');
      return false;
    }
    if (states.get(key)?.raw === originalRaw) states.delete(key);
    if (known.get(key)?.raw === originalRaw) known.delete(key);
    problems.delete(key);
    return true;
  }
  async function cleanupKnown(key: string, isCurrent: () => boolean, expectedOriginal: object | null) {
    const original = known.get(key);
    if (!original || original !== expectedOriginal || !original.current() || !isCurrent()) return false;
    const result = await journal(key).coordinate(async (lease) => {
      if (known.get(key) !== original || !original.current() || !isCurrent()) return { ok: false as const, reason: 'inactive' as const };
      const saved = lease.read();
      if (saved.status === 'empty') return { ok: true as const };
      return lease.finishExact(original.raw);
    });
    if (!result.ok || !result.value.ok) {
      problems.set(key, !result.ok ? result.reason : !result.value.ok ? result.value.reason : 'mismatch');
      return false;
    }
    if (known.get(key) === original) known.delete(key);
    if (states.get(key)?.raw === original.raw) states.delete(key);
    problems.delete(key);
    return true;
  }
  async function run<T>(
    key: string,
    action: () => Promise<ApiResult<T>>,
    reference?: string,
    isCurrent?: () => boolean,
    recoveryCurrent = isCurrent ?? (() => true),
    recovery?: { path?: string; priceId?: string },
  ): Promise<ApiResult<T>> {
    if (isCurrent && !isCurrent()) return sendContextChanged();
    const coordinated = await journal(key).coordinate(async (lease): Promise<ApiResult<T>> => {
      if (isCurrent && !isCurrent()) return sendContextChanged();
      const migrated = lease.migrateLegacy();
      if (!migrated.ok) return unavailable(key, migrated.reason);
      const original = lease.read();
      if (original.status === 'unreadable') return unavailable(key, original.reason);
      if (original.status === 'present' || states.has(key))
        return payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.operation_unresolved', reason: 'uncertain' });
      const record = JSON.stringify({
        status: 'uncertain',
        ...(reference ? { reference } : {}),
        ...(recovery?.path ? { path: recovery.path } : {}),
        ...(recovery?.priceId ? { priceId: recovery.priceId } : {}),
      });
      const saved = lease.writeExact(null, record);
      if (!saved.ok) return unavailable(key, saved.reason);
      if (isCurrent && !isCurrent()) {
        const discarded = lease.finishExact(record);
        if (!discarded.ok) problems.set(key, discarded.reason);
        return sendContextChanged();
      }
      const run = {};
      states.set(key, { raw: record, status: 'pending', run });
      let result: ApiResult<T>;
      try {
        result = await action();
      } catch {
        result = payRefusal('theConnectionEndedBeforeTheOutcomeWas', { code: 'pay.operation_unresolved', reason: 'uncertain' });
      }
      if (states.get(key)?.run !== run) return sendContextChanged();
      states.set(key, { raw: record, status: 'uncertain', run });
      if (isCurrent && !isCurrent()) return sendContextChanged();
      if (!result.ok && (result.reason === 'uncertain' || result.reason === 'aborted')) return result;
      known.set(key, { raw: record, current: recoveryCurrent, confirmed: result.ok });
      const cleared = lease.finishExact(record);
      if (cleared.ok) {
        states.delete(key);
        known.delete(key);
        problems.delete(key);
      } else problems.set(key, cleared.reason);
      return result;
    });
    return coordinated.ok ? coordinated.value : unavailable(key, coordinated.reason);
  }
  async function checkOriginal<T>(
    key: string,
    prove: (original: PayOriginal) => Promise<ApiResult<T>>,
    isCurrent: () => boolean,
  ): Promise<ApiResult<T>> {
    const departed = () =>
      payRefusal('theOriginalActionHasNotBeenConfirmed', {
        code: 'pay.reconciliation_context_changed',
        reason: 'aborted',
      });
    if (!isCurrent()) return departed();
    const result = await journal(key).coordinate(async (lease): Promise<ApiResult<T>> => {
      if (!isCurrent()) return departed();
      const migrated = lease.migrateLegacy();
      if (!migrated.ok) return unavailable(key, migrated.reason);
      const original = lease.read();
      if (original.status === 'unreadable') return unavailable(key, original.reason);
      if (original.status !== 'present')
        return payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.operation_unresolved', reason: 'uncertain' });
      const confirmed = await prove(original.value);
      if (!isCurrent()) return departed();
      if (!confirmed.ok) return confirmed;
      known.set(key, { raw: original.raw, current: isCurrent, confirmed: true });
      const cleared = lease.finishExact(original.raw);
      if (cleared.ok) {
        states.delete(key);
        known.delete(key);
        problems.delete(key);
      } else problems.set(key, cleared.reason);
      return confirmed;
    });
    if (result.ok) return result.value;
    if (result.reason === 'busy')
      return payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.reconciliation_in_progress', reason: 'uncertain' });
    return unavailable(key, result.reason);
  }
  return {
    status,
    run,
    resolve,
    restore,
    cleanupKnown,
    checkOriginal,
    problem: (key: string) => {
      inspect(key);
      return problems.get(key) ?? null;
    },
    knownCleanup: (key: string) => {
      const original = known.get(key);
      return Boolean(original?.current());
    },
    knownProof: (key: string): object | null => {
      const original = known.get(key);
      return original?.current() ? original : null;
    },
    knownConfirmed: (key: string) => {
      const original = known.get(key);
      return Boolean(original?.current() && original.confirmed);
    },
    original: (key: string) => {
      const original = inspect(key);
      return original.status === 'present' ? original : null;
    },
    references: (key: string) => {
      const original = inspect(key);
      return original.status === 'present'
        ? [original.value.reference].filter((value): value is string => Boolean(value))
        : original.status === 'unreadable'
          ? (original.originals ?? []).flatMap((entry) => (entry.value.reference ? [entry.value.reference] : []))
          : [];
    },
    reference: (key: string) => {
      const original = inspect(key);
      return original.status === 'present' ? (original.value.reference ?? null) : null;
    },
  };
}
export type PayMutationGuard = ReturnType<typeof createPayMutationGuard>;
let browserGuard: PayMutationGuard | undefined;
function payMutationGuard() {
  if (!browserGuard)
    browserGuard = createPayMutationGuard(undefined, true, {
      durable: () => globalThis.localStorage,
      legacy: () => globalThis.sessionStorage,
      locks: () => globalThis.navigator?.locks,
    });
  return browserGuard;
}

function sendContextChanged() {
  return payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.send_context_changed', reason: 'aborted' });
}

const isTradeAbsent = (result: { code?: string }) => result.code === 'p2p.trade_not_found';

const placedUnderHeld = new WeakSet<object>();
export function wasPlacedUnderHeldReference(trade: object): boolean {
  return placedUnderHeld.has(trade);
}

function takeRefusal(code: string, reason: Extract<ApiResult<never>, { ok: false }>['reason']): Extract<ApiResult<never>, { ok: false }> {
  return { ok: false, reason, message: 'The order was not placed.', code };
}

export const PAUSED_OFFERS_SHOWN = 200;
const CONTACT_CHANGES = {
  follow: P2P_CONTACTS_FOLLOW,
  unfollow: P2P_CONTACTS_UNFOLLOW,
  block: P2P_CONTACTS_BLOCK,
  unblock: P2P_CONTACTS_UNBLOCK,
} as const;

function shareLinkRefusal<T>(result: ApiResult<T>): ApiResult<T> {
  if (result.ok) return result;
  const key =
    result.code === 'p2p.offer_private'
      ? 'linkPrivate'
      : result.code === 'p2p.share_link_expired'
        ? 'linkExpired'
        : result.code === 'p2p.share_link_revoked'
          ? 'linkRevoked'
          : null;
  return key ? { ...result, message: shareCopy.t(key) } : result;
}

const TODOS_SHOWN = 100;
export const CLOSED_OFFERS_SHOWN = 50;

export function createPersonalPayApi(
  api: ApiClient,
  userId: string | null,
  guard = payMutationGuard(),
  p2pCurrent: () => boolean = () => api.canWrite(),
) {
  const signedIn = () => (userId ? null : payRefusal('signInToUseYourOwnPay', { code: 'pay.session_required', reason: 'unauthorized' }));
  const shareTokens = new Map<string, string>();
  const shareOf = (offerId: string) => {
    const token = shareTokens.get(offerId.toLowerCase());
    return token ? { shareToken: token } : {};
  };
  const p2pDeparted = () => payRefusal('p2pViewChanged', { code: 'pay.p2p_view_changed', reason: 'aborted' });
  async function currentTrade(tradeId: string, signal?: AbortSignal) {
    const denied = signedIn();
    if (denied) return denied;
    if (!p2pCurrent()) return p2pDeparted();
    const result = await api.call(P2P_TRADES_GET, { tradeId }, { signal });
    if (!p2pCurrent()) return p2pDeparted();
    if (!result.ok) return result;
    if (result.data.id.toLowerCase() !== tradeId.toLowerCase())
      return payRefusal('p2pProjectionMismatch', { code: 'pay.trade_projection_invalid', reason: 'invalid_response' });
    if (result.data.buyerId !== userId && result.data.sellerId !== userId)
      return payRefusal('thisOrderBelongsToAnotherAccount', { code: 'pay.trade_not_owned' });
    return result;
  }
  const sameImmutableTerms = (a: s.Trade, b: s.Trade) =>
    a.id.toLowerCase() === b.id.toLowerCase() &&
    a.offerId.toLowerCase() === b.offerId.toLowerCase() &&
    a.sellerId === b.sellerId &&
    a.buyerId === b.buyerId &&
    a.asset === b.asset &&
    a.fiatCurrency === b.fiatCurrency &&
    a.method === b.method &&
    parseAmount(a.amount) === parseAmount(b.amount) &&
    parseAmount(a.fiatAmount) === parseAmount(b.fiatAmount) &&
    parseAmount(a.price) === parseAmount(b.price) &&
    (a.terms === undefined || b.terms === undefined || a.terms === b.terms) &&
    (a.feeBps === undefined || b.feeBps === undefined || a.feeBps === b.feeBps);
  const sameTerms = (a: s.Trade, b: s.Trade) => sameImmutableTerms(a, b) && a.status === b.status && a.deadlineAt === b.deadlineAt;
  async function currentOffer(offerId: string, signal?: AbortSignal) {
    const denied = signedIn();
    if (denied) return denied;
    if (!p2pCurrent()) return p2pDeparted();
    const result = shareLinkRefusal(await api.call(P2P_OFFERS_GET, { offerId, ...shareOf(offerId) }, { signal }));
    if (!p2pCurrent()) return p2pDeparted();
    if (result.ok && result.data.id.toLowerCase() !== offerId.toLowerCase())
      return payRefusal('p2pOfferProjectionMismatch', { code: 'pay.offer_projection_invalid', reason: 'invalid_response' });
    return result;
  }
  const sameOfferTerms = (a: s.Offer, b: s.Offer) =>
    a.id.toLowerCase() === b.id.toLowerCase() &&
    a.makerId === b.makerId &&
    a.side === b.side &&
    a.asset === b.asset &&
    a.fiatCurrency === b.fiatCurrency &&
    a.priceType === b.priceType &&
    parseAmount(a.price) === parseAmount(b.price) &&
    parseAmount(a.minAmount) === parseAmount(b.minAmount) &&
    parseAmount(a.maxAmount) === parseAmount(b.maxAmount) &&
    parseAmount(a.remainingAmount) === parseAmount(b.remainingAmount) &&
    a.status === b.status &&
    a.terms === b.terms &&
    JSON.stringify(a.methods) === JSON.stringify(b.methods);
  async function spaces(signal?: AbortSignal) {
    const denied = signedIn();
    if (denied) return denied;
    const result = await api.call(BANK_SPACES_LIST, { limit: 200 }, { signal });
    if (!result.ok) return result;
    const payable = result.data.filter((space) => space.ledgerAccount !== null || space.heldAt !== null);
    if (
      payable.some(
        (space) =>
          space.ledgerAccount !== null &&
          (space.ledgerAccount.assetId !== space.assetId ||
            (space.kind === 'primary'
              ? space.ledgerAccount.ownerType !== 'user' || space.ledgerAccount.ownerId !== userId
              : space.ledgerAccount.ownerType !== 'subaccount' || space.ledgerAccount.ownerId !== space.id)),
      )
    )
      return payRefusal('theSourceAccountProjectionDoesNotMatch', { code: 'pay.source_projection_invalid', reason: 'invalid_response' });
    return { ok: true as const, data: payable };
  }
  return {
    spaces,
    quote: (input: { assetId: string; amount: string }, signal?: AbortSignal) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(BANK_TRANSFERS_QUOTE, input, { signal }),
    async send(input: z.infer<typeof s.sendInput>, isCurrent?: () => boolean, recoveryCurrent?: () => boolean) {
      if (isCurrent && !isCurrent()) return sendContextChanged();
      const denied = signedIn();
      if (denied) return denied;
      const key = `${userId}:send`;
      if (guard.status(key))
        return guard.problem(key)
          ? payRefusal('recoveryStorageBody', { code: 'pay.recovery_journal_unavailable', reason: 'not_supported' })
          : payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.operation_unresolved', reason: 'uncertain' });
      const parsed = s.sendInput.safeParse(input);
      if (!parsed.success) return payRefusal('invalidSendInput', { code: 'pay.input_invalid', reason: 'error' });
      if (parsed.data.toUserId === userId)
        return payRefusal('chooseAnotherRecipientAccount', { code: 'pay.recipient_self', reason: 'error' });
      const sources = await spaces();
      if (isCurrent && !isCurrent()) return sendContextChanged();
      if (!sources.ok) return sources;
      const source = sources.data.find((space) => space.id === parsed.data.fromSpaceId);
      if (!source) return payRefusal('selectOneOfYourOwnSourceSpaces', { code: 'pay.source_invalid' });
      if (source.lockedUntil && Date.parse(source.lockedUntil) > Date.now())
        return payRefusal('thisSpaceIsLockedChooseAnUnlocked', { code: 'pay.source_locked' });
      if (parseAmount(parsed.data.amount) > parseAmount(source.balance))
        return payRefusal('theAmountExceedsTheSourceSLedger', { code: 'pay.amount_exceeds_balance', reason: 'error' });
      return guard.run(
        `${userId}:send`,
        () =>
          callAs(
            api,
            BANK_TRANSFERS_TO_USER,
            parsed.data,
            s.sendOutput.refine(
              (data) => parseAmount(data.amount) === parseAmount(parsed.data.amount),
              'The confirmed amount does not match the reviewed amount',
            ),
          ),
        parsed.data.transferId,
        isCurrent,
        recoveryCurrent,
      );
    },
    unsettledSend: () => guard.reference(`${userId}:send`),
    settleSend: (isCurrent: () => boolean) =>
      guard.checkOriginal(
        `${userId}:send`,
        async (original) => {
          const unresolved = () =>
            payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.operation_unresolved', reason: 'uncertain' });
          if (!original.reference) return unresolved();
          const read = await api.call(BANK_TRANSFERS_SENT, { transferId: original.reference });
          if (!read.ok) return read;
          return read.data.status === 'completed' ? read : unresolved();
        },
        isCurrent,
      ),
    offers: (input: { asset?: string; fiatCurrency?: string; side?: 'buy' | 'sell'; limit: number }, signal?: AbortSignal) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_OFFERS_LIST, input, { signal }),
    offerPage: (input: s.BoardQuery & { makerId?: string; limit: number; cursor?: string | null }, signal?: AbortSignal) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_OFFERS_PAGE, input, { signal }),
    offer: currentOffer,
    trade: currentTrade,
    orderPage: ({ tab, cursor, limit }: { limit: number; tab?: s.OrderTab; cursor?: string | null }, signal?: AbortSignal) =>
      signedIn()
        ? Promise.resolve(signedIn()!)
        : api.call(P2P_TRADES_PAGE, { limit, ...(tab ? { tab } : {}), ...(cursor ? { cursor } : {}) }, { signal }),
    exportOrders: (range: { from: string; to: string }, signal?: AbortSignal) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_TRADES_EXPORT, { ...range, format: 'csv' }, { signal }),
    receipt: (tradeId: string) => (signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_TRADES_RECEIPT, { tradeId })),
    orderReviews: (tradeId: string, signal?: AbortSignal) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_REVIEWS_FOR_TRADE, { tradeId }, { signal }),
    leaveReview: (input: { tradeId: string; rating: 'good' | 'bad'; comment?: string; explanation?: string }) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_REVIEWS_LEAVE, input),
    editReview: (input: { tradeId: string; rating: 'good' | 'bad'; comment?: string; explanation?: string }) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_REVIEWS_EDIT, input),
    replyReview: (input: { tradeId: string; text: string }) =>
      signedIn() ? Promise.resolve(signedIn()!) : api.call(P2P_REVIEWS_REPLY, input),
    health: (signal?: AbortSignal) => api.call(P2P_HEALTH, undefined, { signal, accept: (health) => health.ok }),
    fiat: (signal?: AbortSignal) => api.call(P2P_FIAT_LIST, undefined, { signal }),
    methods: (signal?: AbortSignal) => api.call(P2P_INSTRUMENTS_METHODS_LIST, { limit: 200 }, { signal }),
    instruments: (limit: number, signal?: AbortSignal) => api.call(P2P_INSTRUMENTS_LIST, { limit }, { signal }),
    async destination(tradeId: string, signal?: AbortSignal, expected?: { method: string; fiatCurrency: string }) {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      const result = await api.call(P2P_TRADES_PAYMENT_INSTRUMENT, { tradeId }, { signal });
      if (!p2pCurrent()) return p2pDeparted();
      if (!result.ok) return result;
      if (
        result.data.tradeId.toLowerCase() !== tradeId.toLowerCase() ||
        (expected &&
          (result.data.methodId.toLowerCase() !== expected.method.toLowerCase() || result.data.fiatCurrency !== expected.fiatCurrency))
      )
        return payRefusal('p2pPaymentProjectionMismatch', { code: 'pay.trade_destination_mismatch', reason: 'invalid_response' });
      return result;
    },
    availableBalance: async (asset: string, signal?: AbortSignal): Promise<ApiResult<string>> => {
      const denied = signedIn();
      if (denied) return denied;
      const result = await createMoneyClient(api).balances(signal);
      if (!result.ok) return result;
      const names = Object.keys(result.data.balances);
      const key = names.find((name) => name === asset) ?? names.find((name) => name.toLowerCase() === asset.toLowerCase());
      return { ok: true, data: key === undefined ? '0' : result.data.balances[key]!.free };
    },
    contractEscrow: (asset: string, signal?: AbortSignal) => api.call(P2P_TRADES_CONTRACT_ESCROW, { asset }, { signal }),
    attachContractDeal: (tradeId: string, dealId: string) => api.call(P2P_TRADES_ATTACH_CONTRACT_DEAL, { tradeId, dealId }),
    syncContractDeal: (tradeId: string) => api.call(P2P_TRADES_SYNC_CONTRACT_DEAL, { tradeId }),
    reputation: async (counterparty: string, signal?: AbortSignal) => {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      const result = await api.call(P2P_REPUTATION_GET, { userId: counterparty }, { signal });
      return p2pCurrent() ? result : p2pDeparted();
    },
    myAppeal(signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_REPUTATION_MY_APPEAL, undefined, { signal });
    },
    appealCompletion(input: { tradeId: string; reason: string }) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_REPUTATION_APPEAL, input);
    },
    viewer: userId,
    chatMessages(tradeId: string, page: { cursor: string | null; limit: number }, signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_CHAT_MESSAGES_LIST, { tradeId, limit: page.limit, ...(page.cursor ? { cursor: page.cursor } : {}) }, { signal });
    },
    chatSend(tradeId: string, text: string, clientId: string, signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_CHAT_MESSAGES_SEND, { tradeId, text, clientId }, { signal });
    },
    chatUnread(tradeId: string, signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_CHAT_UNREAD, { tradeId }, { signal });
    },
    contacts(signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_CONTACTS_LIST, undefined, { signal });
    },
    setContact(change: 'follow' | 'unfollow' | 'block' | 'unblock', peerId: string, idempotencyKey: string, signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(CONTACT_CHANGES[change], { peerId, idempotencyKey }, { signal });
    },
    eligibility(signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      return api.call(P2P_ACCESS_ELIGIBILITY, undefined, { signal });
    },
    advertiserTerms(signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      return api.call(P2P_MERCHANTS_ADVERTISER_TERMS, undefined, { signal });
    },
    acceptAdvertiserTerms(version: string) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      return api.call(P2P_MERCHANTS_ACCEPT_ADVERTISER_TERMS, { version });
    },
    sellBalance(asset: string, signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      return api.call(P2P_OFFERS_SELL_BALANCE, { asset }, { signal });
    },
    levelLimits(signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      return api.call(P2P_LIMITS_VERIFICATION, undefined, { signal });
    },
    postingEligibility(fiatCurrency: string, signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      return api.call(P2P_MERCHANTS_POSTING_ELIGIBILITY, { fiatCurrency }, { signal });
    },
    postOffer(input: s.PostOfferInput, idempotencyKey: string, termsVersion: string) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(
        P2P_OFFERS_CREATE,
        { ...input, idempotencyKey, advertiserTermsVersion: termsVersion },
        { accept: (offer) => offer.makerId === userId },
      );
    },
    updateOffer(offerId: string, changes: s.OfferUpdateInput, idempotencyKey: string) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(
        P2P_OFFERS_UPDATE,
        { offerId, idempotencyKey, ...changes },
        { accept: (offer) => offer.makerId === userId && offer.id === offerId.toLowerCase() },
      );
    },
    standing: (signal?: AbortSignal) => api.call(P2P_MERCHANTS_ME, undefined, { signal }),
    apiAccess: (signal?: AbortSignal) => api.call(P2P_MERCHANTS_API_ACCESS, undefined, { signal }),
    applyProgramme: () =>
      guard.run(`${userId}:p2p-programme`, () => api.call(P2P_MERCHANTS_SUBMIT_APPLICATION, undefined), undefined, p2pCurrent),
    withdrawProgramme: (reason: string) =>
      guard.run(`${userId}:p2p-programme`, () => api.call(P2P_MERCHANTS_WITHDRAW, { reason }), undefined, p2pCurrent),
    dispute: (tradeId: string, signal?: AbortSignal) => api.call(P2P_DISPUTES_GET, { tradeId }, { signal }),
    async manageOffer(
      offerId: string,
      action: 'pause' | 'resume' | 'close',
      review?: { expected: s.Offer; current: () => boolean; recoveryCurrent?: () => boolean },
    ) {
      const denied = signedIn();
      if (denied) return denied;
      const current = () => p2pCurrent() && (review?.current() ?? true);
      if (!current()) return p2pDeparted();
      const latest = await currentOffer(offerId);
      if (!current()) return p2pDeparted();
      if (!latest.ok) return latest;
      if (latest.data.makerId !== userId) return payRefusal('onlyTheOfferSMakerCanManage', { code: 'pay.offer_not_owned' });
      if (review && !sameOfferTerms(latest.data, review.expected))
        return payRefusal('p2pOfferTermsChanged', { code: 'pay.offer_terms_changed', reason: 'invalid_response' });
      if (
        latest.data.status === 'closed' ||
        (action === 'pause' && latest.data.status !== 'active') ||
        (action === 'resume' && latest.data.status !== 'paused')
      )
        return payRefusal('p2pOfferTermsChanged', { code: 'pay.offer_action_invalid', reason: 'invalid_response' });
      const expectedStatus = action === 'pause' ? 'paused' : action === 'resume' ? 'active' : 'closed';
      return guard.run(
        `${userId}:offer:${offerId}`,
        async () => {
          const record = action === 'pause' ? P2P_OFFERS_PAUSE : action === 'resume' ? P2P_OFFERS_RESUME : P2P_OFFERS_CLOSE;
          const result = await api.call(record, { offerId });
          if (
            result.ok &&
            (result.data.id.toLowerCase() !== offerId.toLowerCase() ||
              result.data.makerId !== userId ||
              result.data.status !== expectedStatus)
          )
            return payRefusal('theOriginalOfferActionHasNotBeen', { code: 'pay.offer_original_mismatch', reason: 'uncertain' });
          return result;
        },
        action,
        current,
        () => p2pCurrent() && (review?.recoveryCurrent?.() ?? review?.current() ?? true),
      );
    },
    async manageTrade(
      tradeId: string,
      action: 'markFiatSent' | 'confirmReceived' | 'cancel',
      reason?: string | { code: P2pCancelReason },
      review?: { expected: s.Trade; current: () => boolean },
      stepUpApprovalId?: string,
    ) {
      const denied = signedIn();
      if (denied) return denied;
      const current = () => p2pCurrent() && (review?.current() ?? true);
      if (!current()) return p2pDeparted();
      const latest = await currentTrade(tradeId);
      if (!current()) return p2pDeparted();
      if (!latest.ok) return latest;
      const trade = latest.data;
      if (review && !sameTerms(trade, review.expected))
        return payRefusal('p2pTermsChanged', { code: 'pay.trade_terms_changed', reason: 'invalid_response' });
      if (action === 'markFiatSent' && (trade.buyerId !== userId || trade.status !== 'escrowed'))
        return payRefusal('onlyTheBuyerOfAnEscrowedOrder', { code: 'pay.trade_action_invalid' });
      if (action === 'confirmReceived' && (trade.sellerId !== userId || trade.status !== 'fiat_sent'))
        return payRefusal('releaseRequiresTheSellerToConfirmAn', { code: 'pay.trade_action_invalid' });
      if (action === 'cancel' && !['created', 'escrowed'].includes(trade.status))
        return payRefusal('thisOrderCannotBeCancelledInIts', { code: 'pay.trade_action_invalid' });
      return guard.run(
        `${userId}:trade:${tradeId}`,
        () => {
          const accept = (result: s.Trade) =>
            sameImmutableTerms(result, trade) &&
            (action === 'markFiatSent'
              ? result.status === 'fiat_sent'
              : action === 'confirmReceived'
                ? result.status === 'released' && result.resolution === 'released'
                : result.status === 'cancelled' && ['refunded', 'voided'].includes(result.resolution ?? ''));
          if (action === 'markFiatSent') return api.call(P2P_TRADES_MARK_FIAT_SENT, { tradeId }, { accept });
          if (action === 'confirmReceived')
            return api.call(P2P_TRADES_CONFIRM_RECEIVED, { tradeId, ...(stepUpApprovalId ? { stepUpApprovalId } : {}) }, { accept });
          return api.call(
            P2P_TRADES_CANCEL,
            { tradeId, ...(reason ? (typeof reason === 'string' ? { reason } : { reasonCode: reason.code }) : {}) },
            { accept },
          );
        },
        action,
        current,
        p2pCurrent,
      );
    },
    async reconcileTrade(tradeId: string) {
      const denied = signedIn();
      if (denied) return denied;
      return guard.checkOriginal(
        `${userId}:trade:${tradeId}`,
        async (original) => {
          const action = original.reference;
          const latest = await api.call(P2P_TRADES_GET, { tradeId });
          if (!latest.ok) return latest;
          const trade = latest.data;
          if (trade.id !== tradeId)
            return payRefusal('theOriginalOrderActionIsStillUnresolved', {
              code: 'pay.trade_original_mismatch',
              reason: 'invalid_response',
            });
          if (trade.buyerId !== userId && trade.sellerId !== userId)
            return payRefusal('thisOrderBelongsToAnotherAccount', { code: 'pay.trade_not_owned' });
          const confirmed =
            action === 'markFiatSent'
              ? ['fiat_sent', 'disputed', 'released', 'cancelled'].includes(trade.status)
              : action === 'confirmReceived'
                ? trade.status === 'released' &&
                  trade.resolution === 'released' &&
                  z.string().datetime({ offset: true }).safeParse(trade.settledAt).success
                : action === 'cancel'
                  ? trade.status === 'cancelled' &&
                    trade.resolution === 'refunded' &&
                    z.string().datetime({ offset: true }).safeParse(trade.settledAt).success
                  : false;
          return confirmed
            ? latest
            : payRefusal('theOriginalOrderActionIsStillUnresolved', { code: 'pay.operation_unresolved', reason: 'uncertain' });
        },
        p2pCurrent,
      );
    },
    async reconcileOffer(offerId: string, frameCurrent: () => boolean = () => true) {
      const denied = signedIn();
      if (denied) return denied;
      return guard.checkOriginal(
        `${userId}:offer:${offerId}`,
        async (original) => {
          const action = original.reference;
          const latest = await currentOffer(offerId);
          if (!latest.ok && latest.code === 'pay.offer_projection_invalid')
            return payRefusal('theOriginalOfferActionHasNotBeen', { code: 'pay.offer_original_mismatch', reason: 'invalid_response' });
          if (!latest.ok) return latest;
          if (latest.data.id.toLowerCase() !== offerId.toLowerCase())
            return payRefusal('theOriginalOfferActionHasNotBeen', { code: 'pay.offer_original_mismatch', reason: 'invalid_response' });
          if (latest.data.makerId !== userId) return payRefusal('onlyTheOfferSMakerCanManage', { code: 'pay.offer_not_owned' });
          const expected = action === 'pause' ? 'paused' : action === 'resume' ? 'active' : action === 'close' ? 'closed' : null;
          return expected && latest.data.status === expected
            ? latest
            : payRefusal('theOriginalOfferActionHasNotBeen', { code: 'pay.operation_unresolved', reason: 'uncertain' });
        },
        () => p2pCurrent() && frameCurrent(),
      );
    },
    async quoteTake(offer: s.Offer, request: TakeRequest, signal?: AbortSignal) {
      const denied = signedIn();
      if (denied) return denied;
      if (isOwnOffer(offer, userId)) return takeRefusal('pay.take_own_offer', 'forbidden');
      if (request.offerId.toLowerCase() !== offer.id.toLowerCase()) return takeRefusal('pay.take_terms_changed', 'invalid_response');
      if (!p2pCurrent()) return p2pDeparted();
      const result = shareLinkRefusal(await api.call(P2P_TRADES_QUOTE, { ...request, ...shareOf(offer.id) }, { signal }));
      if (!p2pCurrent()) return p2pDeparted();
      if (!result.ok) return result;
      return quoteIsConsistent(offer, request, result.data) ? result : takeRefusal('pay.take_quote_invalid', 'invalid_response');
    },
    async lockQuote(offer: s.Offer, request: TakeRequest, signal?: AbortSignal): Promise<ApiResult<s.TakeQuote>> {
      const denied = signedIn();
      if (denied) return denied;
      if (isOwnOffer(offer, userId)) return takeRefusal('pay.take_own_offer', 'forbidden');
      if (request.offerId.toLowerCase() !== offer.id.toLowerCase()) return takeRefusal('pay.take_terms_changed', 'invalid_response');
      if (!p2pCurrent()) return p2pDeparted();
      let quoteId: string;
      try {
        quoteId = globalThis.crypto.randomUUID();
      } catch {
        return takeRefusal('pay.take_quote_invalid', 'not_supported');
      }
      const result = shareLinkRefusal(await api.call(P2P_TRADES_LOCK_QUOTE, { ...request, ...shareOf(offer.id), quoteId }, { signal }));
      if (!p2pCurrent()) return p2pDeparted();
      if (!result.ok) return result;
      const { expiresAt: _serverEnd, expiresInMs, ...figures } = result.data;
      const held: s.TakeQuote = { ...figures, reservationExpiresAt: new Date(Date.now() + expiresInMs).toISOString() };
      return quoteIsConsistent(offer, request, held) && held.quoteId === quoteId
        ? { ok: true, data: held }
        : takeRefusal('pay.take_quote_invalid', 'invalid_response');
    },
    async coinForFiat(offer: s.Offer, input: { fiatAmount: string; method: string }, signal?: AbortSignal): Promise<ApiResult<string>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      const result = await api.call(
        P2P_TRADES_QUOTE,
        { offerId: offer.id.toLowerCase(), fiatAmount: input.fiatAmount, method: input.method, ...shareOf(offer.id) },
        { signal },
      );
      if (!p2pCurrent()) return p2pDeparted();
      if (!result.ok) return result;
      return parseAmount(result.data.fiatAmount) === parseAmount(input.fiatAmount)
        ? { ok: true, data: result.data.amount }
        : takeRefusal('pay.take_quote_invalid', 'invalid_response');
    },
    async takeOffer(
      offer: s.Offer,
      request: TakeRequest,
      reviewed: {
        quote: s.TakeQuote;
        current: () => boolean;
        recoveryCurrent?: () => boolean;
        stepUpApprovalId?: string;
        contractEscrow?: { buyerWallet: string };
      },
    ) {
      const denied = signedIn();
      if (denied) return denied;
      const me = userId!;
      const current = () => p2pCurrent() && reviewed.current();
      if (!current()) return p2pDeparted();
      if (isOwnOffer(offer, me)) return takeRefusal('pay.take_own_offer', 'forbidden');
      if (request.offerId.toLowerCase() !== offer.id.toLowerCase()) return takeRefusal('pay.take_terms_changed', 'invalid_response');
      const key = `${me}:take:${offer.id.toLowerCase()}`;
      const readOrder = async (tradeId: string, against: Pick<TakeRequest, 'amount' | 'method'> | null) => {
        const latest = await api.call(P2P_TRADES_GET, { tradeId });
        if (!latest.ok) return latest;
        return tradeMatchesTake(latest.data, offer, me, against, tradeId) ? latest : takeRefusal('pay.take_unconfirmed', 'uncertain');
      };
      const preflight = async () => {
        const latest = await currentOffer(offer.id);
        if (!current()) return p2pDeparted();
        if (!latest.ok) return latest;
        if (isOwnOffer(latest.data, me)) return takeRefusal('pay.take_own_offer', 'forbidden');
        if (latest.data.status !== 'active') return takeRefusal('pay.take_offer_unavailable', 'forbidden');
        if (!sameTakeTerms(latest.data, offer)) return takeRefusal('pay.take_terms_changed', 'invalid_response');
        const again = await api.call(P2P_TRADES_QUOTE, { ...request, ...shareOf(offer.id) });
        if (!current()) return p2pDeparted();
        if (!again.ok) return again;
        if (!quoteIsConsistent(latest.data, request, again.data) || !sameQuoteFigures(again.data, reviewed.quote))
          return takeRefusal('pay.take_quote_changed', 'invalid_response');
        return null;
      };
      const place = async (tradeId: string): Promise<ApiResult<s.Trade>> => {
        const sent = await api.call(P2P_TRADES_TAKE, {
          offerId: request.offerId,
          tradeId,
          amount: request.amount,
          method: request.method,
          ...(reviewed.quote.quoteId ? { quoteId: reviewed.quote.quoteId } : {}),
          ...shareOf(offer.id),
          ...(reviewed.stepUpApprovalId ? { stepUpApprovalId: reviewed.stepUpApprovalId } : {}),
          ...(reviewed.contractEscrow ? { escrowKind: 'contract' as const, buyerWallet: reviewed.contractEscrow.buyerWallet } : {}),
        });
        if (sent.ok)
          return tradeMatchesTake(sent.data, offer, me, request, tradeId) ? sent : takeRefusal('pay.take_unconfirmed', 'uncertain');
        if (takeRefusalIsDefinite(sent)) return shareLinkRefusal(sent);
        const found = await readOrder(tradeId, request);
        if (found.ok) return found;
        return { ...sent, reason: 'uncertain', code: sent.code ?? 'pay.take_unconfirmed' };
      };
      if (guard.status(key) === 'uncertain') {
        const held = guard.original(key);
        const heldId = held?.value.reference;
        if (!held || !heldId || !s.id.safeParse(heldId).success)
          return payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.operation_unresolved', reason: 'uncertain' });
        let proven = false;
        const afterRefusal = async (refusal: Extract<ApiResult<never>, { ok: false }>): Promise<ApiResult<s.Trade>> => {
          if (refusal.reason === 'aborted') return refusal;
          const again = await readOrder(heldId, null);
          if (again.ok) return again;
          if (isTradeAbsent(again)) {
            proven = true;
            return refusal;
          }
          return takeRefusal('pay.take_unconfirmed', 'uncertain');
        };
        const outcome = await guard.checkOriginal<s.Trade>(
          key,
          async () => {
            const existing = await readOrder(heldId, null);
            if (existing.ok) return existing;
            if (!isTradeAbsent(existing)) return takeRefusal('pay.take_unconfirmed', 'uncertain');
            const refused = await preflight();
            if (refused) return afterRefusal(refused);
            const replayed = await place(heldId);
            if (replayed.ok) {
              placedUnderHeld.add(replayed.data);
              return replayed;
            }
            return takeRefusalIsDefinite(replayed) ? afterRefusal(replayed) : replayed;
          },
          current,
        );
        if (proven) await guard.resolve(key, held.raw);
        return outcome;
      }
      const refused = await preflight();
      if (refused) return refused;
      let tradeId: string;
      try {
        tradeId = globalThis.crypto.randomUUID();
      } catch {
        return payRefusal('deviceRecoveryStorageIsUnavailableEnableSession', {
          code: 'pay.recovery_journal_unavailable',
          reason: 'not_supported',
        });
      }
      return guard.run(key, () => place(tradeId), tradeId, current, reviewed.recoveryCurrent ?? p2pCurrent);
    },
    takeStepUpWindow: (signal?: AbortSignal) => api.call(P2P_TRADES_STEP_UP_WINDOW, undefined, { signal }),
    releaseStepUpWindow: (signal?: AbortSignal) => api.call(P2P_TRADES_RELEASE_STEP_UP_WINDOW, undefined, { signal }),
    async reconcileTake(offer: s.Offer, frameCurrent: () => boolean = () => true) {
      const denied = signedIn();
      if (denied) return denied;
      const me = userId!;
      return guard.checkOriginal(
        `${me}:take:${offer.id.toLowerCase()}`,
        async (original) => {
          const tradeId = original.reference;
          if (!tradeId || !s.id.safeParse(tradeId).success) return takeRefusal('pay.take_unconfirmed', 'uncertain');
          const latest = await api.call(P2P_TRADES_GET, { tradeId });
          if (!latest.ok)
            return isTradeAbsent(latest)
              ? takeRefusal('pay.take_not_found', 'uncertain')
              : takeRefusal('pay.take_unconfirmed', 'uncertain');
          return tradeMatchesTake(latest.data, offer, me, null, tradeId) ? latest : takeRefusal('pay.take_unconfirmed', 'uncertain');
        },
        () => p2pCurrent() && frameCurrent(),
      );
    },
    openDispute: (tradeId: string, reason: string) =>
      guard.run(`${userId}:dispute:${tradeId}`, () => api.call(P2P_DISPUTES_OPEN, { tradeId, reason }), undefined, p2pCurrent),
    remindSeller: (tradeId: string) =>
      guard.run(`${userId}:remind:${tradeId}`, () => api.call(P2P_TRADES_REMIND, { tradeId }), undefined, p2pCurrent),
    async reportSensitiveRemark(tradeId: string, caseId: string, remark: string): Promise<ApiResult<s.RemarkCase>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(P2P_TRADES_REPORT_SENSITIVE_REMARK, { caseId, tradeId, remark });
    },
    async remarkCase(tradeId: string, signal?: AbortSignal): Promise<ApiResult<s.RemarkCasesOn>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(P2P_TRADES_REMARK_CASE, { tradeId }, { signal });
    },
    reportMismatch: (tradeId: string, kind: s.TradeMismatch['kind'], amountReceived: string) =>
      guard.run(
        `${userId}:mismatch:${tradeId}`,
        () => api.call(P2P_TRADES_REPORT_MISMATCH, { tradeId, kind, amountReceived }),
        undefined,
        p2pCurrent,
      ),
    validatePayment: (tradeId: string, stepUpApprovalId?: string) =>
      guard.run(
        `${userId}:validate:${tradeId}`,
        () => api.call(P2P_TRADES_VALIDATE_PAYMENT, { tradeId, ...(stepUpApprovalId ? { stepUpApprovalId } : {}) }),
        undefined,
        p2pCurrent,
      ),
    appendEvidence: (tradeId: string, evidence: string) =>
      guard.run(
        `${userId}:evidence:${tradeId}`,
        () => api.call(P2P_DISPUTES_APPEND_EVIDENCE, { tradeId, evidence: [evidence] }),
        undefined,
        p2pCurrent,
      ),
    async addInstrument(input: {
      instrumentId: string;
      methodId: string;
      country: string;
      fiatCurrency: string;
      label: string;
      details: Record<string, string>;
      stepUpApprovalId?: string;
    }): Promise<ApiResult<s.Instrument>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      const result = await api.call(P2P_INSTRUMENTS_CREATE, input);
      if (result.ok || result.reason !== 'uncertain') return result;
      const listed = await api.call(P2P_INSTRUMENTS_LIST, { limit: 200 });
      const stored = listed.ok ? listed.data.find((row) => row.id.toLowerCase() === input.instrumentId.toLowerCase()) : undefined;
      return stored ? { ok: true, data: stored } : result;
    },
    async methodRemovalImpact(instrumentId: string, signal?: AbortSignal): Promise<ApiResult<s.MethodRemovalImpact>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(P2P_INSTRUMENTS_REMOVAL_IMPACT, { instrumentId }, { signal });
    },
    removeInstrument: (instrumentId: string, stepUpApprovalId?: string, pauseOfferIds: readonly string[] = []) =>
      guard.run(
        `${userId}:instrument:${instrumentId}`,
        () =>
          api.call(P2P_INSTRUMENTS_REMOVE, {
            instrumentId,
            ...(stepUpApprovalId ? { stepUpApprovalId } : {}),
            ...(pauseOfferIds.length ? { pauseOfferIds: [...pauseOfferIds] } : {}),
          }),
        undefined,
        p2pCurrent,
      ),
    async activeOffers(signal?: AbortSignal): Promise<ApiResult<s.Offer[]>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(
        P2P_OFFERS_MINE,
        { status: 'active', limit: PAUSED_OFFERS_SHOWN },
        { signal, accept: (offers) => offers.every((offer) => offer.makerId === userId) },
      );
    },
    async pausedOffers(signal?: AbortSignal): Promise<ApiResult<s.Offer[]>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(
        P2P_OFFERS_MINE,
        { status: 'paused', limit: PAUSED_OFFERS_SHOWN },
        { signal, accept: (offers) => offers.every((offer) => offer.makerId === userId) },
      );
    },
    rememberShare(offerId: string, token: string) {
      if (s.id.safeParse(offerId).success && P2P_SHARE_TOKEN.safeParse(token).success) shareTokens.set(offerId.toLowerCase(), token);
    },
    setOfferVisibility(offerId: string, visibility: 'public' | 'private') {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(
        P2P_OFFERS_SET_VISIBILITY,
        { offerId, visibility },
        { accept: (offer) => offer.makerId === userId && offer.visibility === visibility },
      );
    },
    async shareLinks(offerId: string, signal?: AbortSignal): Promise<ApiResult<s.ShareLink[]>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(P2P_OFFERS_SHARE_LINKS_LIST, { offerId }, { signal });
    },
    createShareLink(offerId: string, linkId: string, seconds?: number) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_OFFERS_SHARE_LINKS_CREATE, { offerId, linkId, ...(seconds === undefined ? {} : { seconds }) });
    },
    revokeShareLink(linkId: string) {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_OFFERS_SHARE_LINKS_REVOKE, { linkId });
    },
    async presence(signal?: AbortSignal): Promise<ApiResult<s.Presence>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(P2P_MERCHANTS_PRESENCE, undefined, { signal });
    },
    setPresence(input: { mode: s.Presence['mode']; timezone?: string; windows?: s.PresenceWindow[] }): Promise<ApiResult<s.Presence>> {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_MERCHANTS_SET_PRESENCE, input);
    },
    async todos(signal?: AbortSignal): Promise<ApiResult<s.TodoItem[]>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      const result = await api.call(P2P_MERCHANTS_TODOS, { limit: TODOS_SHOWN }, { signal });
      return result.ok ? { ok: true, data: result.data.items } : result;
    },
    bulkOffers(input: { action: s.BulkOutcome['action']; offerIds: string[]; idempotencyKey: string }): Promise<ApiResult<s.BulkOutcome>> {
      const denied = signedIn();
      if (denied) return Promise.resolve(denied);
      if (!p2pCurrent()) return Promise.resolve(p2pDeparted());
      return api.call(P2P_OFFERS_BULK, input);
    },
    async closedOffers(signal?: AbortSignal): Promise<ApiResult<s.Offer[]>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(
        P2P_OFFERS_MINE,
        { status: 'closed', limit: CLOSED_OFFERS_SHOWN },
        { signal, accept: (offers) => offers.every((offer) => offer.makerId === userId && offer.status === 'closed') },
      );
    },
    async offerEditQuota(signal?: AbortSignal): Promise<ApiResult<s.OfferEditQuota>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(P2P_OFFERS_EDIT_QUOTA, undefined, { signal });
    },
    async relistOffer(offerId: string): Promise<ApiResult<s.Offer>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return guard.run(`${userId}:relist:${offerId}`, () => api.call(P2P_OFFERS_RELIST, { offerId }));
    },
    async maskedInstrument(instrumentId: string): Promise<ApiResult<s.RevealedInstrument>> {
      const denied = signedIn();
      if (denied) return denied;
      if (!p2pCurrent()) return p2pDeparted();
      return api.call(P2P_INSTRUMENTS_REVEAL_MASKED, { instrumentId });
    },
    guard,
  };
}
export type PersonalPayApi = ReturnType<typeof createPersonalPayApi>;

export function createBusinessPayApi(
  api: ApiClient,
  userId: string | null,
  authority: PayBusinessAuthority | null,
  guard = payMutationGuard(),
  refundPorts?: JournalPorts,
) {
  function access(scope: string) {
    if (!authority || !authority.verified || !authority.companyId || !authority.companyName || authority.userId !== userId || !userId)
      return payRefusal('aVerifiedBusinessAccountAndCompanyMembership', { code: 'pay.business_authority_missing' });
    if (!authority.scopes.includes(scope) && !(authority.confirmable as readonly string[] | undefined)?.includes(scope))
      return payRefusal('thisBusinessAccountDoesNotHoldPermission', { code: 'pay.business_permission_missing' }, { scope: scope });
    return null;
  }
  async function merchant(signal?: AbortSignal) {
    const denied = access('pay:read');
    if (denied) return denied;
    const result = await api.call(PAY_MERCHANT_ME, undefined, { signal });
    if (!result.ok) return result;
    if (!result.data || result.data.id !== authority!.merchantId || result.data.userId !== userId)
      return payRefusal('theMerchantRecordDoesNotMatchThe', { code: 'pay.business_merchant_mismatch' });
    if (result.data.status !== 'active' || result.data.kybStatus !== 'approved')
      return payRefusal('theMerchantMustBeActiveAndIts', { code: 'pay.business_merchant_inactive' });
    return { ok: true as const, data: result.data };
  }
  async function ownRead<T>(send: () => Promise<ApiResult<T>>, signal?: AbortSignal): Promise<ApiResult<T>> {
    const checked = await merchant(signal);
    if (!checked.ok) return checked;
    const result = await send();
    if (result.ok) {
      const rows: unknown[] = Array.isArray(result.data) ? result.data : [result.data];
      if (rows.some((row) => row && typeof row === 'object' && 'merchantId' in row && row.merchantId !== authority!.merchantId))
        return payRefusal('theReturnedRecordBelongsToAnotherMerchant', {
          code: 'pay.merchant_projection_mismatch',
          reason: 'invalid_response',
        });
    }
    return result;
  }
  function queryRecord<R extends PayRecord>(record: R, input: ProcedureInput<R>, signal?: AbortSignal) {
    return ownRead(() => api.call(record, input, { signal }), signal);
  }
  const ownOutcome = (data: unknown) =>
    !data || typeof data !== 'object' || !('merchantId' in data) || data.merchantId === authority!.merchantId;
  function mutateRecord<R extends PayRecord>(record: R, input: ProcedureInput<R>, scope: PayScope, operation: string, reference?: string) {
    const send = (body: unknown) => api.call(record, body as ProcedureInput<R>, { accept: ownOutcome });
    return ownMutation(record.path, send, input, scope, operation, reference);
  }
  async function ownMutation<T>(
    procedure: string,
    send: (body: unknown) => Promise<ApiResult<T>>,
    input: unknown,
    scope: PayScope,
    operation: string,
    reference?: string,
  ): Promise<ApiResult<T>> {
    const denied = access(scope);
    if (denied) return denied;
    const checked = await merchant();
    if (!checked.ok) return checked;
    const lockId = `${userId}:${operation}`;
    if (procedure !== 'subscription.create' && procedure !== 'merchant.createLink') return guard.run(lockId, () => send(input), reference);
    const fields = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const sendAttempt = async (attemptId: string, path?: string, priceId?: string): Promise<ApiResult<T>> => {
      const result = await send({
        ...fields,
        ...(path ? { path } : {}),
        ...(priceId ? { priceId } : {}),
        idempotencyKey: `${lockId}:${attemptId}`,
      });
      if (!result.ok && ['pay.idempotency_conflict', 'pay.subscription_mandate_open'].includes(result.code ?? ''))
        return {
          ...result,
          message:
            procedure === 'merchant.createLink'
              ? 'A request to create this link is already recorded with different details. Open Payment links to check it.'
              : 'A subscription request for this mandate is already recorded. Open Subscriptions to check it.',
        };
      return result;
    };
    if (guard.status(lockId) === 'uncertain') {
      const held = guard.original(lockId);
      if (held?.status === 'present') {
        const attemptId = held.value.reference;
        if (!attemptId) {
          return payRefusal('theOriginalActionHasNotBeenConfirmed', { code: 'pay.operation_unresolved', reason: 'uncertain' });
        }
        const replayed = await sendAttempt(attemptId, held.value.path, held.value.priceId);
        const heldOpen = !replayed.ok && (replayed.reason === 'uncertain' || replayed.reason === 'aborted');
        if (!heldOpen) await guard.resolve(lockId, held.raw);
        return replayed;
      }
    }
    let attemptId: string;
    try {
      attemptId = globalThis.crypto.randomUUID();
    } catch {
      return payRefusal('deviceRecoveryStorageIsUnavailableEnableSession', {
        code: 'pay.recovery_journal_unavailable',
        reason: 'not_supported',
      });
    }
    if (!attemptId || attemptId.length > 200) {
      return payRefusal('deviceRecoveryStorageIsUnavailableEnableSession', {
        code: 'pay.recovery_journal_unavailable',
        reason: 'not_supported',
      });
    }
    const path = 'path' in fields && typeof fields.path === 'string' ? fields.path : undefined;
    const priceId = 'priceId' in fields && typeof fields.priceId === 'string' ? fields.priceId : undefined;
    return guard.run(lockId, () => sendAttempt(attemptId), attemptId, undefined, undefined, { path, priceId });
  }
  return {
    merchant,
    queryRecord,
    mutateRecord,
    refund: createMerchantRefundApi({ api, userId, authority, access, merchant, ports: refundPorts }),
    access,
    guard,
    authority,
    async keys(signal?: AbortSignal) {
      const checked = await merchant(signal);
      if (!checked.ok) return checked;
      return api.call(IDENTITY_API_KEYS_LIST, { limit: 200 }, { signal });
    },
    async createSandboxKey(name: string, scopes: string[]) {
      const denied = access('pay:read');
      if (denied) return denied;
      if (
        !name.trim() ||
        !scopes.length ||
        scopes.some((scope) => !authority!.scopes.includes(scope) || !['pay:read', 'pay:write', 'pay:refund'].includes(scope))
      )
        return payRefusal('chooseOnlyPayPermissionsHeldByThis', { code: 'pay.key_permission_invalid' });
      const checked = await merchant();
      if (!checked.ok) return checked;
      return guard.run(`${userId}:sandbox-key-create`, () => api.call(IDENTITY_API_KEYS_CREATE, { name, scopes, mode: 'sandbox' }));
    },
    async revokeKey(keyId: string) {
      const checked = await merchant();
      if (!checked.ok) return checked;
      return guard.run(`${userId}:key:${keyId}`, () => api.call(IDENTITY_API_KEYS_REVOKE, { keyId }));
    },
    async webhookEndpoints(signal?: AbortSignal) {
      const checked = await merchant(signal);
      if (!checked.ok) return checked;
      const queryString = new URLSearchParams({ merchantId: authority!.merchantId, limit: '200' });
      return api.plain('pay', `/v1/webhook-endpoints?${queryString}`, z.array(s.webhookSchema), { signal });
    },
    async webhookDeliveries(signal?: AbortSignal) {
      const checked = await merchant(signal);
      if (!checked.ok) return checked;
      const queryString = new URLSearchParams({ merchantId: authority!.merchantId, limit: '200' });
      return api.plain('pay', `/v1/webhook-deliveries?${queryString}`, z.array(s.webhookDeliverySchema), { signal });
    },
    async registerWebhook(url: string, idempotencyKey: string) {
      const denied = access('pay:write');
      if (denied) return denied;
      const checked = await merchant();
      if (!checked.ok) return checked;
      const parsed = z
        .string()
        .url()
        .refine((value) => {
          const address = new URL(value);
          return (
            !address.username &&
            !address.password &&
            (address.protocol === 'https:' ||
              (address.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)))
          );
        }, 'Use HTTPS or a localhost development URL with no embedded credentials.')
        .safeParse(url);
      if (!parsed.success) return payRefusal('invalidWebhookUrl', { code: 'pay.webhook_url_invalid', reason: 'error' });
      return guard.run(`${userId}:webhook-create`, () =>
        api.scopedRest('pay', '/v1/webhook-endpoints', s.webhookSchema.extend({ secret: z.string() }), {
          method: 'POST',
          body: { merchantId: authority!.merchantId, url: parsed.data },
          idempotencyKey,
        }),
      );
    },
    async manageWebhook(endpointId: string, action: 'disable' | 'enable', idempotencyKey: string) {
      const denied = access('pay:write');
      if (denied) return denied;
      const checked = await merchant();
      if (!checked.ok) return checked;
      return action === 'disable'
        ? guard.run(`${userId}:webhook:${endpointId}`, () =>
            api.scopedRest('pay', `/v1/webhook-endpoints/${encodeURIComponent(endpointId)}`, webhookDisabledSchema, {
              method: 'DELETE',
              query: { merchantId: authority!.merchantId },
            }),
          )
        : guard.run(`${userId}:webhook:${endpointId}`, () =>
            api.scopedRest('pay', `/v1/webhook-endpoints/${encodeURIComponent(endpointId)}/enable`, s.webhookSchema, {
              method: 'POST',
              query: { merchantId: authority!.merchantId },
              idempotencyKey,
            }),
          );
    },
  };
}
export type BusinessPayApi = ReturnType<typeof createBusinessPayApi>;

export function createCheckoutApi(api: ApiClient, guard = payMutationGuard()) {
  return {
    resolve: (token: string, signal?: AbortSignal) => api.call(PAY_RESOLVE_LINK, { token }, { signal }),
    status: (sessionToken: string, signal?: AbortSignal) => api.call(PAY_CHECKOUT_STATUS, { sessionToken }, { signal }),
    async open(
      link: z.infer<typeof s.resolvedLinkSchema>,
      token: string,
      input: { geoCountry: string; method: string; amount?: string; assetId?: string },
    ) {
      const parsed = checkoutOpenInputSchema.safeParse({
        token,
        geoCountry: input.geoCountry,
        method: input.method,
        ...(link.amount === null ? { amount: input.amount } : {}),
        ...(link.currency === null ? { assetId: input.assetId } : {}),
      });
      if (!parsed.success || (link.amount === null && !parsed.data?.amount) || (link.currency === null && !parsed.data?.assetId))
        return payRefusal('enterTheRequiredCountryPaymentMethodAmount', { code: 'pay.checkout_input_invalid', reason: 'error' });
      return guard.run('checkout:open', () => api.call(PAY_CHECKOUT_OPEN, parsed.data));
    },
    guard,
  };
}
