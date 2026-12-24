import { useState } from 'react';
import { displayAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import type { VenueOrder } from '../../venue-api';
import { exitMoved } from './accepted-moves';
import { guardsNow, samePrice } from './exit-figures';
import type { ExitReview, LineKind } from './ExitLineReview';
import { exitLinesCopy } from './exit-lines-copy';
import { movesUnderWay } from './moves-under-way';
import { distanceOf, keepStopDistance } from './stop-distance';
import { useHeldExit, type HeldExit } from './use-held-exit';
import { GONE } from './use-move-trigger';
import { useNewStop } from './use-new-stop';
import { useOldExit, type MoveNote, type OldExit } from './use-old-exit';
import { useExitSigner } from './VenueProtect';
import { closingSide } from './venue-protect-logic';

export type ExitNote = {
  symbol: string;
  tone: 'good' | 'bad';
  text: string;
  code?: string | null;
  held?: HeldExit;
  /** Both rest: the one the press beside the note takes off. */
  old?: OldExit;
};
type Waiting = { symbol: string; kind: LineKind; to: string; from: string | null; orderId: string | null };

const SENT_WORDS = { stop: 'Stop moved', target: 'Target moved', entry: 'Stop placed', take: 'Target placed' } as const;
export const ROLE = { stop: 'stop_loss', entry: 'stop_loss', target: 'take_profit', take: 'take_profit' } as const;
const EARLIER_WORDS = { stop_loss: 'Stop earlier', take_profit: 'Target earlier' } as const;
const UNKNOWN_WORDS = { stop_loss: 'Stop unknown', take_profit: 'Target unknown' } as const;

/** Sends a stop or a target somebody reviewed, and says what the venue answered: moved, refused, or not known until its orders are read. */
export function useExitSend(owner: string, openOrders: readonly VenueOrder[] | null, onChanged: () => void) {
  const { t } = exitLinesCopy.useCopy();
  const exitSigner = useExitSigner(owner);
  const { move, halfNote, takeOff } = useOldExit(owner);
  const placeStop = useNewStop(owner);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [note, setNote] = useState<ExitNote | null>(null);

  const heldNote = (symbol: string, kind: LineKind, to: string): ExitNote => ({
    symbol,
    tone: 'good',
    text: t(SENT_WORDS[kind], { price: displayAmount(to) }),
    held: { symbol, role: ROLE[kind], price: to },
  });

  const sayOf = (symbol: string) => (said: MoveNote) => setNote({ symbol, ...said });

  /** A person's press on the note: the old one goes for good, or the note says what still rests. */
  async function takeOldOff(old: OldExit): Promise<void> {
    const left = await takeOff(old);
    if (left) sayOf(old.symbol)(left);
    else setNote(heldNote(old.symbol, old.role === 'stop_loss' ? 'stop' : 'target', old.to));
    onChanged();
  }

  /** A move whose first half had no answer turned out to rest beside the old one. It was confirmed, so its second half still goes. */
  async function clearOld({ symbol, kind, to, from, orderId }: Waiting & { from: string; orderId: string }): Promise<void> {
    const old = { symbol, role: ROLE[kind], id: orderId, from, to };
    const say = sayOf(symbol);
    const unsure = { ok: false, by: 'old' } as const;
    const chosen = exitSigner();
    if ('refusal' in chosen) return say(halfNote(unsure, old));
    say(halfNote(unsure, old, true));
    const request = { owner, symbol, triggerPrice: to, signer: chosen.signer, venueClientOrderId: orderId };
    const answer = await move(request, old, say).catch(() => null);
    if (answer?.ok || (answer?.by === 'door' && answer.code === GONE)) {
      exitMoved(orderId, from, to);
      setNote(heldNote(symbol, kind, to));
    } else say(halfNote(answer?.by === 'both' ? answer : unsure, old));
    onChanged();
  }

  async function send({ kind, to, size, order, position: held, clientOrderId }: ExitReview): Promise<void> {
    const bad = (text: string, code: string | null = null) => setNote({ symbol: held.symbol, tone: 'bad', text, code });
    setWaiting(null);
    try {
      const chosen = exitSigner();
      if ('refusal' in chosen) return bad(chosen.refusal.message, chosen.refusal.code);
      const request = { owner, symbol: held.symbol, triggerPrice: to, signer: chosen.signer };
      const old = order && {
        symbol: held.symbol,
        role: ROLE[kind],
        id: order.venueClientOrderId!,
        from: order.trigger?.price ?? '',
        to,
      };
      const answer = old
        ? await move({ ...request, venueClientOrderId: old.id }, old, sayOf(held.symbol))
        : await placeStop({
            ...request,
            kind: ROLE[kind],
            side: closingSide(held.side),
            quantity: size,
            triggerSource: 'mark',
            clientOrderId: clientOrderId!,
          });
      if (answer.ok) {
        if (order?.trigger) exitMoved(order.venueClientOrderId!, order.trigger.price, to);
        if (ROLE[kind] === 'stop_loss') keepStopDistance(owner, held.symbol, to, distanceOf(held.markPrice, to));
        return setNote(heldNote(held.symbol, kind, to));
      }
      if (answer.by === 'unfinished') return bad(t('No answer'));
      if (answer.by === 'both' || answer.by === 'old') return old ? sayOf(held.symbol)(halfNote(answer, old)) : undefined;
      if (answer.by === 'earlier') return bad(t(EARLIER_WORDS[ROLE[kind]], { price: displayAmount(answer.at) }));
      if (answer.by === 'unknown') {
        setWaiting({
          symbol: held.symbol,
          kind,
          to: answer.at,
          from: order?.trigger?.price ?? null,
          orderId: order?.venueClientOrderId ?? null,
        });
        const price = displayAmount(answer.at);
        return bad(order ? t('Move unknown', { kind: t(`kind_${ROLE[kind]}`), price }) : t(UNKNOWN_WORDS[ROLE[kind]], { price }));
      }
      bad(t(answer.by === 'venue' && order ? 'Venue refused move' : 'Not moved', { detail: answer.message }), answer.code);
    } catch {
      bad(t('No answer'));
    } finally {
      onChanged();
    }
  }

  const restsAt = ({ symbol, kind }: Pick<Waiting, 'symbol' | 'kind'>, price: string | null) =>
    openOrders?.some(
      (o) => o.symbol === symbol && o.reduceOnly && guardsNow(o) && o.trigger?.role === ROLE[kind] && samePrice(o.trigger.price, price),
    ) ?? false;
  useWhenSet(waiting && restsAt(waiting, waiting.to) ? waiting : null, (asked) => {
    const { symbol, kind, to, from, orderId } = asked;
    setWaiting(null);
    if (from !== null && orderId !== null && restsAt(asked, from)) return void clearOld({ ...asked, from, orderId });
    if (orderId !== null) movesUnderWay.gone(orderId);
    setNote(heldNote(symbol, kind, to));
  });
  useHeldExit(note?.held ?? null, openOrders, () => setNote(null));
  /** The old one went without this press, such as from another tab. */
  const both = note?.old ?? null;
  const restsAlone = (old: OldExit) =>
    restsAt({ symbol: old.symbol, kind: old.role === 'stop_loss' ? 'stop' : 'target' }, old.to) &&
    !openOrders?.some((o) => o.venueClientOrderId?.toLowerCase() === old.id.toLowerCase());
  useWhenSet(both && restsAlone(both) ? both : null, (old) => {
    movesUnderWay.gone(old.id);
    setNote(heldNote(old.symbol, old.role === 'stop_loss' ? 'stop' : 'target', old.to));
  });

  return { send, note, setNote, waiting, takeOldOff };
}
