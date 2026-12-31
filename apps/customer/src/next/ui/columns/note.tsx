/** The note on the page of one trade, on the Mac and on the phone alike: what it says, and the place to write it. */
import { useId, useState, type JSX } from 'react';
import { NOTE_MAX, SETUP_MAX } from '../../base/trade-notes.ts';
import { useNote, type About } from '../../base/use-note.ts';
import { usePlug } from './kit.tsx';
import './note.css';

export function TradeNote({ of }: { of: About }): JSX.Element | null {
  const note = useNote(usePlug(), of),
    [writes, write] = useState(false),
    id = useId(),
    has = !!note.saved;
  if (!note.ready) return <p className="n-none">Your notes are being read.</p>;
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
          {has ? 'Change' : 'Write why you took it'}
        </button>
      </div>
    );
  return (
    <form
      className="n-note"
      onSubmit={(e) => {
        e.preventDefault();
        void note.save().then((saved) => saved && write(false));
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
        <button type="submit" className="n-press n-save" disabled={!note.changed || note.busy}>
          {note.busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
