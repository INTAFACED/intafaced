import { useState } from 'react';
import { SessionStartHere } from '../../venue/VenueSession';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput, Sheet } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { useSendReview } from '../../venue/use-send-review';
import { word } from '../../venue/VenueKit';
import { placesOf } from '../desk/text';
import { ExitLineReview, type ExitReview } from './ExitLineReview';
import { exitLinesCopy } from './exit-lines-copy';
import { useExitFacts, type ExitDraft } from './use-exit-facts';
import { OldExitKey, useOldExit, type MoveNote, type OldExit } from './use-old-exit';
import { exitMoved } from './accepted-moves';
import { useExitSigner } from './VenueProtect';
import { PracticeMark } from '../../../../shared/PracticeMark';
import { deskName } from '../../venue/desk-name';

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
  const { move: moveExit, halfNote, takeOff } = useOldExit(owner);
  const exitSigner = useExitSigner(owner);
  const facts = useExitFacts(owner, { tickSize: market?.tickSize, lotSize: market?.lotSize });
  const [price, setPrice] = useState(order.trigger.price);
  const [note, setNote] = useState<MoveNote | null>(null);
  const [moved, setMoved] = useState<{ from: string; to: string } | null>(null);
  const armedAt = moved?.from === order.trigger.price ? moved.to : order.trigger.price;
  const isStop = order.trigger.role !== 'take_profit';
  const kind = word(t, 'kind', order.trigger.role);

  const movedNote = (to: string): MoveNote => ({
    tone: 'good',
    text: t(isStop ? 'Stop moved' : 'Target moved', { price: displayAmount(to) }),
    code: null,
  });

  async function takeOldOff(old: OldExit) {
    const left = await takeOff(old);
    if (!left) setMoved({ from: order.trigger.price, to: old.to });
    setNote(left ?? movedNote(old.to));
    onDone();
  }

  async function send({ to, order: reviewed }: ExitReview) {
    const old: OldExit = {
      symbol: order.symbol,
      role: isStop ? 'stop_loss' : 'take_profit',
      id: order.venueClientOrderId!,
      from: armedAt,
      to,
    };
    try {
      const chosen = exitSigner();
      if ('refusal' in chosen) return setNote({ tone: 'bad', text: chosen.refusal.message, code: chosen.refusal.code });
      const answer = await moveExit(
        { owner, symbol: order.symbol, venueClientOrderId: order.venueClientOrderId!, triggerPrice: to, signer: chosen.signer },
        old,
        setNote,
      );
      if (answer.ok) setMoved({ from: order.trigger.price, to });
      if (answer.ok && reviewed?.trigger) exitMoved(order.venueClientOrderId!, reviewed.trigger.price, to);
      setNote(
        answer.ok
          ? movedNote(to)
          : answer.by === 'unfinished'
            ? { tone: 'bad', text: t('No answer'), code: null }
            : answer.by === 'both' || answer.by === 'old'
              ? halfNote(answer, old)
              : answer.by === 'unknown'
                ? { tone: 'bad', text: t('Move unknown', { kind, price: displayAmount(answer.at) }), code: null }
                : {
                    tone: 'bad',
                    text: t(answer.by === 'door' ? 'Not moved' : 'Venue refused move', { detail: answer.message }),
                    code: answer.code,
                  },
      );
    } catch {
      setNote({ tone: 'bad', text: t('No answer'), code: null });
    } finally {
      onDone();
    }
  }

  const review = useSendReview<ExitDraft, ExitReview>({
    scope: `${owner}:${order.venueClientOrderId ?? ''}`,
    read: facts.read,
    check: facts.check,
    send,
    noAnswer: t('Line not read'),
  });
  const busy = review.stage !== 'idle';

  const move = () => {
    if (busy) return;
    setNote(null);
    if (!market) return setNote({ tone: 'bad', text: t('Trigger market unread', { symbol: deskName(order.symbol) }), code: null });
    void review.open({
      symbol: order.symbol,
      kind: isStop ? 'stop' : 'target',
      to: price.trim(),
      venueClientOrderId: order.venueClientOrderId,
    });
  };

  if (review.shown && market) return <ExitLineReview owner={owner} review={review} shown={review.shown} market={market} figures={null} />;
  const problem: MoveNote | null = review.problem ? { tone: 'bad', text: review.problem, code: null } : null;
  const said = note ?? problem;
  return (
    <Sheet
      open
      role="alertdialog"
      title={t('Edit trigger title', { kind, symbol: deskName(order.symbol) })}
      mark={<PracticeMark />}
      description={t('Edit trigger intro', {
        kind,
        price: displayAmount(armedAt),
        source: word(t, 'judged', order.trigger.source),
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
          <Button tone="primary" disabled={busy || price.trim() === ''} onClick={move}>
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
      {said ? (
        <p
          className={said.tone === 'good' ? 'lt-note lt-note-good' : 'lt-note lt-note-bad'}
          role={said.tone === 'good' ? 'status' : 'alert'}
          data-testid="trigger-edit-note"
          data-code={said.code ?? ''}
        >
          {said.text}
          {said.old ? <OldExitKey old={said.old} takeOff={takeOldOff} /> : null}
        </p>
      ) : null}
      <SessionStartHere code={said?.code ?? undefined} />
    </Sheet>
  );
}
