import { useMemo, useRef, useState } from 'react';
import { dec } from '../../../../data/decimal';
import { accountStanding } from '../../../../shared/account-stands';
import { formatAmount } from '../../../../shared/money';
import { useNow } from '../../../../shared/use-now';
import { useDeviceStored } from '../../../../shared/device-stored';
import { useSession } from '../../../session';
import { useWallet, signWithSessionKey } from '../../../protocol';
import { draftId, keys, preparedStep, walletTypedData, type PreparedAnswer, type VenueOrder } from '../../venue-api';
import { venueConvertApi, type ConvertQuote } from '../../venue-convert-api';
import type { VenueUp } from '../../venue-api';
import { useDeskSigning, useVenueAccount, useVenueActions, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { builderApproved } from '../../venue/VenueReview';
import { venueCopy } from '../../venue/venue-copy';
import { useExitSigner } from '../futures/VenueProtect';
import { venueConvertCopy } from './venue-convert-copy';

type PriceAsk = { from: string; to: string; amount: bigint; market: string; side: 'buy' | 'sell' };
export type SentOrder = { at: string; side: 'buy' | 'sell'; from: string; to: string; amount: string };
/** `account`: the one it was sent from, where another one can come to stand behind the same address. */
export type Unconfirmed = { actionKey: string; venueClientOrderId: string; sent?: SentOrder; limit?: true; account?: string };
export type NotFilled = { detail: string; at: string; quote: ConvertQuote | null; sent?: SentOrder; coinKept: string | null };
export type QuoteState =
  | { state: 'idle' }
  | { state: 'asking' }
  | { state: 'ready'; quote: ConvertQuote }
  | { state: 'refused'; detail: string }
  | { state: 'unconnected' };
export type LimitDone = { order: VenueOrder | null; venueClientOrderId: string | null };
export type LimitAsk = { from: string; to: string; side: 'buy' | 'sell'; amount: string; price: string };
export type ConversionDone = { actionKey: string; order: VenueOrder | null };

const unconfirmedKey = (owner: string) => `venue-convert-unconfirmed:${owner}`;
const noop = () => undefined;
const isUnconnected = (code: string | undefined) => code === 'trade.wallet_connection_none' || code === 'trade.wallet_connection_expired';

function readSent(kept: unknown): SentOrder | undefined {
  if (!kept || typeof kept !== 'object') return undefined;
  const { at, side, from, to, amount } = kept as Record<string, unknown>;
  if (typeof at !== 'string' || typeof from !== 'string' || typeof to !== 'string' || typeof amount !== 'string') return undefined;
  return side === 'buy' || side === 'sell' ? { at, side, from, to, amount } : undefined;
}

function readUnconfirmed(owner: string): Unconfirmed | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(unconfirmedKey(owner)) ?? 'null');
    if (kept && typeof kept === 'object' && 'actionKey' in kept && 'venueClientOrderId' in kept) {
      const { actionKey, venueClientOrderId } = kept;
      const sent = 'sent' in kept ? readSent(kept.sent) : undefined;
      if (typeof actionKey === 'string' && typeof venueClientOrderId === 'string')
        return {
          actionKey,
          venueClientOrderId,
          ...('account' in kept && typeof kept.account === 'string' ? { account: kept.account } : {}),
          ...(sent ? { sent } : {}),
          ...('limit' in kept && kept.limit === true ? { limit: true as const } : {}),
        };
    }
  } catch {
    return null;
  }
  return null;
}

export function useConvertApi() {
  const { api } = useSession();
  return useMemo(() => venueConvertApi(api), [api]);
}

