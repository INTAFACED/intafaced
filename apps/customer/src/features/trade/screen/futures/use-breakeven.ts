import { useRef, useState } from 'react';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import {
  partOf,
  type BreakevenAnswer,
  type OrderIntent,
  type ProtectionRequest,
  type VenueMarket,
  type VenuePosition,
} from '../../venue-api';
import { useSendReview, type ReviewCheck, type ReviewRead } from '../../venue/use-send-review';
import { outcomeText, useVenueApi, useWhenConnected, type RunAction } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import type { DeskSigner, SessionSigning } from '../../venue/session-signer';
import { closeOrder } from './close-order';
import { lostClosesOf, sendClose } from './closes-asked';
import { lateStop, samePrice } from './exit-figures';
import { exitLinesCopy } from './exit-lines-copy';
import { runExitMove, type ExitMoveStep } from './exit-move-steps';
import { attend, movesUnderWay, writtenDown, type LeftExit } from './moves-under-way';
import type { HeldExit } from './use-held-exit';
import { mayPass, refusalOf, useExitSigner, useSignPrepared } from './VenueProtect';
import { closingSide, firesAtOnce, protectionClientId } from './venue-protect-logic';
import { partTooSmall } from './smallest-order';
import { isEngineStopOf, isStopOf, sameJudgement, stopLeft } from './stop-cover';
import { earlierExit, exitAnswered, exitSignatures, exitUnanswered } from './unanswered-exits';
import { deskName } from '../../venue/desk-name';

export type BreakevenNote = { tone: 'good' | 'bad'; text: string; code: string | null; held?: HeldExit; onceHeld?: string };

export type BreakevenPlace = 'row' | 'chart' | 'typed';

/** `closes` is the percent that is closed once the new stop stands. */
type BreakevenAsk = { readonly symbol: string; readonly place: BreakevenPlace; readonly closes?: number };
interface PartClose {
  readonly intent: OrderIntent;
  readonly part: number;
  readonly left: string;
}

export interface BreakevenFacts extends BreakevenAsk {
  readonly clientOrderId: string;
  readonly signer: DeskSigner;
  readonly answer: BreakevenAnswer;
  readonly position: VenuePosition;
  readonly stopsNow: readonly string[];
  /** Those that the new one takes the place of. */
  readonly old: readonly LeftExit[];
  readonly assets: { readonly base: string; readonly quote: string } | null;
  readonly readAt: string;
  readonly thenCloses: PartClose | null;
}

type StepRefusal = { message: string; code: string | null; unknown?: 'place_stop' | 'cancel_stop' };

const MOST_CALLS = 3;
const KEY_USED_FOR_OTHER_TERMS = 'idempotency.conflict';

const holds = (position: VenuePosition, symbol: string) => position.symbol === symbol && parseAmount(position.size) > 0n;

