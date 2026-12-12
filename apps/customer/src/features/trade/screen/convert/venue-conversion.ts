import { useMemo, useRef, useState } from 'react';
import { formatAmount } from '../../../../shared/money';
import { useNow } from '../../../../shared/use-now';
import { useDeviceStored } from '../../../../shared/device-stored';
import { useSession } from '../../../session';
import { useWallet, signWithSessionKey } from '../../../protocol';
import { draftId, preparedStep, walletTypedData, type PreparedAnswer, type VenueOrder } from '../../venue-api';
import { venueConvertApi, type ConvertQuote } from '../../venue-convert-api';
import { useDeskSigning, useVenueAccount, useVenueApi } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { useExitSigner } from '../futures/VenueProtect';
import { venueConvertCopy } from './venue-convert-copy';

export type Unconfirmed = { actionKey: string; venueClientOrderId: string };
export type QuoteState =
  { state: 'idle' } | { state: 'asking' } | { state: 'ready'; quote: ConvertQuote } | { state: 'refused'; detail: string };
export type ConversionDone = { actionKey: string; order: VenueOrder | null };

const unconfirmedKey = (owner: string) => `venue-convert-unconfirmed:${owner}`;
const noop = () => undefined;

function readUnconfirmed(owner: string): Unconfirmed | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(unconfirmedKey(owner)) ?? 'null');
    if (kept && typeof kept === 'object' && 'actionKey' in kept && 'venueClientOrderId' in kept) {
      const { actionKey, venueClientOrderId } = kept;
      if (typeof actionKey === 'string' && typeof venueClientOrderId === 'string') return { actionKey, venueClientOrderId };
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

/**
 * One venue conversion: its price, the signed accept, and an answer that never came. The Convert sheet and the
 * Buy sheet both run their instant conversions through it, so a crash between the signature and the venue's
 * answer leaves the same kept note (`venue-convert-unconfirmed:<owner>`) on either screen.
 */
export function useVenueConversion(owner: string) {
  const { t } = venueConvertCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const convert = useConvertApi();
  const wallet = useWallet();
  const signing = useDeskSigning();
  const orderSigner = useExitSigner(owner);
  const account = useVenueAccount(owner);
  const venue = useVenueApi();
  const [quote, setQuote] = useState<QuoteState>({ state: 'idle' });
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [unknown, setUnknown] = useDeviceStored<Unconfirmed | null>(unconfirmedKey(owner), () => readUnconfirmed(owner), noop);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [done, setDone] = useState<ConversionDone | null>(null);
  const now = useNow(500);
  const sending = useRef(false);
  const priceTurn = useRef(0);
  const shown = quote.state === 'ready' ? quote.quote : null;
  const stale = shown ? now > Date.parse(shown.freshUntil) : false;

  function reset() {
    priceTurn.current += 1;
    setQuote({ state: 'idle' });
    setReviewing(false);
    setMessage(null);
    setDone(null);
  }

  async function getPrice(ask: { from: string; to: string; amount: bigint }): Promise<ConvertQuote | null> {
    const turn = ++priceTurn.current;
    setQuote({ state: 'asking' });
    setMessage(null);
    const answer = await convert.quote({
      owner,
      from: ask.from,
      to: ask.to,
      amount: formatAmount(ask.amount),
      quoteKey: `cq-${draftId()}`,
    });
    if (priceTurn.current !== turn) return null;
    if (!answer.ok) {
      setQuote({ state: 'refused', detail: answer.message });
      return null;
    }
    setQuote({ state: 'ready', quote: answer.data });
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

  async function convertNow(paused: boolean) {
    if (sending.current || !shown || stale || paused) return;
    sending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const chosen = orderSigner();
      if ('refusal' in chosen) return setMessage(chosen.refusal.message);
      const prepared = await convert.accept({ owner, quoteId: shown.quoteId, signer: chosen.signer });
      if (!prepared.ok) {
        setMessage(t('Convert refused', { detail: prepared.message }));
        return;
      }
      const cloid = prepared.data.prepared.venueClientOrderId ?? '';
      const result = await signAndSend(prepared.data);
      if (result.kind === 'message') return setMessage(result.text);
      setReviewing(false);
      if (result.kind === 'unknown') return setUnknown({ actionKey: prepared.data.actionKey, venueClientOrderId: cloid });
      if (!result.outcome.accepted) return setMessage(t('Convert refused', { detail: result.outcome.refusal.detail }));
      setDone({ actionKey: prepared.data.actionKey, order: (result.outcome.order as VenueOrder | null) ?? null });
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
      if (!read.data.value) return setCheckNote(t('Not on venue'));
      setDone({ actionKey: unknown.actionKey, order: read.data.value });
      setUnknown(null);
      account.reload();
    } finally {
      setBusy(false);
    }
  }

  return {
    convert,
    account,
    quote,
    shown,
    stale,
    reviewing,
    setReviewing,
    busy,
    setBusy,
    message,
    setMessage,
    unknown,
    setUnknown,
    checkNote,
    done,
    sending,
    reset,
    getPrice,
    signAndSend,
    convertNow,
    checkAgain,
  };
}
export type VenueConversion = ReturnType<typeof useVenueConversion>;