export function useVenueConversion(owner: string, status: VenueUp) {
  const { t } = venueConvertCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const convert = useConvertApi();
  const wallet = useWallet();
  const signing = useDeskSigning();
  const orderSigner = useExitSigner(owner);
  const account = useVenueAccount(owner);
  const connected = useWhenConnected(owner);
  const { run } = useVenueActions(owner);
  const venue = useVenueApi();
  const [quote, setQuote] = useState<QuoteState>({ state: 'idle' });
  const [priced, setPriced] = useState<ConvertQuote | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [unknown, setUnknown] = useDeviceStored<Unconfirmed | null>(unconfirmedKey(owner), () => readUnconfirmed(owner), noop);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [done, setDone] = useState<ConversionDone | null>(null);
  const [limitDone, setLimitDone] = useState<LimitDone | null>(null);
  const [notFilled, setNotFilled] = useState<NotFilled | null>(null);
  const limitKey = useRef<string | null>(null);
  const approvalDraft = useRef<string | null>(null);
  const now = useNow(500);
  const sending = useRef(false);
  const priceTurn = useRef(0);
  const shown = quote.state === 'ready' ? quote.quote : null;
  const reviewSigner = reviewing && shown && !busy ? orderSigner() : null;
  const sessionIssue = reviewSigner && 'refusal' in reviewSigner ? reviewSigner.refusal.message : null;
  const stale = shown ? now > Date.parse(shown.freshUntil) : false;

  function reset() {
    priceTurn.current += 1;
    setQuote({ state: 'idle' });
    setPriced(null);
    setReviewing(false);
    setMessage(null);
    setDone(null);
    setLimitDone(null);
    setNotFilled(null);
    limitKey.current = null;
  }

  function matchesRequest(q: ConvertQuote, ask: PriceAsk) {
    return (
      q.venueId === status.venue.id &&
      q.test === status.test &&
      q.owner.toLowerCase() === owner.toLowerCase() &&
      q.market === ask.market &&
      q.side === ask.side &&
      q.from === ask.from &&
      q.to === ask.to &&
      dec(q.spend) === ask.amount
    );
  }

  async function getPrice(ask: PriceAsk, { quiet = false }: { quiet?: boolean } = {}): Promise<ConvertQuote | null> {
    const turn = ++priceTurn.current;
    setQuote({ state: 'asking' });
    setMessage(null);
    const body = { owner, from: ask.from, to: ask.to, amount: formatAmount(ask.amount), quoteKey: `cq-${draftId()}` };
    const answer = await (quiet ? convert.quote(body) : connected(() => convert.quote(body)));
    if (priceTurn.current !== turn) return null;
    if (!answer.ok) {
      setReviewing(false);
      setQuote(quiet && isUnconnected(answer.code) ? { state: 'unconnected' } : { state: 'refused', detail: answer.message });
      return null;
    }
    const q = answer.data;
    if (q.quoteId !== body.quoteKey || !matchesRequest(q, ask)) {
      setReviewing(false);
      setPriced(null);
      setQuote({ state: 'refused', detail: t('Price mismatch') });
      return null;
    }
    setQuote({ state: 'ready', quote: answer.data });
    setPriced(answer.data);
    return answer.data;
  }

  async function signAndSend(prepared: PreparedAnswer) {
    const step = preparedStep(prepared, { kept: undefined, refusedBeforeSend: false, promptedHere: true });
    if (step.step === 'outcome') return { kind: 'outcome' as const, outcome: step.outcome };
    if (step.step === 'unknown') return { kind: 'unknown' as const };
    if (step.step === 'wait') return { kind: 'message' as const, text: t('Wallet waiting') };
    if (step.step === 'resend') return { kind: 'unknown' as const };
    const p = prepared.prepared;
    let signature: { digest: string; signature: string; signedBy: string };
    if (p.signer.role === 'agent') {
      const live = signing?.live ?? null;
      if (!live || live.address.toLowerCase() !== p.signer.address.toLowerCase())
        return { kind: 'message' as const, text: v('Session key gone') };
      signature = await signWithSessionKey(live, p);
    } else {
      const signed = await wallet.sign({ kind: 'typedData', typedData: walletTypedData(p.typedData) });
      if (signed.status === 'rejected') return { kind: 'message' as const, text: t('Wallet rejected') };
      if (signed.status !== 'signed')
        return { kind: 'message' as const, text: t('Wallet failed', { detail: signed.status === 'failed' ? signed.message : '' }) };
      signature = { digest: p.digest, signature: signed.signature, signedBy: owner };
    }
    const sent = await convert.submit(prepared.actionKey, signature);
    if (!sent.ok)
      return sent.reason === 'uncertain'
        ? { kind: 'unknown' as const }
        : { kind: 'message' as const, text: t('Convert refused', { detail: sent.message }) };
    if (!sent.data.outcome.definite) return { kind: 'unknown' as const };
    return { kind: 'outcome' as const, outcome: sent.data.outcome };
  }

  async function approveOurFee(): Promise<boolean> {
    if (shown?.builderFee.kind !== 'quote_asset' || !status.builder || builderApproved(account, status) !== false) return true;
    approvalDraft.current ??= draftId();
    const { address: builder, feeBps: maxFeeBps } = status.builder;
    const result = await run(
      { kind: 'approve_builder_fee', builder, maxFeeBps },
      { actionKey: keys.builderApproval(owner, builder, maxFeeBps, undefined, approvalDraft.current), resendLostWithSameSignature: true },
    );
    if (result.kind === 'outcome') approvalDraft.current = null;
    if (result.kind === 'outcome' && result.outcome.accepted) {
      account.reload();
      return true;
    }
    setMessage(
      result.kind === 'rejected'
        ? t('Wallet rejected')
        : result.kind === 'waiting'
          ? t('Wallet waiting')
          : result.kind === 'unknown'
            ? t('Approval unknown')
            : result.kind === 'outcome'
              ? t('Convert refused', { detail: result.outcome.accepted ? '' : result.outcome.refusal.detail })
              : t('Convert refused', { detail: result.message }),
    );
    return false;
  }

  async function convertNow(paused: boolean) {
    if (sending.current || !shown || stale || paused) return;
    sending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const chosen = orderSigner();
      if ('refusal' in chosen) return setMessage(chosen.refusal.message);
      if (!(await approveOurFee())) return;
      if (Date.now() > Date.parse(shown.freshUntil)) return;
      const prepared = await connected(() => convert.accept({ owner, quoteId: shown.quoteId, signer: chosen.signer }));
      if (!prepared.ok) {
        setMessage(t('Convert refused', { detail: prepared.message }));
        return;
      }
      const cloid = prepared.data.prepared.venueClientOrderId ?? '';
      const stood = accountStanding(owner) ?? undefined;
      const result = await signAndSend(prepared.data);
      if (result.kind === 'message') return setMessage(result.text);
      setReviewing(false);
      const { side, from, to, spend } = shown;
      if (result.kind === 'unknown')
        return setUnknown({
          actionKey: prepared.data.actionKey,
          venueClientOrderId: cloid,
          sent: { at: new Date().toISOString(), side, from, to, amount: spend },
          account: stood,
        });
      if (!result.outcome.accepted)
        return setNotFilled({
          detail: result.outcome.refusal.detail,
          at: new Date().toISOString(),
          quote: shown,
          coinKept: shown.cashLeg?.coin ?? null,
        });
      setDone({ actionKey: prepared.data.actionKey, order: (result.outcome.order as VenueOrder | null) ?? null });
      account.reload();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function placeLimit({ from, to, side, amount, price }: LimitAsk) {
    if (sending.current || unknown) return;
    sending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      limitKey.current ??= `cl-${draftId()}`;
      const key = limitKey.current;
      const chosen = orderSigner();
      if ('refusal' in chosen) return setMessage(chosen.refusal.message);
      const prepared = await connected(() => convert.limit({ signer: chosen.signer, owner, from, to, amount, price, limitKey: key }));
      if (!prepared.ok) return setMessage(t('Convert refused', { detail: prepared.message }));
      const stood = accountStanding(owner) ?? undefined;
      const result = await signAndSend(prepared.data);
      if (result.kind === 'message') return setMessage(result.text);
      const cloid = prepared.data.prepared.venueClientOrderId;
      if (result.kind === 'unknown')
        return setUnknown({
          actionKey: prepared.data.actionKey,
          venueClientOrderId: cloid ?? '',
          sent: { at: new Date().toISOString(), side, from, to, amount },
          account: stood,
          limit: true,
        });
      limitKey.current = null;
      if (!result.outcome.accepted) return setMessage(t('Convert refused', { detail: result.outcome.refusal.detail }));
      setLimitDone({ order: (result.outcome.order as VenueOrder | null) ?? null, venueClientOrderId: cloid });
      account.reload();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function checkAgain() {
    if (!unknown || busy) return;
    setBusy(true);
    setCheckNote(null);
    try {
      const read = await venue.orderByClientId(owner, unknown.venueClientOrderId);
      if (!read.ok) return setCheckNote(t('Check failed', { detail: read.message }));
      if (!read.data.value) {
        const resolved = await convert.resolveUnanswered(unknown.actionKey);
        if (!resolved.ok) return setCheckNote(t('Check failed', { detail: resolved.message }));
        const { state, detail, coinKept } = resolved.data;
        if (state === 'waiting') return setCheckNote(t('Not on venue'));
        if (state !== 'accepted') {
          setNotFilled({
            detail: state === 'refused' && detail ? detail : t('Never arrived'),
            at: new Date().toISOString(),
            quote: null,
            sent: unknown.sent,
            coinKept,
          });
          setUnknown(null);
          account.reload();
          return;
        }
      }
      if (unknown.limit) setLimitDone({ order: read.data.value, venueClientOrderId: unknown.venueClientOrderId });
      else setDone({ actionKey: unknown.actionKey, order: read.data.value });
      setUnknown(null);
      account.reload();
    } finally {
      setBusy(false);
    }
  }

  return {
    account,
    quote,
    shown,
    priced,
    stale,
    reviewing,
    sessionIssue,
    orderSigner,
    setReviewing,
    busy,
    message,
    unknown,
    checkNote,
    done,
    limitDone,
    notFilled,
    reset,
    getPrice,
    matchesRequest,
    convertNow,
    placeLimit,
    checkAgain,
  };
}
export type VenueConversion = ReturnType<typeof useVenueConversion>;
