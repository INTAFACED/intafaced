/** The note of a trade where that trade stands: its setup, else how it begins, else the way to write one. What it opens is `NotePanel.tsx`. */
import { useState } from 'react';
import type { MarketId, Side, Time } from '../../../plug';
import { noteOf, useNoted, type About } from '../../../base/use-note';
import { later } from '../../columns/later.tsx';
import { base, usePlug } from '../core';
import { Icon } from '../look';

const Panel = later<{ about: About; title: string; close: () => void }>(
  () => import('./NotePanel').then((m) => m.NotePanel),
  (p) => p.close,
);
/** `icon`: in a row of small buttons. There the setup stands, or a mark, and the words are its title. */
export function Note({ of, icon }: { of: { market: MarketId; side: Side; openedAt: Time | null }; icon?: boolean }) {
  const p = usePlug(),
    [open, set] = useState(false),
    note = noteOf(useNoted(p), of),
    says = note ? [note.setup, note.words].filter(Boolean).join(' · ') : '',
    name = `${base(of.market)} ${of.side}`;
  // Without its beginning it can't be told from the next trade there.
  if (!p.notes || of.openedAt === null) return null;
  return (
    <>
      <button
        type="button"
        className={icon ? 'noteIcon' : 'pictureWord noteWord'}
        data-has={!!note || undefined}
        title={says || 'Write why you took this trade'}
        aria-label={note ? `Note, ${name}: ${says}` : `Add a note, ${name}`}
        onPointerEnter={Panel.near}
        onFocus={Panel.near}
        onClick={(e) => {
          e.stopPropagation();
          set(true);
        }}
      >
        {icon ? (
          note?.setup ? (
            <b>{note.setup}</b>
          ) : (
            <Icon name="list" size={12} />
          )
        ) : note ? (
          <NoteSays setup={note.setup} words={note.words} />
        ) : (
          'Note'
        )}
      </button>
      {open && <Panel about={of} title={`Note · ${name}`} close={() => set(false)} />}
    </>
  );
}
const NoteSays = ({ setup, words }: { setup: string | null; words: string }) => (
  <>
    {setup && <b>{setup}</b>}
    {words && <span>{words}</span>}
  </>
);
