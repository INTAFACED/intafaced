import { useCallback, useRef, useState } from 'react';
import { SessionFirst, SessionStartHere, useSessionFirst, useSessionRefused } from '../../venue/VenueSession';
import { Button, Field } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { movedLimitPrice } from '@intafaced/contracts/venue-price';
import { uiCopy } from '../../../../shared/ui-copy';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { num } from '../../../../data/figures';
import { useWhenSet } from '../../../../shared/outside';
import { useReveal } from '../../../../shared/reveal';
import { useVenueRead } from '../../venue/shared-read';
import {
  PROTECTION_KINDS,
  PROTECTION_SOURCES,
  draftId,
  heldReadSeconds,
  keys,
  walletTypedData,
  type KeptSignature,
  type OrderIntent,
  type PreparedAnswer,
  type ProtectionKind,
  type ProtectionRequest,
  type ProtectionSource,
  type ProtectionView,
  type VenueLegOutcome,
  type VenueMarket,
  type VenueFill,
  type VenueOrder,
  type VenuePosition,
  type VenuePreview,
} from '../../venue-api';
import { lostStop, ofOpenPosition } from './lost-stop';
import {
  AsOfLine,
  Known,
  SESSION_KEY_GONE,
  SESSION_NEEDED,
  VENUE_POLL_MS,
  outcomeText,
  useDeskSigning,
  useExitSignerChoice,
  useVenueApi,
  useWhenConnected,
  walletCannotSignFor,
  type ExitSigner,
  type ActionResult,
  type RunAction,
} from '../../venue/VenueKit';
import { signWithSessionKey, useConnectWallet, useWallet } from '../../../protocol';
import { whenConnected, type SessionSigning } from '../../venue/session-signer';
import { venueCopy } from '../../venue/venue-copy';
import { useBalance, useDeskView } from './desk-view';
import { venueProtectCopy } from './venue-protect-copy';
import { useSendReview } from '../../venue/use-send-review';
import { fmtPrice } from '../../../../data';
import { underSmallestOrder } from './smallest-order';
import { samePrice } from './exit-figures';
import { exitMoved } from './accepted-moves';
import {
  ArmReview,
  DropReview,
  MoveReview,
  RevokeReview,
  type ArmFacts,
  type DropFacts,
  type MoveFacts,
  type RevokeFacts,
} from './ProtectReview';
import { isEngineStopOf, isStopOf, samePosition, stopsLost } from './stop-cover';
import { earlierExit, exitAnswered, exitSignatures, exitUnanswered, sameExitTerms } from './unanswered-exits';
import {
  PROTECTION_FIELDS,
  canonical,
  closingSide,
  coverage,
  exitWrongSide,
  firesAtOnce,
  movedSize,
  protectionClientId,
  sizeToClose,
  whereItRests,
} from './venue-protect-logic';

type PT = ReturnType<typeof venueProtectCopy.useCopy>['t'];
type Field = 'triggerPrice' | 'limitPrice' | 'trailingDistance';

/**
 * External: Who signs a position's exit order that rests on the venue (a trigger order is an order): the desk's live trading
 * session key on a venue whose trades only a session key signs (Hyperliquid's orders name chain 1337, which a wallet
 * refuses), else the owner's wallet. With no session on such a venue it answers the desk's refusal, and nothing is
 * prepared.
 */
export function useExitSigner(owner: string, given?: SessionSigning | null): () => ExitSigner | { refusal: Refusal } {
  const exitSigner = useExitSignerChoice(owner, given);
  const v = venueCopy.useCopy().t;
  return useCallback(() => {
    const choice = exitSigner();
    return 'needs' in choice ? { refusal: { message: v('Session needed'), code: SESSION_NEEDED } } : choice;
  }, [exitSigner, v]);
}

