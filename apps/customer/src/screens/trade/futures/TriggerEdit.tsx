import { useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput, Sheet } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../shared/money';
import type { VenueMarket, VenueOrder, VenueUp } from '../../../features/trade/venue-api';
import { outcomeText, useVenueApi, useWhenConnected, word } from '../../../features/trade/venue/VenueKit';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { placesOf } from '../desk/text';
import { exitLinesCopy } from './exit-lines-copy';
import { refusalOf, useExitSigner, useSignPrepared } from './VenueProtect';

type Note = { tone: 'good' | 'bad'; text: string; code: string | null };

/**
 * Edit, on a stop or target resting on the venue as its trigger order (J-derivatives-03 #1): the one change is its
 * trigger, moved by the venue's own trigger move (the same action a dragged chart line sends), so it stays a reduce-only
 * trigger order. Never a cancel-and-replace with a plain order: a long's stop replaced by a sell limit below the mark
 * would fill at once and close the position.
 */
export function TriggerEdit({
  order,
  market,
  status,
  owner,
  onDone,
  onClose,
}: {
  order: VenueOrder & { trigger: NonNullable<VenueOrder['trigger']> };
  /** The order's own contract, for its tick; null when the desk doesn't list it. */
  market: VenueMarket | null;
  status: VenueUp;
  owner: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const [price, setPrice] = useState(order.trigger.price);
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const movesInPlace = status.movesTriggersInPlace === true;
  const isStop = order.trigger.role !== 'take_profit';
  const kind = word(t, 'kind', order.trigger.role);

  const move = async () => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setNote(null);
    const to = price.trim();
    try {
      const chosen = exitSigner();
      if ('refusal' in chosen) return setNote({ tone: 'bad', text: chosen.refusal.message, code: chosen.refusal.code });
      const asked = await connected(() =>
        venue.moveTrigger({
          owner,
          symbol: order.symbol,
          venueClientOrderId: order.venueClientOrderId!,
          triggerPrice: to,
          signer: chosen.signer,
        }),
      );
      if (!asked.ok) return setNote({ tone: 'bad', text: t('Not moved', { detail: asked.message }), code: asked.code ?? null });
      const refused = refusalOf(await sign(asked.data), (r) => outcomeText(v, r));
      setNote(
        refused
          ? { tone: 'bad', text: t('Venue refused move', { detail: refused.message }), code: refused.code }
          : { tone: 'good', text: t(isStop ? 'Stop moved' : 'Target moved', { price: displayAmount(to) }), code: null },
      );
    } catch {
      setNote({ tone: 'bad', text: t('No answer'), code: null });
    } finally {
      working.current = false;
      setBusy(false);
      onDone();
    }
  };

  return (
    <Sheet
      open
      role="alertdialog"
      title={t('Edit trigger title', { kind, symbol: order.symbol })}
      description={t('Edit trigger intro', {
        kind,
        price: displayAmount(order.trigger.price),
        source: word(t, 'judged', order.trigger.source),
        id: order.venueClientOrderId ?? '',
      })}
      testId="trigger-edit"
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button tone="secondary" disabled={busy} onClick={onClose}>
            {t('Close')}
          </Button>
          <Button tone="primary" disabled={busy || !movesInPlace || price.trim() === ''} onClick={() => void move()}>
            {t('Move trigger')}
          </Button>
        </>
      }
    >
      <DecimalInput
        placeholder="0"
        label={t('Trigger price')}
        value={price}
        onValueChange={(next) => {
          setPrice(next);
          setNote(null);
        }}
        precision={placesOf(market?.tickSize ?? order.trigger.price)}
        aria-label={t('Trigger price')}
      />
      {movesInPlace ? null : <p className="lt-note">{t('Lines fixed')}</p>}
      {note ? (
        <p
          className={note.tone === 'good' ? 'lt-note lt-note-good' : 'lt-note lt-note-bad'}
          role={note.tone === 'good' ? 'status' : 'alert'}
          data-testid="trigger-edit-note"
          data-code={note.code ?? ''}
        >
          {note.text}
        </p>
      ) : null}
    </Sheet>
  );
}
