import { useCallback, useRef, useState } from 'react';
import { num } from '../../../../data/figures';
import { useKeyboardRest } from '../../venue/keyboard-start';
import { SessionFirst, SessionStartHere, useSessionFirst, useSessionRefused } from '../../venue/VenueSession';
import { Button, Field } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { movedLimitPrice } from '@intafaced/contracts/venue-price';
import { uiCopy } from '../../../../shared/ui-copy';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { amountAtStep, amountWithCoin, priceAtTick } from '../../venue/own-step';
import { useWhenSet } from '../../../../shared/outside';
import { useReveal } from '../../../../shared/reveal';
import { useVenueRead } from '../../venue/shared-read';
import {
  PROTECTION_KINDS,
  PROTECTION_SOURCES,
  draftId,
  heldReadSeconds,
  keys,
  sentNothing,
  type OrderIntent,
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
import { LateStop } from './late-stop';
import { lostStop, ofOpenPosition } from './lost-stop';
import {
  AsOfLine,
  Known,
  SESSION_NEEDED,
  VENUE_POLL_MS,
  outcomeText,
  useExitSignerChoice,
  useVenueActions,
  useVenueApi,
  useWhenConnected,
  type ExitSigner,
  type ActionResult,
  type RunAction,
} from '../../venue/VenueKit';
import type { AroundSend, SendPreparedOptions } from '../../venue/send-action';
import type { SessionSigning } from '../../venue/session-signer';
import { becameHere, becameOf, type WaitedOrder } from '../../venue/waited-order';
import { venueCopy } from '../../venue/venue-copy';
import { useBalance, useDeskView } from './desk-view';
import { venueProtectCopy } from './venue-protect-copy';
import { confirmKey, useSendReview } from '../../venue/use-send-review';
import { smallestWords, underSmallestOrder } from './smallest-order';
import { samePrice } from './exit-figures';
import { exitMoved } from './accepted-moves';
import { signedHere } from './cancel-one';
import { runExitMove, type ExitMoveEnd, type ExitMoveStep } from './exit-move-steps';
import { attend, movesUnderWay, useMovesUnderWay, writtenDown } from './moves-under-way';
import { OldExitKey, useOldExit, type OldExit } from './use-old-exit';
import { ArmReview, DropReview, MoveReview, RevokeReview, type ArmFacts, type MoveFacts, type RevokeFacts } from './ProtectReview';
import { isEngineStopOf, isStopOf, sameJudgement, samePosition, stopsLost } from './stop-cover';
import { exitAnswered, exitUnanswered } from './unanswered-exits';
import { notSentTwice, protectionNow, signExitOnce, useArmReview, useDropReview } from './exit-reviews';
import {
  PROTECTION_FIELDS,
  canonical,
  closingSide,
  coverage,
  exitWrongSide,
  movedSize,
  protectionClientId,
  sizeToClose,
  stopStandsAt,
  whereItRests,
} from './venue-protect-logic';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { deskName, namesIn } from '../../venue/desk-name';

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
  const { sendPrepared } = useVenueActions(owner, given);
  const { events } = useDeskView();
  return useCallback(
    async (
      prepared: Parameters<typeof sendPrepared>[0],
      { intent, signatures = new Map(), around }: Pick<SendPreparedOptions, 'intent' | 'signatures' | 'around'>,
    ) => {
      const answer = await sendPrepared(prepared, { intent, signatures, around });
      if (prepared.prepared.venueClientOrderId !== null) events?.answered(answer);
      return answer;
    },
    [sendPrepared, events],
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
/** A stop that stands now, with the venue's client id where the venue holds it. */
type Placed = { readonly id: string | null };
/** `unknown`: no answer came. `no`: the exchange itself turned it down. */
type NotPlaced = { readonly refusal: Refusal; readonly stands?: 'unknown' | 'no' };
type StepRefusal = Refusal & { readonly unknown?: true };
/** What a move that is only half done says, with the old ones that a press takes off. */
type HalfDone = Refusal & {
  readonly olds?: readonly OldExit[];
  /** The move in the desk's list of those under way. Once it is off that list, these words are old. */
  readonly move?: string | null;
};
/** Our service lets no stop go that leaves the position with less of one than before. */
export const KEPT_BY_US = 'trade.venue_stop_left_open';

export const mayPass = (result: ActionResult): boolean => result.kind === 'outcome' || (result.kind === 'refused' && !result.beforeWallet);

export function refusalOf(result: ActionResult, words: (r: ActionResult) => string): Refusal | null {
  if (result.kind === 'outcome')
    return result.outcome.accepted ? null : { message: namesIn(result.outcome.refusal.detail), code: result.outcome.refusal.code };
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

/** The presses that take off what a move left behind. */
function OldOnes({ half, takeOff }: { half: HalfDone | null; takeOff: (old: OldExit, was: HalfDone) => Promise<void> }) {
  if (!half?.olds?.length) return null;
  return (
    <div className="lt-actions">
      {half.olds.map((old) => (
        <OldExitKey key={old.id} old={old} takeOff={() => takeOff(old, half)} />
      ))}
    </div>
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
  waited,
  onClose,
  fills = null,
  resting = null,
  initialKind = 'take_profit',
  initialTrigger,
  beside,
}: {
  market: VenueMarket;
  position: VenuePosition | null;
  side: 'long' | 'short';
  owner: string;
  venueName: string;
  run: RunAction;
  /** The waiting order this comes from. */
  waited?: WaitedOrder | undefined;
  onClose: () => void;
  fills?: readonly VenueFill[] | null;
  resting?: readonly VenueOrder[] | null;
  initialKind?: ProtectionKind;
  initialTrigger?: string;
  /** Beside the stops that were placed somewhere else. */
  beside?: boolean;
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
  const [refusal, setRefusal] = useState<HalfDone | null>(null);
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
  const underWay = useMovesUnderWay(owner);
  const stillSo = (half: HalfDone | null | undefined): HalfDone | null =>
    half && (!half.move || underWay.split(',').includes(half.move)) ? half : null;
  const shownRefusal = readBackRests ? null : stillSo(refusal);
  const { takeOff } = useOldExit(owner);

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
    const asTyped =
      initialTrigger !== undefined &&
      kind === initialKind &&
      source === 'mark' &&
      typedQuantity === null &&
      request.triggerPrice === canonical(initialTrigger);
    if (!asTyped) return void armReview.open({ requestOn: () => request, where });
    void armReview.open({ requestOn: (now) => ({ ...request, quantity: now?.size ?? request.quantity }), where, takesOver: true, beside });
  }

  /** The price that was typed opens its review once. After that only the button here does. */
  const [asks, setAsks] = useState(initialTrigger ?? null);
  useWhenSet(size ? asks : null, () => {
    setAsks(null);
    askArm();
  });

  const armReview = useArmReview({
    owner,
    symbol: market.symbol,
    mark: market.mark,
    send: sendArm,
  });

  const lostCancels = useRef(new Set<string>());
  const wentAs = useRef<string | null>(null);
  /** Until something went out, whatever goes from here is the order that waited, and so is another try of it. After it, the person asks for something of their own. */
  const onceWaited = (name: string): WaitedOrder | null => {
    if (!waited || (waited.went() && wentAs.current !== name)) return null;
    wentAs.current = name;
    return waited;
  };

  async function sendArm(reviewed: ArmFacts): Promise<void> {
    busy.current = true;
    setSending(true);
    try {
      if (reviewed.goes?.length) return await takeOver(reviewed, reviewed.goes);
      const put = await placeArm(reviewed.request, reviewed.where);
      if ('refusal' in put) setRefusal(put.refusal);
      else setOutcome(t(put.id === null ? 'Armed on engine' : 'Armed on venue'));
    } finally {
      busy.current = false;
      setSending(false);
      list.reload();
    }
  }

  const priceNow = (p: ProtectionView) => p.triggerPrice ?? p.currentTrigger ?? p.trailingDistance ?? '';
  const oldIdOf = (p: ProtectionView) => (p.restsOn === 'venue' && p.venueClientOrderId) || p.id;

  /** The new one first. Only once it rests do the ones it takes the place of leave, one by one. What has no answer is asked again. */
  async function replace({
    request,
    where: rests,
    goes,
    stands = null,
    half,
  }: Pick<ArmFacts, 'request' | 'where'> & {
    readonly goes: readonly ProtectionView[];
    readonly stands?: Placed | null;
    readonly half: (refusal: StepRefusal, placed: boolean, left: readonly ProtectionView[], id: string | null) => void;
  }): Promise<{ end: ExitMoveEnd<StepRefusal>; left: readonly ProtectionView[]; id: string | null }> {
    const left = [...goes];
    const written = {
      owner,
      symbol: request.symbol,
      role: goes[0]!.role,
      name: request.clientOrderId,
      to: request.triggerPrice ?? '',
      old: goes.map((p) => ({ id: oldIdOf(p), price: priceNow(p), on: p.restsOn })),
    };
    let newer = stands;
    let id = stands?.id ?? null;
    if (id !== null && !movesUnderWay.has(id)) movesUnderWay.put({ ...written, id, key: null, at: Date.now() });
    const leaves = (around?: AroundSend | null): AroundSend => {
      const write = writtenDown(written, around ?? undefined);
      return (send, proof) => {
        if (proof.by === 'order') id = proof.id;
        return write(send, proof);
      };
    };
    const step = async (): Promise<ExitMoveStep<StepRefusal>> => {
      if (!newer) {
        const put = await placeArm(request, rests, leaves);
        if ('refusal' in put)
          return {
            kind: 'refused',
            ...put,
            refusal: put.stands === 'unknown' ? { ...put.refusal, unknown: true } : put.refusal,
            again: true,
          };
        newer = put;
        return { kind: 'more', placed: true };
      }
      const [old] = left;
      if (!old) return { kind: 'done' };
      const answer = await cancelExit(old, newer.id);
      if (answer !== 'gone' && (await stillRests(old))) return { kind: 'refused', ...answer };
      if (old.venueClientOrderId && old.triggerPrice) exitMoved(old.venueClientOrderId, old.triggerPrice, written.to);
      movesUnderWay.gone(oldIdOf(old));
      left.shift();
      return { kind: 'more', placed: true };
    };
    const free = attend('sends', [request.clientOrderId, ...written.old.map((one) => one.id)]);
    try {
      return { end: await runExitMove(goes.length + 2, step, (refusal, placed) => half(refusal, placed, left, id)), left, id };
    } finally {
      free();
    }
  }

  const oldOnes = (left: readonly ProtectionView[], to: string): OldExit[] =>
    left.map((p) => ({
      symbol: p.symbol,
      role: p.role,
      id: oldIdOf(p),
      from: priceNow(p),
      to,
      ...(p.restsOn === 'engine' ? { onEngine: true } : {}),
    }));

  async function takeOver({ request, where: rests, stands, standsAs = null }: ArmFacts, goes: readonly ProtectionView[]): Promise<void> {
    const to = num.exact(request.triggerPrice);
    const from = (some: readonly ProtectionView[]) => ({
      count: some.length,
      to,
      from: some.map((p) => num.exact(priceNow(p))).join(', '),
    });
    const say = (refusal: StepRefusal, placed: boolean, left: readonly ProtectionView[], id: string | null) => {
      setOutcome(null);
      const old = from(left);
      if (placed) {
        const message = refusal.unknown ? t('Stops may stay', old) : t('Stops stay', { ...old, detail: whyKept(refusal) });
        return setRefusal({ message, code: refusal.code, olds: oldOnes(left, request.triggerPrice ?? ''), move: id });
      }
      setRefusal(refusal.unknown ? { message: t('Stops unknown', old), code: null, move: id } : refusal);
    };
    const { end, left, id } = await replace({ request, where: rests, goes, stands: stands ? { id: standsAs } : null, half: say });
    if (end.kind === 'refused') return say(end.refusal, end.placed, left, id);
    if (end.kind === 'unfinished') return;
    setRefusal(null);
    setOutcome(t('Stops moved', from(goes)));
  }

  /** A person's press on what a move left behind. Null: none of it is left. */
  async function takeOldOff(old: OldExit, was: HalfDone): Promise<HalfDone | null> {
    const left = await takeOff(old);
    const olds = (was.olds ?? []).filter((one) => one.id !== old.id);
    list.reload();
    if (left) return { message: left.text, code: left.code, olds: left.old ? (was.olds ?? []) : olds };
    return olds.length > 0 ? { ...was, olds } : null;
  }
  async function takeStopOff(old: OldExit, was: HalfDone): Promise<void> {
    const left = await takeOldOff(old, was);
    setRefusal(left);
    if (!left) setOutcome(t('Stops moved', { count: 1, to: num.exact(old.to), from: num.exact(old.from) }));
  }

  /** Our service's own check is worded for another program. */
  const whyKept = ({ message, code }: Refusal) => (code === KEPT_BY_US ? t('Old one kept by us') : message);

  async function cancelExit(p: ProtectionView, replacedBy: string | null): Promise<'gone' | { refusal: StepRefusal; again: boolean }> {
    const once = onceWaited(p.id);
    const lost = { refusal: { message: t('Stop cancel unknown'), code: null, unknown: true }, again: true } as const;
    try {
      if (p.restsOn === 'engine') {
        const cancel = () => venue.cancelProtection(p.id);
        const answer = await (once ? once.send(p.id, cancel, becameHere) : cancel());
        if ('kind' in answer) return { refusal: { message: answer.message, code: answer.code ?? null }, again: false };
        if (answer.ok) return 'gone';
        return answer.reason === 'uncertain' ? lost : { refusal: { message: answer.message, code: answer.code ?? null }, again: true };
      }
      const intent = { kind: 'cancel_order', symbol: p.symbol, clientOrderKey: p.actionKey! } as const;
      const answer = await signedHere(() =>
        run(intent, {
          // One that had no answer goes out again as what it was.
          ...(lostCancels.current.has(p.id) ? { resendLostWithSameSignature: true } : {}),
          ...(replacedBy ? { replacedBy } : {}),
          ...(once ? { around: (send, proof) => once.send(p.id, send, becameOf, proof) } : {}),
        }),
      );
      if (answer.kind === 'unknown') {
        lostCancels.current.add(p.id);
        return lost;
      }
      const refusal = refusalOf(answer, (r) => outcomeText(v, r));
      return refusal ? { refusal, again: mayPass(answer) } : 'gone';
    } catch {
      return lost;
    }
  }

  /** A stop that fired or was cancelled somewhere else meanwhile is gone as well. What can't be read still rests. */
  async function stillRests(p: ProtectionView): Promise<boolean> {
    const now = await protectionNow(venue, { owner, symbol: p.symbol }, p.id).catch(() => null);
    if (!now?.position) return true;
    const id = p.venueClientOrderId?.toLowerCase();
    if (id && p.restsOn === 'venue') return now.orders.some((o) => o.venueClientOrderId?.toLowerCase() === id);
    return now.protection?.status === 'armed';
  }

  /** Sends the new one. `leaves` goes around the step in which it leaves, when it takes the place of another. */
  async function placeArm(
    reviewed: ProtectionRequest,
    rests: ArmFacts['where'],
    leaves?: (around?: AroundSend | null) => AroundSend,
  ): Promise<Placed | NotPlaced> {
    const chosen = rests === 'venue' ? exitSigner() : null;
    if (chosen && 'refusal' in chosen) return chosen;
    const request = chosen ? { ...reviewed, signer: chosen.signer } : reviewed;
    const unknown: NotPlaced = {
      refusal: { message: t('Arm unknown', { kind: kindWords(t, request.kind).toLowerCase() }), code: null },
      stands: 'unknown',
    };
    try {
      const create = () => connected(() => createThroughHolds(request));
      const name = request.clientOrderId;
      const once = onceWaited(name);
      const created = await (once && rests !== 'venue'
        ? once.send(name, create, (answer) => ('kind' in answer ? 'not_sent' : becameHere(answer)))
        : create());
      if (left()) return { refusal: { message: t('Arm still waiting'), code: null } };
      if ('kind' in created) return { refusal: refusalOf(created, (r) => outcomeText(v, r))! };
      if (!created.ok) {
        const held = heldReadSeconds(created) !== null;
        if (!held && created.reason === 'uncertain' && rests === 'engine') {
          exitUnanswered(request, null);
          return unknown;
        }
        return { refusal: { message: held ? t('Arm still waiting') : created.message, code: created.code ?? null } };
      }
      if (created.data.restsOn !== 'venue') {
        exitAnswered(request);
        return { id: null };
      }
      const takesTurn: AroundSend | null = once && ((send, proof) => once.send(name, send, becameOf, proof));
      const answer = await signExitOnce(sign, created.data, request, leaves ? leaves(takesTurn) : takesTurn);
      // A move isn't done once the new one shows up.
      if (answer.kind === 'unknown' && !leaves) setReadBack(answer.clientOrderId);
      const refusal = refusalOf(answer, (r) => outcomeText(v, r));
      if (refusal)
        return answer.kind === 'unknown'
          ? { refusal, stands: 'unknown' }
          : answer.kind === 'outcome'
            ? { refusal, stands: 'no' }
            : { refusal };
      return { id: created.data.prepared.venueClientOrderId };
    } catch {
      return unknown;
    }
  }

  async function createThroughHolds(request: ProtectionRequest) {
    waitStop.current?.abort();
    const stop = new AbortController();
    waitStop.current = stop;
    const answer = await venue.createProtection(request, { onWait: setWaiting, signal: stop.signal });
    // The venue gets what was signed after this. Our own engine takes the order itself, right here.
    const created = request.signer ? sentNothing(answer) : answer;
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

  async function move({ protection: p, request }: MoveFacts): Promise<{ moved: string } | { refusal: HalfDone }> {
    const held = { kind: kindWords(t, p.kind).toLowerCase(), from: canonical(p.triggerPrice ?? ''), to: request.triggerPrice };
    if (busy.current) return { refusal: { message: t('Move busy'), code: null } };
    if (!p.actionKey) return { refusal: { message: t('Move engine'), code: null } };
    const chosen = exitSigner();
    if ('refusal' in chosen) return { refusal: chosen.refusal };
    const said = (refusal: StepRefusal, placed: boolean, id: string | null): HalfDone => {
      if (!placed && refusal.unknown) return { message: t('Move unknown', held), code: null, move: id };
      const detail = (placed ? whyKept(refusal) : refusal.message).replace(/\.$/, '');
      if (!placed) return { message: t('Move not placed', { detail, ...held }), code: refusal.code };
      const message = refusal.unknown ? t('Move old unknown', held) : t('Move old kept', { detail, ...held });
      return { message, code: refusal.code, olds: oldOnes([p], request.triggerPrice), move: id };
    };
    busy.current = true;
    setSending(true);
    try {
      const crossed = await refusalOnMarkNow(p, request.triggerPrice);
      if (crossed) return { refusal: crossed };
      const { end, id } = await replace({
        request,
        where: 'venue',
        goes: [p],
        half: (refusal, placed, _left, of) => refuseMove(p.id, said(refusal, placed, of)),
      });
      if (end.kind !== 'refused') return { moved: t('Move done', held) };
      return { refusal: said(end.refusal, end.placed, id) };
    } finally {
      busy.current = false;
      setSending(false);
      list.reload();
    }
  }
  async function takeMovedOff(id: string, old: OldExit, was: HalfDone): Promise<void> {
    const left = await takeOldOff(old, was);
    if (left) return refuseMove(id, left);
    setMovedOf((was) => without(was, id));
    setMovedNote(t('Stops moved', { count: 1, to: num.exact(old.to), from: num.exact(old.from) }));
  }

  const [movedOf, setMovedOf] = useState<Readonly<Record<string, HalfDone>>>({});
  const [cancelledOf, setCancelledOf] = useState<Readonly<Record<string, string>>>({});

  const refuseMove = (id: string, refusal: HalfDone) => setMovedOf((was) => ({ ...was, [id]: refusal }));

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
      const now = await protectionNow(venue, { owner, symbol: market.symbol }, id);
      if (!now) return { ok: false, why: t('Review unread') };
      const p = now.protection;
      if (!p || p.status !== 'armed') return { ok: false, why: t('Review gone') };
      const crossed = await refusalOnMarkNow(p, to);
      if (crossed) {
        refuseMove(id, crossed);
        return { ok: true, value: null };
      }
      const once = await notSentTwice(venue, t, {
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
      const now = await protectionNow(venue, { owner, symbol: market.symbol }, was.protection.id);
      if (!now) return { why: t('Review unread') };
      const p = now.protection;
      if (!p || p.status !== 'armed') return { why: t('Review gone') };
      const same =
        samePrice(p.triggerPrice, was.protection.triggerPrice) &&
        (p.limitPrice ?? null) === (was.protection.limitPrice ?? null) &&
        samePrice(p.quantity, was.protection.quantity) &&
        samePosition(was.position, now.position) &&
        sameJudgement(was.position, now.position, stopStandsAt(was.request, was.position));
      if (!same) return 'changed';
      const crossed = await refusalOnMarkNow(p, was.request.triggerPrice);
      return crossed ? { why: crossed.message } : 'same';
    },
    send: async (reviewed) => {
      const { id } = reviewed.protection;
      const result = await move(reviewed).catch(() => ({ refusal: { message: t('No answer'), code: null } }));
      if ('refusal' in result) return refuseMove(id, result.refusal);
      setMovedOf((was) => without(was, id));
      setMovedNote(result.moved);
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

  const dropReview = useDropReview({
    owner,
    symbol: market.symbol,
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
  });

  const askedProblem =
    askedOf?.review === 'move' && !moveReview.shown
      ? moveReview.problem
      : askedOf?.review === 'drop' && !dropReview.shown
        ? dropReview.problem
        : null;
  const askedIsListed = shown.some((p) => p.id === askedOf?.id);

  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  /** After a typed line's review the answer comes up here: another Enter must not close it unread. */
  const rest = useKeyboardRest();
  return (
    <>
      {armReview.shown ? <ArmReview review={armReview} shown={armReview.shown} market={market} /> : null}
      {moveReview.shown ? <MoveReview review={moveReview} shown={moveReview.shown} market={market} /> : null}
      {dropReview.shown ? <DropReview review={dropReview} shown={dropReview.shown} market={market} /> : null}
      <Sheet
        open
        title={t('Protect title', { symbol: deskName(market.symbol) })}
        mark={<PracticeMark />}
        onClose={onClose}
        closeLabel={ui('closeDialog')}
        closeLang={uiLanguage('closeDialog')}
      >
        <div className="lt-stack" data-testid="protect-dialog" ref={leaves} {...rest}>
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
          <OldOnes half={shownRefusal} takeOff={takeStopOff} />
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
                    base={deskName(market.baseAsset)}
                    tick={market.tickSize}
                    move={askMove}
                    moved={stillSo(movedOf[p.id])}
                    takeOff={(old, was) => takeMovedOff(p.id, old, was)}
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
  tick,
  move,
  moved,
  takeOff,
  cancel,
  cancelled,
  problem,
  sending,
}: {
  protection: ProtectionView;
  position: VenuePosition | null;
  base: string;
  tick: string;
  move: (p: ProtectionView, trigger: string) => void;
  moved: HalfDone | null;
  takeOff: (old: OldExit, was: HalfDone) => Promise<void>;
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
      {live && p.role === 'stop_loss' ? <LateStop held={position} stop={p.currentTrigger ?? p.triggerPrice} tick={tick} /> : null}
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
              : p.cancelReason === 'entry_ended'
                ? t('Item cancelled entry')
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
      <OldOnes half={moved} takeOff={takeOff} />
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
    return refusalOf(await sign(prepared.data, { intent: null }), (r) => outcomeText(v, r));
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
    const [positions, orders, listed, permission] = await Promise.all([
      venue.positions(owner),
      venue.openOrders(owner),
      venue.protections(owner),
      venue.protectionAgent(owner),
    ]);
    if (!positions.ok || !orders.ok || !listed.ok || !permission.ok) return { why: t('Review unread') };
    const protections = listed.data.protections;
    const ends = protections.filter((p) => p.restsOn === 'engine' && p.status === 'armed');
    const lost = stopsLost({
      positions: positions.data.value,
      openOrders: orders.data.value,
      protections,
      leaving: new Set(ends.map((p) => p.id.toLowerCase())),
    });
    const { otherUses: others = 0, waitingExits: waiting = 0 } = permission.data;
    return { value: { ends, lost, others, waiting, readAt: positions.data.asOf } };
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
      const said = ({ ends, lost, others, waiting }: RevokeFacts) =>
        JSON.stringify([ends.map((p) => p.id), lost.map((x) => [x.position.symbol, x.covers]), others, waiting]);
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
        const answer = await sign(res.data.revoke, { intent: null });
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
        const words = { size, base: deskName(market.baseAsset), opposite: sideWords(t, opposite), quote: market.quoteAsset };
        setUnpriced({ message: t('Reverse too small', { ...words, ...smallestWords(small) }), code: null });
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
    value.known ? amountWithCoin(value.value.amount, value.value.asset, shown) : v('Not known');
  const quoted = (value: VenuePosition['liquidationPrice'] | undefined, figure: (raw: string) => string) => (
    <Known value={value ?? { known: false }} render={(a) => `${shown(figure(a))} ${market.quoteAsset}`} />
  );
  const money = (raw: string) => amountAtStep(raw, market.quoteAsset);
  const priced = (raw: string) => priceAtTick(raw, market.tickSize);
  const lines = (c: ReverseFacts) =>
    [
      ['worst-price', t('Reverse worst'), `${displayAmount(c.price)} ${market.quoteAsset}`],
      ['close-venue-fee', t('Reverse close venue fee'), fee(c.close.venueFee)],
      ['close-builder-fee', t('Reverse close builder fee'), fee(c.close.builderFee)],
      ['open-venue-fee', t('Reverse open venue fee'), fee(c.open.venueFee)],
      ['open-builder-fee', t('Reverse open builder fee'), fee(c.open.builderFee)],
      ['margin', t('Reverse margin', { side: sideWords(t, opposite) }), quoted(c.position?.initialMargin, money)],
      ['liquidation', t('Reverse liquidation', { side: sideWords(t, opposite) }), quoted(c.position?.liquidationPrice, priced)],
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
      title={t('Reverse title', { symbol: deskName(snapshot.symbol) })}
      mark={<PracticeMark />}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={uiLanguage('closeDialog')}
    >
      <div className="lt-stack" data-testid="reverse-dialog">
        {now ? null : (
          <>
            <p>
              {t('Reverse plan', {
                size: facts?.size ?? canonical(snapshot.size),
                base: deskName(market.baseAsset),
                side: sideWords(t, snapshot.side),
                opposite: sideWords(t, opposite),
              })}
            </p>
            <p className="lt-quiet">{t(together ? 'Reverse note together' : 'Reverse note')}</p>
          </>
        )}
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
              <Button tone="primary" {...confirmKey(review)}>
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
                  base: deskName(market.baseAsset),
                  side: sideWords(t, now.side),
                  asked: opened ?? '',
                })
              : t('Reverse waiting')}
          </p>
        ) : null}
        {now ? (
          <>
            <p className="lt-callout lt-callout-warn" data-testid="reverse-now-bare">
              {t('Reverse now bare', { side: sideWords(t, now.side) })}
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
