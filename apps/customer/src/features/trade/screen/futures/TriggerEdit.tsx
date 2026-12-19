import { useRef, useState } from 'react';
import { SessionStartHere } from '../../venue/VenueSession';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput, Sheet } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { word } from '../../venue/VenueKit';
import { placesOf } from '../desk/text';
import { exitLinesCopy } from './exit-lines-copy';
import { useMoveTrigger } from './use-move-trigger';
import { useExitSigner } from './VenueProtect';

type Note = { tone: 'good' | 'bad'; text: string; code: string | null };

export function TriggerEdit({
  order,
  market,
  owner,
  onDone,
  onClose,
}: {
  order: VenueOrder & { trigger: NonNullable<VenueOrder['trigger']> };
  market: VenueMarket | null;
  owner: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t } = exitLinesCopy.useCopy();
  const moveTrigger = useMoveTrigger(owner);
  const exitSigner = useExitSigner(owner);
  const [price, setPrice] = useState(order.trigger.price);
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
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
      const moved = await moveTrigger({
        owner,
        symbol: order.symbol,
        venueClientOrderId: order.venueClientOrderId!,
        triggerPrice: to,
        signer: chosen.signer,
      });
      setNote(
        moved.ok
          ? { tone: 'good', text: t(isStop ? 'Stop moved' : 'Target moved', { price: displayAmount(to) }), code: null }
          : moved.by === 'unfinished'
            ? { tone: 'bad', text: t('No answer'), code: null }
            : moved.by === 'both'
              ? {
                  tone: 'bad',
                  text: t('Both rest', {
                    kind,
                    price: displayAmount(to),
                    from: displayAmount(order.trigger.price),
                    detail: moved.message,
                  }),
                  code: moved.code,
                }
              : moved.by === 'unknown'
                ? { tone: 'bad', text: t('Move unknown', { kind, price: displayAmount(moved.at) }), code: null }
                : {
                    tone: 'bad',
                    text: t(moved.by === 'door' ? 'Not moved' : 'Venue refused move', { detail: moved.message }),
                    code: moved.code,
                  },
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
          <Button tone="primary" disabled={busy || price.trim() === ''} onClick={() => void move()}>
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
      <SessionStartHere code={note?.code ?? undefined} />
    </Sheet>
  );
}
