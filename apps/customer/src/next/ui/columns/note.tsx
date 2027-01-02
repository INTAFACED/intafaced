/** The note on the page of one trade, on the Mac and on the phone alike: what it says, and the place to write it. */
import { useId, useState, type JSX } from 'react';
import type { MarketId, Position, Time } from '../../plug.ts';
import { NOTE_MAX, SETUP_MAX } from '../../base/trade-notes.ts';
import type { About } from '../../base/use-note.ts';
import { useNote } from '../../base/write-note.ts';
import { useEnded } from './again.ts';
import { usePlug } from './kit.tsx';
import './note.css';

/** While an order is written: it goes with the trade that is open there, else with the next one. A trade whose beginning nobody knows can't be told from that. */
export function OrderNote({ market, held }: { market: MarketId; held: Pick<Position, 'openedAt'> | null | undefined }): JSX.Element | null {
  const { mode } = usePlug();
  if (mode === 'watching' || (held && held.openedAt === null)) return null;
  return <TradeNote key={held?.openedAt} of={{ market, openedAt: held?.openedAt ?? null }} order />;
}
/** On the receipt of a close, while they still know why: of the one trade it ended, and nothing until the exchange lists that trade. */
export function EndNote({ market, closedAt }: { market: MarketId | null; closedAt: Time | null }): JSX.Element | null {
  const { mode } = usePlug(),
    ended = useEnded(market, closedAt);
  return ended && mode !== 'watching' ? <TradeNote key={ended.openedAt} of={ended} quiet /> : null;
}
export function TradeNote({
  of,
  order = false,
  quiet = order,
}: {
  of: About;
  /** Beside an order that is being written. */ order?: boolean;
  /** It says nothing until it can be used. */ quiet?: boolean;
}): JSX.Element | null {
  const note = useNote(usePlug(), of),
    [writes, write] = useState(false),
    id = useId(),
    has = !!note.saved;
  const save = (): void => void note.save().then((saved) => saved && write(false));
  if (!note.ready) return quiet ? null : <p className="n-none">Your notes are being read.</p>;
  if (!writes)
    return (
      <div className="n-note">
        {has ? (
          <>
            {note.saved!.setup ? <b>{note.saved!.setup}</b> : null}
            {note.saved!.words ? <p>{note.saved!.words}</p> : null}
          </>
        ) : null}
        <button type="button" className="n-press" onClick={() => write(true)}>
          {has ? (order ? 'Change the note' : 'Change') : of.openedAt === null ? 'Write why you take this trade' : 'Write why you took it'}
        </button>
      </div>
    );
  return (
    // Not a form: it also stands inside the one of an order, which would hear what is sent here.
    <div
      className="n-note"
      role="group"
      aria-label="Note"
      // Whoever goes on to the review has written it. Safari gives a press on a button to this box, so "Cancel" never counts as going on.
      tabIndex={-1}
      onBlur={(e) => {
        if (order && !e.currentTarget.contains(e.relatedTarget)) void note.save();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.stopPropagation();
        if (!(e.target instanceof HTMLInputElement) || e.nativeEvent.isComposing) return;
        e.preventDefault();
        save();
      }}
    >
      <label htmlFor={id}>Setup</label>
      <input
        id={id}
        autoFocus
        autoComplete="off"
        maxLength={SETUP_MAX}
        placeholder="Breakout, fade, news…"
        value={note.setup}
        onChange={(e) => note.change({ setup: e.target.value })}
      />
      {note.offers.length ? (
        <div className="n-offers" role="group" aria-label="Your setups">
          {note.offers.map((one) => (
            <button key={one} type="button" onClick={() => note.change({ setup: one })}>
              {one}
            </button>
          ))}
        </div>
      ) : null}
      <textarea
        aria-label="Why this trade"
        placeholder="Why this trade"
        rows={4}
        maxLength={NOTE_MAX}
        value={note.words}
        onChange={(e) => note.change({ words: e.target.value })}
      />
      {note.wrong ? (
        <p className="n-wrong" role="alert">
          {note.wrong}
          {note.other
            ? ` There it says: “${[note.other.setup, note.other.words].filter(Boolean).join(' · ')}”. Save again to put yours in its place.`
            : ''}
        </p>
      ) : null}
      <div className="n-foot">
        <button
          type="button"
          className="n-press"
          onClick={() => {
            note.drop();
            write(false);
          }}
        >
          Cancel
        </button>
        <button type="button" className="n-press n-save" disabled={!note.changed || note.busy} onClick={save}>
          {note.busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