export function useSignPrepared(owner: string, given?: SessionSigning | null) {
  const venue = useVenueApi();
  const wallet = useWallet();
  const connect = useConnectWallet(wallet.sign);
  const fromDesk = useDeskSigning();
  const signing = given === undefined ? fromDesk : given;
  const { events } = useDeskView();
  const v = venueCopy.useCopy().t;
  const sign = useCallback(
    async (
      answer: Pick<PreparedAnswer, 'actionKey' | 'prepared'> & Partial<Pick<PreparedAnswer, 'signed' | 'lastOutcome'>>,
      signedBefore?: Map<string, KeptSignature>,
    ) => {
      const p = answer.prepared;
      const kept = signedBefore?.get(answer.actionKey);
      const again = kept?.digest === p.digest ? kept : undefined;
      if (answer.signed && !again) {
        const last = answer.lastOutcome;
        return last?.definite
          ? ({ kind: 'outcome', outcome: last, reused: true, clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const)
          : ({ kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const);
      }
      let signature: KeptSignature;
      if (again) signature = again;
      else if (p.signer.role === 'agent') {
        const live = signing?.live ?? null;
        if (!live || live.address.toLowerCase() !== p.signer.address.toLowerCase())
          return { kind: 'refused', code: SESSION_KEY_GONE, message: v('Session key gone'), beforeWallet: true } as const;
        signature = await signWithSessionKey(live, p);
      } else {
        if (walletCannotSignFor(wallet, owner)) return { kind: 'wallet_failed', message: v('Signer not on venue network') } as const;
        const signed = await wallet.sign({ kind: 'typedData', typedData: walletTypedData(p.typedData) });
        if (signed.status === 'rejected') return { kind: 'rejected' } as const;
        if (signed.status !== 'signed')
          return { kind: 'wallet_failed', message: signed.status === 'failed' ? signed.message : '' } as const;
        signature = { digest: p.digest, signature: signed.signature, signedBy: owner };
      }
      signedBefore?.set(answer.actionKey, signature);
      const sent = await whenConnected({ connect, owner }, () => venue.submit(answer.actionKey, signature));
      if ('kind' in sent) return { kind: 'wallet_failed', message: sent.detail ?? v('Connect declined') } as const;
      if (!sent.ok) {
        return sent.reason === 'uncertain'
          ? ({ kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const)
          : ({ kind: 'refused', code: sent.code, message: sent.message, beforeWallet: false } as const);
      }
      const outcome = sent.data.outcome;
      if (!outcome.definite) return { kind: 'unknown', clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const;
      return { kind: 'outcome', outcome, reused: false, clientOrderId: p.venueClientOrderId, nonce: p.nonce } as const;
    },
    [venue, wallet, connect, owner, signing, v],
  );
  return useCallback(
    async (prepared: Parameters<typeof sign>[0], signedBefore?: Map<string, KeptSignature>) => {
      const answer = await sign(prepared, signedBefore);
      if (prepared.prepared.venueClientOrderId !== null) events?.answered(answer);
      return answer;
    },
    [sign, events],
  );
}

function restsAsSent(p: ProtectionView, venueClientOrderId: string): boolean {
  return (
    p.restsOn === 'venue' &&
    p.venueClientOrderId?.toLowerCase() === venueClientOrderId.toLowerCase() &&
    (p.status === 'armed' || p.status === 'triggered' || p.status === 'filled')
  );
}

export type Refusal = { message: string; code: string | null };

export const mayPass = (result: ActionResult): boolean => result.kind === 'outcome' || (result.kind === 'refused' && !result.beforeWallet);

export function refusalOf(result: ActionResult, words: (r: ActionResult) => string): Refusal | null {
  if (result.kind === 'outcome')
    return result.outcome.accepted ? null : { message: result.outcome.refusal.detail, code: result.outcome.refusal.code };
  if (result.kind === 'refused') return { message: result.message, code: result.code ?? null };
  return { message: words(result), code: null };
}

export function RefusalAlert({ refusal }: { refusal: Refusal | null }) {
  const { t } = venueProtectCopy.useCopy();
  if (!refusal) return null;
  return (
    <>
      <div className="lt-callout lt-callout-bad" role="alert" data-testid="protection-refusal">
        <p>{refusal.message}</p>
        {refusal.code ? <p className="lt-quiet">{t('Code', { code: refusal.code })}</p> : null}
      </div>
      <SessionStartHere code={refusal.code ?? undefined} />
    </>
  );
}

const kindWords = (t: PT, kind: ProtectionKind) => t(`kind_${kind}`);
const sourceWords = (t: PT, source: ProtectionSource) => t(`judged_${source}`);
const sideWords = (t: PT, side: 'long' | 'short') => t(`side_${side}`);

export function ProtectDialog({
  market,
  position,
  side,
  owner,
  venueName,
  run,
  onClose,
  fills = null,
  resting = null,
  initialKind = 'take_profit',
  initialTrigger,
}: {
  market: VenueMarket;
  position: VenuePosition | null;
  side: 'long' | 'short';
  owner: string;
  venueName: string;
  run: RunAction;
  onClose: () => void;
  fills?: readonly VenueFill[] | null;
  resting?: readonly VenueOrder[] | null;
  initialKind?: ProtectionKind;
  initialTrigger?: string;
}) {
  const { t } = venueProtectCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const [kind, setKind] = useState<ProtectionKind>(initialKind);
  const [source, setSource] = useState<ProtectionSource>('mark');
  const [fields, setFields] = useState<Record<Field, string>>({
    triggerPrice: initialTrigger ?? '',
    limitPrice: '',
    trailingDistance: '',
  });
  const [typedQuantity, setTypedQuantity] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [readBack, setReadBack] = useState<string | null>(null);
  const [movedNote, setMovedNote] = useState<string | null>(null);
  const [askedOf, setAskedOf] = useState<{ id: string; review: 'move' | 'drop' } | null>(null);
  const [sending, setSending] = useState(false);
  const [waiting, setWaiting] = useState<number | null>(null);
  const waitStop = useRef<AbortController | null>(null);
  const leaves = useCallback((el: HTMLDivElement | null) => {
    if (el === null) waitStop.current?.abort();
  }, []);
  const busy = useRef(false);
  const counter = useRef(0);
  const list = useVenueRead((signal) => venue.protections(owner, signal), `protections:${owner}`, VENUE_POLL_MS);
  const where = whereItRests(kind, source, market.triggerSources);
  const takes = PROTECTION_FIELDS[kind];
  const size = position?.size ?? null;
  const quantityValue = sizeToClose(typedQuantity, size);
  const covers = size && quantityValue.trim() ? coverage(quantityValue, size) : null;
  const mine = (list.data?.protections ?? []).filter((p) => p.symbol === market.symbol);
  const lost = position ? lostStop(position, mine, fills, resting) : null;
  const shown = position ? ofOpenPosition(position, mine, fills) : mine;
  const readBackRests = readBack !== null && mine.some((p) => restsAsSent(p, readBack));
  const shownOutcome = readBackRests ? t('Armed on venue') : outcome;
  const shownRefusal = readBackRests ? null : refusal;

  function askArm() {
    if (busy.current || armReview.stage !== 'idle') return;
    setOutcome(null);
    setRefusal(null);
    setReadBack(null);
    setMovedNote(null);
    const quantity = quantityValue.trim();
    if (!positive(quantity)) return setRefusal({ message: t('Size invalid'), code: null });
    for (const f of takes)
      if (!positive(fields[f])) return setRefusal({ message: t('Field invalid', { field: t(fieldLabel(f)) }), code: null });
    const request: ProtectionRequest = {
      owner,
      symbol: market.symbol,
      kind,
      side: closingSide(side),
      quantity: canonical(quantity),
      triggerSource: source,
      clientOrderId: protectionClientId(Date.now(), counter.current++),
    };
    for (const f of takes) request[f] = canonical(fields[f]);
    if (where === 'none')
      return setRefusal({
        message: t('where_none', { venue: venueName, kind: kindWords(t, kind).toLowerCase(), source: sourceWords(t, source) }),
        code: null,
      });
    void armReview.open({ request, where });
  }

  useWhenSet(initialTrigger && size ? initialTrigger : null, askArm);

  async function positionNow(): Promise<{ position: VenuePosition | null; asOf: string } | null> {
    const read = await venue.positions(owner);
    if (!read.ok) return null;
    const held = read.data.value.find((x) => x.symbol === market.symbol && parseAmount(x.size) > 0n) ?? null;
    return { position: held, asOf: read.data.asOf };
  }

  async function protectionNow(id: string) {
    const [now, listed, orders] = await Promise.all([positionNow(), venue.protections(owner), venue.openOrders(owner)]);
    if (!now || !listed.ok || !orders.ok) return null;
    return {
      ...now,
      all: listed.data.protections,
      orders: orders.data.value,
      protection: listed.data.protections.find((x) => x.id === id) ?? null,
    };
  }

  async function notSentTwice<R extends ProtectionRequest>(request: R): Promise<{ request: R } | { why: string }> {
    const earlier = await earlierExit(venue, request);
    if (!earlier) return { request };
    const { kind, triggerPrice, trailingDistance, clientOrderId } = earlier.input;
    const words = { kind: kindWords(t, kind).toLowerCase(), price: num.exact(triggerPrice ?? trailingDistance) };
    if (earlier.state === 'rests') return { why: t('Earlier rests', words) };
    return sameExitTerms(earlier.input, request) ? { request: { ...request, clientOrderId } } : { why: t('Earlier waits', words) };
  }

  async function signOnce(created: Parameters<typeof sign>[0], request: ProtectionRequest): Promise<ActionResult> {
    const { venueClientOrderId, nonce } = created.prepared;
    const answer = await sign(created, exitSignatures).catch((): ActionResult => ({
      kind: 'unknown',
      clientOrderId: venueClientOrderId,
      nonce,
    }));
    if (answer.kind === 'unknown') exitUnanswered(request, venueClientOrderId);
    if (answer.kind === 'outcome') exitAnswered(request);
    return answer;
  }

  function wouldFireNow(request: ProtectionRequest, position: VenuePosition | null): string | null {
    const mark = position?.markPrice ?? (market.mark.known ? market.mark.value : null);
    const has = firesAtOnce(request, mark);
    if (has === null || mark === null) return null;
    const words = { kind: kindWords(t, request.kind).toLowerCase(), price: num.exact(request.triggerPrice), mark: num.exact(mark) };
    return t(`Review fires ${has}`, words);
  }

  const armReview = useSendReview<Pick<ArmFacts, 'request' | 'where'>, ArmFacts>({
    scope: `arm:${owner}:${market.symbol}`,
    read: async (ask) => {
      const [now, once] = await Promise.all([positionNow(), notSentTwice(ask.request)]);
      if (!now) return { ok: false, why: t('Review unread') };
      if ('why' in once) return { ok: false, why: once.why };
      const passed = wouldFireNow(once.request, now.position);
      if (passed) return { ok: false, why: passed };
      return { ok: true, value: { ...ask, ...once, position: now.position, readAt: now.asOf } };
    },
    check: async (was) => {
      const now = await positionNow();
      if (!now) return { why: t('Review unread') };
      if (!samePosition(was.position, now.position)) return 'changed';
      const passed = wouldFireNow(was.request, now.position);
      return passed ? { why: passed } : 'same';
    },
    send: ({ request, where }) => sendArm(request, where),
    noAnswer: t('Review unread'),
  });

  async function sendArm(reviewed: ProtectionRequest, rests: ArmFacts['where']) {
    const chosen = rests === 'venue' ? exitSigner() : null;
    if (chosen && 'refusal' in chosen) return setRefusal(chosen.refusal);
    const request = chosen ? { ...reviewed, signer: chosen.signer } : reviewed;
    busy.current = true;
    setSending(true);
    try {
      const created = await connected(() => createThroughHolds(request));
      if (left()) return;
      if (!created.ok) {
        const held = heldReadSeconds(created) !== null;
        const unknown = !held && created.reason === 'uncertain' && rests === 'engine';
        if (unknown) exitUnanswered(request, null);
        return setRefusal({
          message: held
            ? t('Arm still waiting')
            : unknown
              ? t('Arm unknown', { kind: kindWords(t, request.kind).toLowerCase() })
              : created.message,
          code: created.code ?? null,
        });
      }
      if (created.data.restsOn !== 'venue') {
        exitAnswered(request);
        setOutcome(t('Armed on engine'));
        return;
      }
      const answer = await signOnce(created.data, request);
      if (answer.kind === 'unknown') setReadBack(answer.clientOrderId);
      const refused = refusalOf(answer, (r) => outcomeText(v, r));
      if (refused) return setRefusal(refused);
      setOutcome(t('Armed on venue'));
    } catch {
      setRefusal({ message: t('Arm unknown', { kind: kindWords(t, request.kind).toLowerCase() }), code: null });
    } finally {
      busy.current = false;
      setSending(false);
      list.reload();
    }
  }

  async function createThroughHolds(request: ProtectionRequest) {
    waitStop.current?.abort();
    const stop = new AbortController();
    waitStop.current = stop;
    const created = await venue.createProtection(request, { onWait: setWaiting, signal: stop.signal });
    if (!stop.signal.aborted) setWaiting(null);
    return created;
  }
  const left = () => waitStop.current?.signal.aborted === true;

  async function refusalOnMarkNow(p: ProtectionView, trigger: string): Promise<Refusal | null> {
    const held = { kind: kindWords(t, p.kind).toLowerCase(), from: canonical(p.triggerPrice ?? '') };
    if (p.triggerSource !== 'mark')
      return { message: t('Move unjudged', { source: sourceWords(t, p.triggerSource), ...held }), code: null };
    const read = await venue.markets();
    if (!read.ok) return { message: t('Move mark unread', { detail: read.message, ...held }), code: read.code ?? null };
    const mark = read.data.value.find((m) => m.symbol === p.symbol)?.mark;
    if (!mark?.known) return { message: t('Move unjudged', { source: sourceWords(t, 'mark'), ...held }), code: null };
    const entry = p.side === 'sell' ? 'buy' : 'sell';
    if (!exitWrongSide(entry, p.role, trigger, mark.value)) return null;
    const above = (p.role === 'take_profit') === (entry === 'buy');
    return {
      message: t(above ? 'Move wrong side above' : 'Move wrong side below', { mark: canonical(mark.value), ...held }),
      code: 'trade.protection_wrong_side',
    };
  }

  async function move({ protection: p, request }: MoveFacts): Promise<{ moved: string } | { refusal: Refusal }> {
    const held = { kind: kindWords(t, p.kind).toLowerCase(), from: canonical(p.triggerPrice ?? ''), to: request.triggerPrice };
    const notPlaced = (detail: string, code: string | null) => ({ refusal: { message: t('Move not placed', { detail, ...held }), code } });
    if (busy.current) return { refusal: { message: t('Move busy'), code: null } };
    if (!p.actionKey) return { refusal: { message: t('Move engine'), code: null } };
    const chosen = exitSigner();
    if ('refusal' in chosen) return { refusal: chosen.refusal };
    busy.current = true;
    setSending(true);
    try {
      const crossed = await refusalOnMarkNow(p, request.triggerPrice);
      if (crossed) return { refusal: crossed };
      const created = await connected(() => createThroughHolds({ ...request, signer: chosen.signer }));
      if (left()) return notPlaced(t('Arm still waiting'), null);
      if (!created.ok) return notPlaced(heldReadSeconds(created) !== null ? t('Arm still waiting') : created.message, created.code ?? null);
      if (created.data.restsOn === 'venue') {
        const answer = await signOnce(created.data, request);
        if (answer.kind === 'unknown') return { refusal: { message: t('Move unknown', held), code: null } };
        const placed = refusalOf(answer, (r) => outcomeText(v, r));
        if (placed) return notPlaced(placed.message, placed.code);
      }
      const cancelled = await run({ kind: 'cancel_order', symbol: p.symbol, clientOrderKey: p.actionKey }).catch(() => null);
      if (cancelled === null || cancelled.kind === 'unknown') return { refusal: { message: t('Move old unknown', held), code: null } };
      const notCancelled = refusalOf(cancelled, (r) => outcomeText(v, r));
      if (notCancelled)
        return { refusal: { message: t('Move old kept', { detail: notCancelled.message, ...held }), code: notCancelled.code } };
      if (p.venueClientOrderId && p.triggerPrice) exitMoved(p.venueClientOrderId, p.triggerPrice, request.triggerPrice);
      return { moved: t('Move done', held) };
    } finally {
      busy.current = false;
      setSending(false);
      list.reload();
    }
  }

  const [movedOf, setMovedOf] = useState<Readonly<Record<string, Refusal>>>({});
  const [cancelledOf, setCancelledOf] = useState<Readonly<Record<string, string>>>({});

  const refuseMove = (id: string, refusal: Refusal) => setMovedOf((was) => ({ ...was, [id]: refusal }));

  function askMove(p: ProtectionView, trigger: string) {
    if (busy.current || moveReview.stage !== 'idle') return;
    setMovedOf((was) => without(was, p.id));
    setMovedNote(null);
    setAskedOf({ id: p.id, review: 'move' });
    if (!positive(trigger)) return refuseMove(p.id, { message: t('Field invalid', { field: t('Trigger price') }), code: null });
    if (!p.actionKey) return refuseMove(p.id, { message: t('Move engine'), code: null });
    void moveReview.open({ id: p.id, to: canonical(trigger), clientOrderId: protectionClientId(Date.now(), counter.current++) });
  }

  const moveReview = useSendReview<{ id: string; to: string; clientOrderId: string }, MoveFacts>({
    scope: `move:${owner}:${market.symbol}`,
    read: async ({ id, to, clientOrderId }) => {
      const now = await protectionNow(id);
      if (!now) return { ok: false, why: t('Review unread') };
      const p = now.protection;
      if (!p || p.status !== 'armed') return { ok: false, why: t('Review gone') };
      const crossed = await refusalOnMarkNow(p, to);
      if (crossed) {
        refuseMove(id, crossed);
        return { ok: true, value: null };
      }
      const once = await notSentTwice({
        owner,
        symbol: p.symbol,
        kind: p.kind,
        side: p.side,
        quantity: canonical(movedSize(p.quantity, now.position?.size ?? null)),
        triggerSource: p.triggerSource,
        triggerPrice: to,
        ...(p.limitPrice && p.triggerPrice
          ? { limitPrice: movedLimitPrice(p.side, { limit: p.limitPrice, from: p.triggerPrice, to, tick: market.tickSize }) }
          : {}),
        clientOrderId,
        ...(p.venueClientOrderId ? { replaces: p.venueClientOrderId } : {}),
      });
      if ('why' in once) return { ok: false, why: once.why };
      return { ok: true, value: { protection: p, request: once.request, position: now.position, readAt: now.asOf } };
    },
    check: async (was) => {
      const now = await protectionNow(was.protection.id);
      if (!now) return { why: t('Review unread') };
      const p = now.protection;
      if (!p || p.status !== 'armed') return { why: t('Review gone') };
      const same =
        samePrice(p.triggerPrice, was.protection.triggerPrice) &&
        (p.limitPrice ?? null) === (was.protection.limitPrice ?? null) &&
        samePrice(p.quantity, was.protection.quantity) &&
        samePosition(was.position, now.position);
      if (!same) return 'changed';
      const crossed = await refusalOnMarkNow(p, was.request.triggerPrice);
      return crossed ? { why: crossed.message } : 'same';
    },
    send: async (reviewed) => {
      const { id } = reviewed.protection;
      const result = await move(reviewed).catch(() => ({ refusal: { message: t('No answer'), code: null } }));
      if ('moved' in result) setMovedNote(result.moved);
      else refuseMove(id, result.refusal);
    },
    noAnswer: t('Review unread'),
  });

  function askDrop(p: ProtectionView) {
    if (busy.current || dropReview.stage !== 'idle') return;
    setCancelledOf((was) => without(was, p.id));
    setMovedNote(null);
    setAskedOf({ id: p.id, review: 'drop' });
    void dropReview.open(p.id);
  }

  async function readDrop(id: string): Promise<{ value: DropFacts } | { why: string }> {
    const now = await protectionNow(id);
    if (!now) return { why: t('Review unread') };
    const p = now.protection;
    if (!p || !(p.status === 'armed' || p.status === 'triggered')) return { why: t('Review gone') };
    const cover = {
      positions: now.position ? [now.position] : [],
      openOrders: now.orders,
      leaving: new Set([p.restsOn === 'engine' ? p.id.toLowerCase() : (p.venueClientOrderId?.toLowerCase() ?? '')]),
    };
    return {
      value: {
        protection: p,
        position: now.position,
        lost: stopsLost({ ...cover, protections: now.all }),
        terms: stopsLost(cover).length > 0 ? { removesStop: true } : {},
        readAt: now.asOf,
      },
    };
  }

  const dropReview = useSendReview<string, DropFacts>({
    scope: `drop:${owner}:${market.symbol}`,
    read: async (id) => {
      const now = await readDrop(id);
      return 'why' in now ? { ok: false, why: now.why } : { ok: true, value: now.value };
    },
    check: async (was) => {
      const now = await readDrop(was.protection.id);
      if ('why' in now) return now;
      const same =
        samePosition(was.position, now.value.position) &&
        samePrice(now.value.protection.quantity, was.protection.quantity) &&
        now.value.lost.length === was.lost.length &&
        now.value.lost.every((lost, i) => lost.covers === was.lost[i]!.covers);
      return same ? 'same' : 'changed';
    },
    send: async ({ protection: p, terms }) => {
      const say = (words: string) => setCancelledOf((was) => ({ ...was, [p.id]: words }));
      try {
        if (p.restsOn === 'engine') {
          const answer = await venue.cancelProtection(p.id);
          say(answer.ok ? t('status_cancelled') : answer.reason === 'uncertain' ? t('No answer') : answer.message);
        } else if (p.actionKey) {
          const intent = { kind: 'cancel_order', symbol: p.symbol, clientOrderKey: p.actionKey } as const;
          say(outcomeText(v, await run(intent, terms)));
        }
      } catch {
        say(t('No answer'));
      } finally {
        list.reload();
      }
    },
    noAnswer: t('Review unread'),
  });

  const askedProblem =
    askedOf?.review === 'move' && !moveReview.shown
      ? moveReview.problem
      : askedOf?.review === 'drop' && !dropReview.shown
        ? dropReview.problem
        : null;
  const askedIsListed = shown.some((p) => p.id === askedOf?.id);

  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  return (
    <>
      {armReview.shown ? <ArmReview review={armReview} shown={armReview.shown} market={market} /> : null}
      {moveReview.shown ? <MoveReview review={moveReview} shown={moveReview.shown} market={market} /> : null}
      {dropReview.shown ? <DropReview review={dropReview} shown={dropReview.shown} market={market} /> : null}
      <Sheet
        open
        title={t('Protect title', { symbol: market.symbol })}
        onClose={onClose}
        closeLabel={ui('closeDialog')}
        closeLang={uiLanguage('closeDialog')}
      >
        <div className="lt-stack" data-testid="protect-dialog" ref={leaves}>
          <div role="group" aria-label={t('Protection kind')}>
            {PROTECTION_KINDS.map((k) => (
              <Button key={k} tone={kind === k ? 'primary' : 'secondary'} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {kindWords(t, k)}
              </Button>
            ))}
          </div>
          <div role="group" aria-label={t('Trigger source')}>
            {PROTECTION_SOURCES.map((s) => (
              <Button key={s} tone={source === s ? 'primary' : 'secondary'} aria-pressed={source === s} onClick={() => setSource(s)}>
                {t(`source_${s}`)}
              </Button>
            ))}
          </div>
          <p data-testid="protection-where" data-where={where}>
            {where === 'venue'
              ? t('where_venue')
              : where === 'engine'
                ? t('where_engine')
                : t('where_none', { venue: venueName, kind: kindWords(t, kind).toLowerCase(), source: sourceWords(t, source) })}
          </p>
          {where === 'engine' ? <AgentPermission owner={owner} /> : null}
          <NumberField label={t('Size to close')} value={quantityValue} onChange={setTypedQuantity} />
          {takes.map((f) => (
            <NumberField key={f} label={t(fieldLabel(f))} value={fields[f]} onChange={(x) => setFields({ ...fields, [f]: x })} />
          ))}
          {covers ? (
            <p data-testid="protection-covers">
              {covers.whole ? t('Covers whole') : t('Covers part', { covers: covers.covers, of: covers.of, rest: covers.rest })}
            </p>
          ) : null}
          <Button tone="primary" disabled={sending} aria-busy={sending || undefined} onClick={askArm}>
            {t('Arm protection')}
          </Button>
          {armReview.problem && !armReview.shown ? <RefusalAlert refusal={{ message: armReview.problem, code: null }} /> : null}
          {waiting !== null ? (
            <p className="lt-quiet" role="status" data-testid="protection-waiting">
              {t('Arm waiting', { count: String(waiting) })}
            </p>
          ) : null}
          <RefusalAlert refusal={shownRefusal} />
          {shownOutcome ? (
            <p role="status" data-testid="protection-outcome">
              {shownOutcome}
            </p>
          ) : null}
          <section className="lt-stack" aria-label={t('Listed title')} data-testid="protection-list">
            <h3 className="lt-panel-title">{t('Listed title')}</h3>
            {lost ? <LostStopWarning stop={lost} testId="protection-lost-stop" /> : null}
            {movedNote ? (
              <p role="status" data-testid="protection-moved">
                {movedNote}
              </p>
            ) : null}
            {askedProblem && !askedIsListed ? <RefusalAlert refusal={{ message: askedProblem, code: null }} /> : null}
            {list.failure ? (
              <p className="lt-callout lt-callout-bad">{list.failure.message}</p>
            ) : shown.length === 0 ? (
              list.data ? (
                <p className="lt-quiet">{t('Listed empty')}</p>
              ) : null
            ) : (
              <ul className="lt-stack">
                {shown.map((p) => (
                  <ProtectionItem
                    key={p.id}
                    protection={p}
                    position={position}
                    base={market.baseAsset}
                    move={askMove}
                    moved={movedOf[p.id] ?? null}
                    cancel={askDrop}
                    cancelled={cancelledOf[p.id] ?? null}
                    problem={p.id === askedOf?.id ? askedProblem : null}
                    sending={sending || moveReview.stage !== 'idle' || dropReview.stage !== 'idle'}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
      </Sheet>
    </>
  );
}

const without = <V,>(of: Readonly<Record<string, V>>, id: string): Readonly<Record<string, V>> =>
  Object.fromEntries(Object.entries(of).filter(([key]) => key !== id));

const fieldLabel = (f: 'triggerPrice' | 'limitPrice' | 'trailingDistance') =>
  f === 'triggerPrice' ? 'Trigger price' : f === 'limitPrice' ? 'Limit price' : 'Trailing distance';

function positive(value: string): boolean {
  try {
    return parseAmount(value.trim()) > 0n;
  } catch {
    return false;
  }
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label} aria-label={label} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />;
}

function ProtectionItem({
  protection: p,
  position,
  base,
  move,
  moved,
  cancel,
  cancelled,
  problem,
  sending,
}: {
  protection: ProtectionView;
  position: VenuePosition | null;
  base: string;
  move: (p: ProtectionView, trigger: string) => void;
  moved: Refusal | null;
  cancel: (p: ProtectionView) => void;
  cancelled: string | null;
  problem: string | null;
  sending: boolean;
}) {
  const { t } = venueProtectCopy.useCopy();
  const [moveTo, setMoveTo] = useState('');
  const live = p.status === 'armed' || p.status === 'triggered';
  const movable = p.status === 'armed' && p.restsOn === 'venue' && Boolean(p.actionKey) && p.kind !== 'trailing_stop';
  const reveal = useReveal<HTMLLIElement>(p.status);
  const covers = live && position ? coverage(p.quantity, position.size) : null;
  const sourceText = sourceWords(t, p.triggerSource);

  return (
    <li
      ref={reveal}
      data-client-order-id={p.clientOrderId}
      data-kind={p.kind}
      data-rests-on={p.restsOn}
      data-status={p.status}
      {...(p.venueOrderId ? { 'data-venue-order-id': p.venueOrderId } : {})}
    >
      <p>
        <strong>{t('Item head', { kind: kindWords(t, p.kind), quantity: canonical(p.quantity), status: t(`status_${p.status}`) })}</strong>
      </p>
      <p>
        {p.kind === 'trailing_stop'
          ? t('Item trails', { distance: canonical(p.trailingDistance ?? ''), source: sourceText })
          : t('Item triggers', { price: canonical(p.triggerPrice ?? ''), source: sourceText })}
        {p.limitPrice ? `; ${t('Item limit', { price: canonical(p.limitPrice) })}` : ''}
        {p.kind === 'trailing_stop' && p.currentTrigger ? `; ${t('Item trails now', { price: canonical(p.currentTrigger) })}` : ''}
      </p>
      <p className="lt-quiet">{p.label}</p>
      {p.parentClientOrderId ? <p className="lt-quiet">{t('Item attached')}</p> : null}
      {covers ? (
        <p>{covers.whole ? t('Covers whole') : t('Covers part', { covers: covers.covers, of: covers.of, rest: covers.rest })}</p>
      ) : null}
      {p.status === 'failed' ? (
        <>
          <p className="lt-callout lt-callout-bad">{t('Item failed', { failure: p.failure ?? '' })}</p>
          {position ? <p>{t('Item still open', { size: canonical(position.size), base, side: sideWords(t, position.side) })}</p> : null}
        </>
      ) : null}
      {p.status === 'triggered' && p.failure ? (
        <p className="lt-callout lt-callout-bad">{t('Item not sent', { failure: p.failure })}</p>
      ) : null}
      {p.status === 'cancelled' ? (
        <p>
          {p.cancelReason === 'position_closed'
            ? t('Item cancelled closed')
            : p.cancelReason === 'linked'
              ? t('Item cancelled linked')
              : t('Item cancelled')}
        </p>
      ) : null}
      {live && (p.restsOn === 'engine' || p.actionKey) ? (
        <Button tone="secondary" disabled={sending} onClick={() => cancel(p)}>
          {t('Cancel')}
        </Button>
      ) : null}
      {cancelled ? <p role="status">{t('Cancel outcome', { outcome: cancelled })}</p> : null}
      {movable ? (
        <div className="lt-row" data-testid="protection-move">
          <NumberField label={t('Move to')} value={moveTo} onChange={setMoveTo} />
          <Button tone="secondary" disabled={sending} aria-busy={sending || undefined} onClick={() => move(p, moveTo)}>
            {t('Move')}
          </Button>
        </div>
      ) : null}
      <RefusalAlert refusal={moved} />
      {problem ? <RefusalAlert refusal={{ message: problem, code: null }} /> : null}
    </li>
  );
}

export function useApproveProtectionAgent(owner: string): () => Promise<Refusal | null> {
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  return useCallback(async () => {
    const prepared = await connected(() => venue.prepareProtectionAgent(owner));
    if (!prepared.ok) return { message: prepared.message, code: prepared.code ?? null };
    return refusalOf(await sign(prepared.data), (r) => outcomeText(v, r));
  }, [venue, owner, connected, sign, v]);
}

function AgentPermission({ owner }: { owner: string }) {
  const { t } = venueProtectCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const approveWithWallet = useApproveProtectionAgent(owner);
  const agent = useVenueRead((signal) => venue.protectionAgent(owner, signal), `protection-agent:${owner}`, VENUE_POLL_MS);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [revokedNote, setRevokedNote] = useState(false);
  const busy = useRef(false);

  async function approve() {
    if (busy.current) return;
    busy.current = true;
    setRefusal(null);
    setRevokedNote(false);
    try {
      const refused = await approveWithWallet();
      if (refused) return setRefusal(refused);
      setAccepted(true);
    } finally {
      busy.current = false;
      agent.reload();
    }
  }

  async function readRevoke(): Promise<{ value: RevokeFacts } | { why: string }> {
    const [positions, orders, listed] = await Promise.all([venue.positions(owner), venue.openOrders(owner), venue.protections(owner)]);
    if (!positions.ok || !orders.ok || !listed.ok) return { why: t('Review unread') };
    const protections = listed.data.protections;
    const ends = protections.filter((p) => p.restsOn === 'engine' && p.status === 'armed');
    const lost = stopsLost({
      positions: positions.data.value,
      openOrders: orders.data.value,
      protections,
      leaving: new Set(ends.map((p) => p.id.toLowerCase())),
    });
    return { value: { ends, lost, readAt: positions.data.asOf } };
  }

  const revokeReview = useSendReview<true, RevokeFacts>({
    scope: `revoke:${owner}`,
    read: async () => {
      const now = await readRevoke();
      return 'why' in now ? { ok: false, why: now.why } : { ok: true, value: now.value };
    },
    check: async (was) => {
      const now = await readRevoke();
      if ('why' in now) return now;
      const said = ({ ends, lost }: RevokeFacts) => JSON.stringify([ends.map((p) => p.id), lost.map((x) => [x.position.symbol, x.covers])]);
      return said(now.value) === said(was) ? 'same' : 'changed';
    },
    send: () => revoke(),
    noAnswer: t('Review unread'),
  });

  async function revoke() {
    if (busy.current) return;
    busy.current = true;
    setRefusal(null);
    try {
      const res = await venue.revokeProtectionAgent(owner);
      if (!res.ok) return setRefusal({ message: res.message, code: res.code ?? null });
      setAccepted(false);
      if (res.data.revoke) {
        const answer = await sign(res.data.revoke);
        const refused = refusalOf(answer, (r) => outcomeText(v, r));
        if (refused) return setRefusal(refused);
      }
      setRevokedNote(true);
    } finally {
      busy.current = false;
      agent.reload();
    }
  }

  const approved = agent.data?.approved === true || accepted;
  const needsRenewal = agent.data?.needsRenewal === true;
  const revokePending = agent.data?.revokePending === true;
  return (
    <section className="lt-stack" aria-label={t('Agent permission')} data-testid="protection-agent">
      {revokeReview.shown ? <RevokeReview review={revokeReview} shown={revokeReview.shown} /> : null}
      <h3 className="lt-panel-title">{t('Agent permission')}</h3>
      <p>{t('Agent note')}</p>
      {approved ? (
        <>
          <p role="status">{t('Agent approved')}</p>
          {agent.data?.validUntil ? <p className="lt-quiet">{t('Agent expires', { at: agent.data.validUntil })}</p> : null}
          <div className="lt-actions">
            {needsRenewal ? (
              <Button tone="primary" onClick={() => void approve()}>
                {t('Agent renew')}
              </Button>
            ) : null}
            <Button tone="secondary" disabled={revokeReview.stage !== 'idle'} onClick={() => void revokeReview.open(true)}>
              {t('Agent revoke')}
            </Button>
          </div>
        </>
      ) : agent.failure ? (
        <RefusalAlert refusal={{ message: agent.failure.message, code: agent.failure.code ?? null }} />
      ) : agent.data ? (
        <div className="lt-actions">
          <Button tone="primary" onClick={() => void approve()}>
            {t('Agent approve')}
          </Button>
          {revokePending ? (
            <Button tone="secondary" disabled={revokeReview.stage !== 'idle'} onClick={() => void revokeReview.open(true)}>
              {t('Agent revoke')}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="lt-quiet">{t('Agent checking')}</p>
      )}
      {revokedNote && !approved ? <p role="status">{t('Agent revoked')}</p> : null}
      {revokeReview.problem && !revokeReview.shown ? <RefusalAlert refusal={{ message: revokeReview.problem, code: null }} /> : null}
      {!approved && agent.failure ? null : <RefusalAlert refusal={refusal} />}
    </section>
  );
}

interface ReverseFacts {
  readonly size: string;
  readonly price: string;
  readonly stopped: boolean;
  readonly asOf: string;
  readonly close: VenuePreview;
  readonly open: VenuePreview;
  readonly position: VenuePreview['perpetual'];
}

export function ReverseDialog({
  snapshot,
  live,
  market,
  owner,
  run,
  together,
  worstPrice,
  onDone,
  onClose,
  onSetStop,
}: {
  snapshot: VenuePosition;
  live: VenuePosition | null;
  market: VenueMarket;
  owner: string;
  run: RunAction;
  together: boolean;
  worstPrice: (position: VenuePosition) => string;
  onDone: () => void;
  onClose: () => void;
  onSetStop: (position: VenuePosition) => void;
}) {
  const { t } = venueProtectCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const shown = useBalance();
  const reverseKey = useRef(keys.reverse(owner, draftId()));
  const [problem, setProblem] = useState<{ text: string; next: 'read again' | 'look at the position' } | null>(null);
  const [unpriced, setUnpriced] = useState<Refusal | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const sessionFirst = useSessionFirst();
  const sessionRefused = useSessionRefused();
  const [reopens, setReopens] = useState<VenuePosition | null>(null);
  const opposite = snapshot.side === 'long' ? 'short' : 'long';

  const orderOf =
    (size: string, price: string) =>
    (part: 'close' | 'open' | 'both'): OrderIntent => ({
      kind: 'place_order',
      symbol: snapshot.symbol,
      side: closingSide(snapshot.side),
      type: market.orderTypes.includes('market') ? 'market' : 'limit',
      amount: part === 'both' ? formatAmount(parseAmount(size) * 2n) : size,
      price,
      timeInForce: 'IOC',
      reduceOnly: part === 'close',
      clientOrderKey: `${reverseKey.current}:${part}`,
      builderFee: null,
    });

  async function heldNow(): Promise<{ position: VenuePosition; stopped: boolean } | { why: string }> {
    const [positions, orders, listed] = await Promise.all([
      venue.positions(owner),
      venue.openOrders(owner),
      venue.protections(owner).catch(() => null),
    ]);
    if (!positions.ok || !orders.ok) return { why: t('Reverse unread') };
    const position = positions.data.value.find((p) => p.symbol === snapshot.symbol && p.side === snapshot.side);
    if (!position || parseAmount(position.size) <= 0n) return { why: t('Reverse gone') };
    const engineStop = listed?.ok && listed.data.protections.some((p) => isEngineStopOf(position, p));
    return { position, stopped: engineStop || orders.data.value.some((o) => isStopOf(position, o)) };
  }

  const review = useSendReview<VenuePosition, ReverseFacts>({
    scope: `reverse:${owner}:${snapshot.symbol}:${snapshot.side}`,
    read: async () => {
      setUnpriced(null);
      const now = await heldNow();
      if ('why' in now) return { ok: false, why: now.why };
      const size = canonical(now.position.size);
      const small = underSmallestOrder(market, now.position);
      if (small) {
        const words = { size, base: market.baseAsset, opposite: sideWords(t, opposite), quote: market.quoteAsset };
        const worth = { worth: fmtPrice(small.worth, '0.01'), least: displayAmount(small.least) };
        setUnpriced({ message: t('Reverse too small', { ...words, ...worth }), code: null });
        return { ok: true, value: null };
      }
      const price = worstPrice(now.position);
      const order = orderOf(size, price);
      const [close, open, both] = await Promise.all((['close', 'open', 'both'] as const).map((part) => venue.preview(owner, order(part))));
      const refused = !close!.ok ? close! : !open!.ok ? open! : null;
      if (refused || !close!.ok || !open!.ok) {
        setUnpriced({ message: t('Reverse cost refused', { detail: refused?.message ?? '' }), code: refused?.code ?? null });
        return { ok: true, value: null };
      }
      const after = both!.ok ? both!.data.value.perpetual : null;
      return {
        ok: true,
        value: {
          size,
          price,
          stopped: now.stopped,
          asOf: open!.data.asOf,
          close: close!.data.value,
          open: open!.data.value,
          position: after,
        },
      };
    },
    check: async (was) => {
      const now = await heldNow();
      if ('why' in now) return now;
      return samePrice(now.position.size, was.size) && now.stopped === was.stopped ? 'same' : 'changed';
    },
    send: async (facts) => {
      setProblem(null);
      try {
        await reverse(facts);
      } catch {
        setProblem({ text: t('Reverse unknown'), next: 'look at the position' });
      }
      onDone();
    },
    noAnswer: t('Reverse unread'),
  });
  useWhenSet(snapshot, (position) => void review.open(position));
  useWhenSet(review.stage === 'idle' ? reopens : null, (position) => {
    setReopens(null);
    void review.open(position);
  });

  const stopped = (failed: 'Reverse failed' | 'Reverse close failed', answer: ActionResult) => {
    const outcome = outcomeText(v, answer);
    if (answer.kind === 'unknown')
      return setProblem({
        text: t(failed === 'Reverse failed' ? 'Reverse unknown' : 'Reverse close unknown'),
        next: 'look at the position',
      });
    if (answer.kind === 'waiting') return setProblem({ text: outcome, next: 'read again' });
    reverseKey.current = keys.reverse(owner, draftId());
    if (sessionRefused(answer)) return setReopens(snapshot);
    setProblem({ text: t(failed, { outcome }), next: 'read again' });
  };
  const openStopped = (answer: ActionResult) =>
    setProblem({
      text: answer.kind === 'unknown' ? t('Reverse open unknown') : t('Reverse open failed', { outcome: outcomeText(v, answer) }),
      next: 'look at the position',
    });
  const partClosed = (answer: ActionResult) =>
    setProblem({
      text: answer.kind === 'unknown' ? t('Reverse unknown') : t('Reverse close part', { outcome: outcomeText(v, answer) }),
      next: 'look at the position',
    });

  async function reverse({ size, price }: ReverseFacts) {
    const order = orderOf(size, price);
    const whole = (leg: { order?: VenueOrder | null }) => canonical(leg.order?.filled ?? '0') === size;
    if (together) {
      const sent = await run({ kind: 'place_orders', actionKey: reverseKey.current, orders: [order('close'), order('open')] });
      if (!(sent.kind === 'outcome' && sent.outcome.accepted)) return stopped('Reverse failed', sent);
      const [closeLeg, openLeg] = sent.outcome.legs ?? [];
      const legResult = (leg: VenueLegOutcome | undefined): ActionResult =>
        leg
          ? { kind: 'outcome', outcome: leg, reused: sent.reused, clientOrderId: null, nonce: sent.nonce }
          : { kind: 'unknown', clientOrderId: null, nonce: sent.nonce };
      if (!(closeLeg?.accepted && whole(closeLeg))) return partClosed(legResult(closeLeg));
      if (!openLeg?.accepted) return openStopped(legResult(openLeg));
      return setOpened(size);
    }
    const closed = await run(order('close'));
    if (!(closed.kind === 'outcome' && closed.outcome.accepted)) return stopped('Reverse close failed', closed);
    if (!whole(closed.outcome)) return partClosed(closed);
    const open = await run(order('open'));
    if (!(open.kind === 'outcome' && open.outcome.accepted)) return openStopped(open);
    setOpened(size);
  }

  const fee = (value: VenuePreview['venueFee']) =>
    value.known ? `${shown(displayAmount(value.value.amount))} ${value.value.asset}` : v('Not known');
  const quoted = (value: VenuePosition['liquidationPrice'] | undefined) => (
    <Known value={value ?? { known: false }} render={(a) => `${shown(displayAmount(a))} ${market.quoteAsset}`} />
  );
  const lines = (c: ReverseFacts) =>
    [
      ['worst-price', t('Reverse worst'), `${displayAmount(c.price)} ${market.quoteAsset}`],
      ['close-venue-fee', t('Reverse close venue fee'), fee(c.close.venueFee)],
      ['close-builder-fee', t('Reverse close builder fee'), fee(c.close.builderFee)],
      ['open-venue-fee', t('Reverse open venue fee'), fee(c.open.venueFee)],
      ['open-builder-fee', t('Reverse open builder fee'), fee(c.open.builderFee)],
      ['margin', t('Reverse margin', { side: sideWords(t, opposite) }), quoted(c.position?.initialMargin)],
      ['liquidation', t('Reverse liquidation', { side: sideWords(t, opposite) }), quoted(c.position?.liquidationPrice)],
    ] as const;

  const now = (opened !== null || problem?.next === 'look at the position') && live && live.side === opposite ? live : null;
  const whole = now !== null && (opened === null || samePrice(now.size, opened));
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  const facts = review.shown ?? review.leaving;
  const settled = opened !== null || problem !== null;
  const refusal = unpriced ?? (review.problem && !review.shown ? { message: review.problem, code: null } : null);
  const again = (
    <Button
      tone="secondary"
      onClick={() => {
        setProblem(null);
        void review.open(snapshot);
      }}
    >
      {t('Reverse cost again')}
    </Button>
  );
  return (
    <Sheet
      open
      title={t('Reverse title', { symbol: snapshot.symbol })}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={uiLanguage('closeDialog')}
    >
      <div className="lt-stack" data-testid="reverse-dialog">
        <p>
          {t('Reverse plan', {
            size: facts?.size ?? canonical(snapshot.size),
            base: market.baseAsset,
            side: sideWords(t, snapshot.side),
            opposite: sideWords(t, opposite),
          })}
        </p>
        <p className="lt-quiet">{t(together ? 'Reverse note together' : 'Reverse note')}</p>
        {facts ? (
          <>
            {review.changed ? (
              <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-changed">
                {v('Review changed')}
              </p>
            ) : null}
            {review.problem ? (
              <p className="lt-callout lt-callout-bad" role="alert" data-testid="send-review-problem">
                {review.problem}
              </p>
            ) : null}
            {facts.stopped ? (
              <p className="lt-callout lt-callout-bad" role="alert" data-testid="reverse-leaves-no-stop">
                {t('Reverse leaves no stop', { side: sideWords(t, snapshot.side), opposite: sideWords(t, opposite) })}
              </p>
            ) : (
              <p className="lt-callout lt-callout-warn" data-testid="reverse-starts-bare">
                {t('Reverse starts bare', { side: sideWords(t, snapshot.side), opposite: sideWords(t, opposite) })}
              </p>
            )}
            <dl className="lt-kv" data-testid="reverse-cost">
              {lines(facts).map(([line, label, value]) => (
                <div key={line}>
                  <dt>{label}</dt>
                  <dd className="lt-num" data-line={line}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            <AsOfLine asOf={facts.asOf} />
            <SessionFirst />
            {sessionFirst ? null : (
              <Button
                tone="primary"
                busy={review.stage === 'checking' || review.stage === 'sending'}
                disabled={!review.armed}
                onClick={() => void review.confirm()}
              >
                {t('Reverse sign')}
              </Button>
            )}
          </>
        ) : refusal ? (
          <>
            <RefusalAlert refusal={refusal} />
            {again}
          </>
        ) : settled ? null : (
          <p className="lt-quiet" role="status">
            {t('Reverse cost loading')}
          </p>
        )}
        {problem && !now ? (
          <>
            <p className="lt-callout lt-callout-bad" role="alert" data-testid="reverse-problem">
              {problem.text}
            </p>
            {problem.next === 'read again' && !facts && !refusal && review.stage === 'idle' ? again : null}
          </>
        ) : null}
        {opened !== null || now ? (
          <p role="status" data-testid="reverse-outcome">
            {now
              ? t(whole ? 'Reverse done' : 'Reverse done part', {
                  size: canonical(now.size),
                  base: market.baseAsset,
                  side: sideWords(t, now.side),
                  asked: opened ?? '',
                })
              : t('Reverse waiting')}
          </p>
        ) : null}
        {now ? (
          <>
            <p className="lt-callout lt-callout-warn" data-testid="reverse-no-stop-yet">
              {t('Reverse no stop yet', { side: sideWords(t, now.side) })}
            </p>
            <Button tone="primary" onClick={() => onSetStop(now)}>
              {t('Reverse set stop', { side: sideWords(t, now.side) })}
            </Button>
          </>
        ) : null}
      </div>
    </Sheet>
  );
}

export function LostStopWarning({ stop, testId }: { stop: ProtectionView; testId: string }) {
  const { t } = venueProtectCopy.useCopy();
  const price = stop.currentTrigger ?? stop.triggerPrice;
  return (
    <p className="lt-callout lt-callout-bad" role="alert" data-testid={testId} data-protection={stop.id}>
      {price === null ? t('Lost stop no price') : t('Lost stop', { price: displayAmount(price) })}
    </p>
  );
}
