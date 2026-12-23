import { useState } from 'react';
import { displayAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import type { VenueOrder } from '../../venue-api';
import { exitMoved } from './accepted-moves';
import { guardsNow, samePrice } from './exit-figures';
import type { ExitReview, LineKind } from './ExitLineReview';
import { exitLinesCopy } from './exit-lines-copy';
import { distanceOf, keepStopDistance } from './stop-distance';
import { useHeldExit, type HeldExit } from './use-held-exit';
import { useMoveTrigger } from './use-move-trigger';
import { useNewStop } from './use-new-stop';
import { useExitSigner } from './VenueProtect';
import { closingSide } from './venue-protect-logic';

export type ExitNote = { symbol: string; tone: 'good' | 'bad'; text: string; code?: string | null; held?: HeldExit };
type Waiting = { symbol: string; kind: LineKind; to: string; from: string | null };

const SENT_WORDS = { stop: 'Stop moved', target: 'Target moved', entry: 'Stop placed', take: 'Target placed' } as const;
export const ROLE = { stop: 'stop_loss', entry: 'stop_loss', target: 'take_profit', take: 'take_profit' } as const;
const EARLIER_WORDS = { stop_loss: 'Stop earlier', take_profit: 'Target earlier' } as const;
const UNKNOWN_WORDS = { stop_loss: 'Stop unknown', take_profit: 'Target unknown' } as const;

/** Sends a stop or a target somebody reviewed, and says what the venue answered: moved, refused, or not known until its orders are read. */
export function useExitSend(owner: string, openOrders: readonly VenueOrder[] | null, onChanged: () => void) {
  const { t } = exitLinesCopy.useCopy();
  const exitSigner = useExitSigner(owner);
  const moveTrigger = useMoveTrigger(owner);
  const placeStop = useNewStop(owner);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [note, setNote] = useState<ExitNote | null>(null);

  const heldNote = (symbol: string, kind: LineKind, to: string): ExitNote => ({
    symbol,
    tone: 'good',
    text: t(SENT_WORDS[kind], { price: displayAmount(to) }),
    held: { symbol, role: ROLE[kind], price: to },
  });

  async function send({ kind, to, size, order, position: held, clientOrderId }: ExitReview): Promise<void> {
    const bad = (text: string, code: string | null = null) => setNote({ symbol: held.symbol, tone: 'bad', text, code });
    setWaiting(null);
    try {
      const chosen = exitSigner();
      if ('refusal' in chosen) return bad(chosen.refusal.message, chosen.refusal.code);
      const request = { owner, symbol: held.symbol, triggerPrice: to, signer: chosen.signer };
      const answer = order
        ? await moveTrigger({ ...request, venueClientOrderId: order.venueClientOrderId! })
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
      if (answer.by === 'both') {
        const at = { kind: t(`kind_${ROLE[kind]}`), price: displayAmount(to), from: displayAmount(order?.trigger?.price ?? '') };
        return bad(t('Both rest', { ...at, detail: answer.message }), answer.code);
      }
      if (answer.by === 'earlier') return bad(t(EARLIER_WORDS[ROLE[kind]], { price: displayAmount(answer.at) }));
      if (answer.by === 'unknown') {
        setWaiting({ symbol: held.symbol, kind, to: answer.at, from: order?.trigger?.price ?? null });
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

  const restsAt = ({ symbol, kind }: Waiting, price: string | null) =>
    openOrders?.some(
      (o) => o.symbol === symbol && o.reduceOnly && guardsNow(o) && o.trigger?.role === ROLE[kind] && samePrice(o.trigger.price, price),
    ) ?? false;
  useWhenSet(waiting && restsAt(waiting, waiting.to) ? waiting : null, (asked) => {
    const { symbol, kind, to, from } = asked;
    const note = heldNote(symbol, kind, to);
    setWaiting(null);
    setNote(from && restsAt(asked, from) ? { ...note, text: `${note.text} ${t('Old rests too', { price: displayAmount(from) })}` } : note);
  });
  useHeldExit(note?.held ?? null, openOrders, () => setNote(null));

  return { send, note, setNote, waiting };
}