export function useBreakeven(
  owner: string,
  onChanged: () => void,
  signing?: SessionSigning | null,
  marketOf: (symbol: string) => VenueMarket | undefined = () => undefined,
  closing: { readonly run: RunAction; readonly closeSlippageBps: number | null } | null = null,
) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner, signing);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner, signing);
  const [said, setSaid] = useState<{ owner: string; place: BreakevenPlace; symbol: string; note: BreakevenNote } | null>(null);
  const counter = useRef(0);
  const noteFor = (ask: BreakevenAsk) => (note: BreakevenNote) => setSaid({ owner, place: ask.place, symbol: ask.symbol, note });

  async function read(ask: BreakevenAsk): Promise<ReviewRead<BreakevenFacts>> {
    const setNote = noteFor(ask);
    const chosen = exitSigner();
    if ('refusal' in chosen) {
      setNote({ tone: 'bad', text: chosen.refusal.message, code: chosen.refusal.code });
      return { ok: true, value: null };
    }
    const unsent = (text: string): ReviewRead<BreakevenFacts> => (setNote({ tone: 'bad', text, code: null }), { ok: true, value: null });
    const earlier = await earlierExit(venue, { owner, symbol: ask.symbol, kind: 'stop_market' });
    const unanswered = earlier?.state === 'waiting' ? earlier.input : null;
    const waits = () => unsent(t('Stop unknown', { price: displayAmount(unanswered?.triggerPrice ?? '') }));
    if (unanswered && unanswered.kind !== 'stop_market') return waits();
    const clientOrderId = unanswered?.clientOrderId ?? protectionClientId(Date.now(), counter.current++);
    const reads = Promise.all([venue.positions(owner), venue.openOrders(owner)]).catch(() => null);
    const answer = await connected(() => venue.breakeven({ owner, symbol: ask.symbol, clientOrderId, signer: chosen.signer }));
    if (!answer.ok && unanswered && answer.code === KEY_USED_FOR_OTHER_TERMS) return waits();
    if (!answer.ok) {
      setNote({ tone: 'bad', text: t('Breakeven refused', { detail: answer.message }), code: answer.code ?? null });
      return { ok: true, value: null };
    }
    if (ask.closes === undefined && answer.data.steps.length === 0 && answer.data.next === 'done') {
      setNote(doneNote(answer.data, ask.symbol));
      return { ok: true, value: null };
    }
    const [positions, orders] = (await reads) ?? [];
    if (!positions?.ok || !orders?.ok) return unsent(t('Line not read'));
    const position = positions.data.value.find((p) => holds(p, ask.symbol));
    if (!position) return unsent(t('Line position gone', { symbol: deskName(ask.symbol) }));
    const market = marketOf(ask.symbol);
    const stops = orders.data.value.filter((o) => isStopOf(position, o));
    const replaces = new Set(answer.data.replaces.map((id) => id.toLowerCase()));
    const old = stops.flatMap(({ venueClientOrderId: id, trigger }): LeftExit[] =>
      id && replaces.has(id.toLowerCase()) ? [{ id, price: trigger!.price, on: 'venue' }] : [],
    );
    const part = ask.closes === undefined ? null : await partOfIt(ask.closes, position, market);
    if (typeof part === 'string') return unsent(part);
    return {
      ok: true,
      value: {
        ...ask,
        clientOrderId,
        signer: chosen.signer,
        answer: answer.data,
        position,
        stopsNow: stops.map((o) => o.trigger!.price),
        old,
        assets: market ? { base: deskName(market.baseAsset), quote: market.quoteAsset } : null,
        readAt: positions.data.asOf,
        thenCloses: part,
      },
    };
  }

  async function partOfIt(part: number, position: VenuePosition, market: VenueMarket | undefined): Promise<PartClose | string> {
    if (!market || !closing) return t('Trigger market unread', { symbol: deskName(position.symbol) });
    if (lostClosesOf(owner, position).length > 0) return t('Half waits');
    const intent = await closeOrder(venue, {
      owner,
      position,
      market,
      amount: part === 100 ? position.size : partOf(position.size, part, market.lotSize),
      closeSlippageBps: closing.closeSlippageBps,
    });
    if (partTooSmall(market, position, intent.amount)) return t('Half too small');
    const left = parseAmount(position.size) - parseAmount(intent.amount);
    const preview = await venue.preview(owner, intent);
    return preview.ok ? { intent, part, left: formatAmount(left) } : t('Half not ready', { detail: preview.message });
  }

  /** What the exchange itself says stands now. Asked again after anything that went wrong, never worked out from what was sent. */
  async function standsNow(symbol: string): Promise<string> {
    const [positions, orders, engine] = await Promise.all([
      venue.positions(owner).catch(() => null),
      venue.openOrders(owner).catch(() => null),
      venue.protections(owner).catch(() => null),
    ]);
    if (!positions?.ok || !orders?.ok) return t('Stands unread');
    const position = positions.data.value.find((p) => holds(p, symbol));
    if (!position) return t('Stands flat', { symbol: deskName(symbol) });
    const market = marketOf(symbol);
    const openOrders = orders.data.value.filter((o) => !lateStop(position, o.trigger?.price));
    const protections = (engine?.ok ? engine.data.protections : []).filter((p) => !lateStop(position, p.triggerPrice));
    const prices = [
      ...openOrders.filter((o) => isStopOf(position, o)).map((o) => o.trigger!.price),
      ...protections.filter((p) => isEngineStopOf(position, p)).flatMap((p) => p.triggerPrice ?? []),
    ];
    const { covers, whole } = stopLeft(position, { openOrders, protections, leaving: new Set() });
    const words = {
      size: displayAmount(position.size),
      base: deskName(market?.baseAsset ?? symbol),
      price: prices.map((price) => displayAmount(price)).join(', '),
    };
    return covers === null
      ? t('Stands bare', words)
      : whole
        ? t('Stands covered', words)
        : t('Stands part', { ...words, covers: displayAmount(covers) });
  }

  /** The part that was asked for goes only behind a new stop that stands. */
  async function closePart(
    { position, thenCloses, symbol, answer: reviewed }: BreakevenFacts,
    about: BreakevenNote,
    stands: boolean,
  ): Promise<BreakevenNote> {
    if (!thenCloses || !closing) return about;
    if (!stands) return { tone: 'bad', text: [about.text, t('Half not sent'), await standsNow(symbol)].join(' '), code: about.code };
    const answer = await sendClose(closing.run, owner, { position, intent: thenCloses.intent, part: thenCloses.part, sentBefore: false });
    const filled = answer.kind === 'outcome' && answer.outcome.accepted ? (answer.outcome.order?.filled ?? null) : null;
    const closed = filled !== null && samePrice(filled, thenCloses.intent.amount);
    const said = t('Half sent', {
      amount: displayAmount(thenCloses.intent.amount),
      base: deskName(marketOf(symbol)?.baseAsset ?? symbol),
      outcome: outcomeText(v, answer),
    });
    const good = closed && about.tone === 'good' && !lateStop(position, reviewed.triggerPrice);
    return {
      tone: good ? 'good' : 'bad',
      text: [said.replace(/[^.]$/, '$&.'), about.text, good ? t('Half covered') : await standsNow(symbol)].join(' '),
      code: answer.kind === 'refused' ? (answer.code ?? null) : about.code,
    };
  }

  async function check(reviewed: BreakevenFacts): Promise<ReviewCheck> {
    const now = await venue.positions(owner);
    if (!now.ok) return { why: t('Line not read') };
    const held = now.data.value.find((p) => holds(p, reviewed.symbol));
    if (!held) return { why: t('Line position gone', { symbol: deskName(reviewed.symbol) }) };
    const was = reviewed.position;
    const same =
      held.side === was.side &&
      samePrice(held.size, was.size) &&
      samePrice(held.entryPrice, was.entryPrice) &&
      sameJudgement(was, held, reviewed.answer.triggerPrice);
    const has = firesAtOnce(stopOf(reviewed), held.markPrice);
    if (same && has) {
      const words = {
        price: displayAmount(reviewed.answer.triggerPrice),
        mark: priceAtTick(held.markPrice, marketOf(reviewed.symbol)?.tickSize),
      };
      return { why: t(`Line fires ${has}`, { kind: t('kind_stop_loss'), ...words }) };
    }
    return same ? 'same' : 'changed';
  }

  function doneNote(answer: BreakevenAnswer, symbol: string): BreakevenNote {
    return {
      tone: 'good',
      text: t('Breakeven done', {
        price: displayAmount(answer.triggerPrice),
        entry: priceAtTick(answer.entryPrice, marketOf(symbol)?.tickSize),
        bps: displayAmount(answer.closeFeeBps),
      }),
      code: null,
      held: { symbol, role: 'stop_loss', price: answer.triggerPrice },
    };
  }

  const stopOf = ({ symbol, clientOrderId, answer, position }: BreakevenFacts): ProtectionRequest => ({
    owner,
    symbol,
    kind: 'stop_market',
    side: closingSide(position.side),
    quantity: answer.quantity,
    triggerSource: 'mark',
    triggerPrice: answer.triggerPrice,
    clientOrderId,
  });

  async function send(reviewed: BreakevenFacts): Promise<void> {
    const { symbol, clientOrderId, signer } = reviewed;
    const say = noteFor(reviewed);
    let moved = false;
    let note = null as BreakevenNote | null;
    const sameAsReviewed = (answer: BreakevenAnswer) =>
      samePrice(answer.triggerPrice, reviewed.answer.triggerPrice) &&
      samePrice(answer.quantity, reviewed.answer.quantity) &&
      answer.side === closingSide(reviewed.position.side) &&
      [...answer.replaces].sort().join() === [...reviewed.answer.replaces].sort().join();
    const leaves = writtenDown({
      owner,
      symbol,
      role: 'stop_loss',
      name: clientOrderId,
      to: reviewed.answer.triggerPrice,
      old: [...reviewed.old],
    });
    const words = ({ message: detail, code, unknown }: StepRefusal, placed: boolean): BreakevenNote => {
      const price = displayAmount(reviewed.answer.triggerPrice);
      const done = doneNote(reviewed.answer, symbol);
      if (unknown === 'cancel_stop') return { tone: 'bad', text: t('Breakeven old unknown', { price }), code };
      if (unknown !== 'place_stop') return { tone: 'bad', text: t(placed ? 'Breakeven both rest' : 'Breakeven refused', { detail }), code };
      // Seeing the new one isn't all of it while an old one has to go: the desk says what became of those two.
      const seen = reviewed.old.length === 0 ? { held: done.held, onceHeld: done.text } : {};
      return { tone: 'bad', text: t('Breakeven unknown', { price }), code, ...seen };
    };
    const free = attend('sends', [clientOrderId, ...reviewed.old.map((one) => one.id)]);
    try {
      let first = true;
      const step = async (): Promise<ExitMoveStep<StepRefusal>> => {
        const answer = await connected(() => venue.breakeven({ owner, symbol, clientOrderId, signer }));
        if (!answer.ok) return { kind: 'refused', refusal: { message: answer.message, code: answer.code ?? null }, again: true };
        if (first && !sameAsReviewed(answer.data))
          return { kind: 'refused', refusal: { message: t('Breakeven changed'), code: null }, again: false };
        first = false;
        for (const step of answer.data.steps) {
          const places = step.does === 'place_stop';
          const result = await sign(step, { intent: null, signatures: exitSignatures, ...(places ? { around: leaves } : {}) }).catch(
            () => null,
          );
          if (result === null || result.kind === 'unknown') {
            if (places) exitUnanswered(stopOf(reviewed), step.prepared);
            const refusal = { message: '', code: null, unknown: step.does };
            // Our service names an old one to cancel only while the new one rests.
            return { kind: 'refused', refusal, again: !places || reviewed.old.length > 0, stands: places ? 'unknown' : 'yes' };
          }
          if (places && result.kind === 'outcome') exitAnswered(stopOf(reviewed));
          const refused = refusalOf(result, (r) => outcomeText(v, r));
          if (refused) {
            const stands = !places ? 'yes' : result.kind === 'outcome' ? 'no' : undefined;
            return { kind: 'refused', refusal: refused, again: mayPass(result), ...(stands ? { stands } : {}) };
          }
        }
        if (answer.data.next !== 'done') return { kind: 'more', placed: answer.data.steps.some((step) => step.does === 'place_stop') };
        note = doneNote(answer.data, symbol);
        moved = true;
        return { kind: 'done' };
      };
      const end = await runExitMove<StepRefusal>(MOST_CALLS, step, (refusal, placed) => say(words(refusal, placed)));
      if (end.kind === 'refused') {
        moved = end.placed;
        note = words(end.refusal, moved);
      }
      if (moved && end.kind === 'done') for (const { id } of reviewed.old) movesUnderWay.gone(id);
      if (end.kind === 'unfinished') note = { tone: 'bad', text: t('Breakeven not finished', { count: String(MOST_CALLS) }), code: null };
      if (note) say(await closePart(reviewed, note, moved));
    } catch {
      const stands = reviewed.thenCloses ? await standsNow(symbol) : '';
      say({ tone: 'bad', text: `${t('No answer')} ${stands}`.trim(), code: null });
    } finally {
      free();
      onChanged();
    }
  }

  const review = useSendReview<BreakevenAsk, BreakevenFacts>({ scope: owner, read, check, send, noAnswer: t('Line not read') });
  const busy = review.stage !== 'idle' || review.shown !== null;
  const run = (symbol: string, place: BreakevenPlace, closes?: number) => {
    if (busy) return;
    setSaid(null);
    void review.open({ symbol, place, ...(closes === undefined ? {} : { closes }) });
  };
  const noteAt = (place: BreakevenPlace, symbol: string) =>
    said && said.owner === owner && said.place === place && said.symbol === symbol ? said.note : null;
  return { run, busy, noteAt, review };
}
