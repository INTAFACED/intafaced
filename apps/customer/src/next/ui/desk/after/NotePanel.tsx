/** Why a trade was taken, in the person's own words, and what they call that kind of trade. */
import { useRef } from 'react';
import { NOTE_MAX, SETUP_MAX } from '../../../base/trade-notes';
import type { About } from '../../../base/use-note';
import { useNote } from '../../../base/write-note';
import { usePlug } from '../core';
import { Window } from '../look';
import './note.css';

export function NotePanel({ about, title, close }: { about: About; title: string; close: () => void }) {
  const note = useNote(usePlug(), about),
    form = useRef<HTMLFormElement>(null),
    left = NOTE_MAX - note.words.length;
  // What was typed is kept, also by whoever only closes the window. Where that fails it stays open and says why.
  const done = () => void note.save().then((saved) => saved && close());
  return (
    <Window title={title} kind="noteWindow" typed busy={note.busy} close={done}>
      <form
        ref={form}
        className="noteForm"
        onSubmit={(e) => {
          e.preventDefault();
          done();
        }}
      >
        <div className="field noteSetup">
          <label htmlFor="noteSetup">Setup</label>
          <input
            id="noteSetup"
            data-start
            autoComplete="off"
            maxLength={SETUP_MAX}
            placeholder="Breakout, fade, news…"
            disabled={!note.ready}
            value={note.setup}
            onChange={(e) => note.change({ setup: e.target.value })}
          />
        </div>
        {!!note.offers.length && (
          <div className="noteOffers" role="group" aria-label="Your setups">
            {note.offers.map((one) => (
              <button key={one} type="button" onClick={() => note.change({ setup: one })}>
                {one}
              </button>
            ))}
          </div>
        )}
        <textarea
          aria-label="Why this trade"
          placeholder={note.ready ? 'Why this trade' : 'Reading your notes…'}
          rows={6}
          maxLength={NOTE_MAX}
          disabled={!note.ready}
          value={note.words}
          onChange={(e) => note.change({ words: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
            e.preventDefault();
            form.current?.requestSubmit();
          }}
        />
        {note.wrong && (
          <p className="warn" role="alert">
            {note.wrong}
            {note.other ? (
              <>
                {' '}
                There it says: “{[note.other.setup, note.other.words].filter(Boolean).join(' · ')}”. Save again to put yours in its place.
              </>
            ) : null}
          </p>
        )}
        <div className="noteFoot">
          {note.saved && !note.changed && (
            <button type="button" className="minor" onClick={() => note.change({ setup: '', words: '' })}>
              Clear
            </button>
          )}
          {(note.wrong || note.other) && (
            <button
              type="button"
              className="minor"
              onClick={() => {
                note.drop();
                close();
              }}
            >
              Don’t keep mine
            </button>
          )}
          {left < 200 && <small className="muted">{left} letters left</small>}
          <i className="grow" />
          <button type="submit" className="primary" disabled={!note.changed || note.busy}>
            {note.busy ? 'Saving…' : note.saved && !note.setup.trim() && !note.words.trim() ? 'Remove note' : 'Save'}
          </button>
        </div>
      </form>
    </Window>
  );
}
