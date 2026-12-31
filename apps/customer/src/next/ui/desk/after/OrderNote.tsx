/** Why this order: written while it is, on the ticket's line of switches. It goes with the trade that is open there, else with the next one. */
import { useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Market } from '../../../plug';
import { noteOf, useNoted, type About } from '../../../base/use-note';
import { later } from '../../columns/later.tsx';
import { usePlug, usePosition } from '../core';

const Panel = later<{ about: About; title: string; close: () => void }>(
  () => import('./NotePanel').then((m) => m.NotePanel),
  (p) => p.close,
);
/** The ticket is a form of its own: what is sent, typed or pressed in the note's window never reaches it. */
const stays = (e: SyntheticEvent) => e.stopPropagation();
export function OrderNote({ m }: { m: Market }) {
  const p = usePlug(),
    pos = usePosition(m.id),
    noted = useNoted(p),
    [under, open] = useState<{ about: About; root: Element } | null>(null),
    about = { market: m.id, openedAt: pos ? pos.openedAt : null },
    note = noteOf(noted, about),
    says = note ? [note.setup, note.words].filter(Boolean).join(' · ') : '';
  // A trade whose beginning nobody knows can't be told from the next one.
  if (!noted || p.mode === 'watching' || p.replayUntil !== undefined || (pos && pos.openedAt === null)) return null;
  return (
    <>
      <button
        type="button"
        className="orderNote"
        title={says || (pos ? 'Write why you took this trade' : 'Write why you take this trade')}
        aria-label={note ? 'Note: ' + says : 'Add a note'}
        onPointerEnter={Panel.near}
        onFocus={Panel.near}
        onClick={(e) => open({ about, root: e.currentTarget.closest('.summit') ?? document.body })}
      >
        {note ? note.setup || 'Note' : '+ Note'}
      </button>
      {under &&
        createPortal(
          <div className="orderNoteWindow" onSubmit={stays} onKeyDown={stays} onChange={stays} onFocus={stays} onClick={stays}>
            <Panel
              about={under.about}
              title={`Note · ${m.base}` + (under.about.openedAt === null ? ', your next trade' : '')}
              close={() => open(null)}
            />
          </div>,
          under.root,
        )}
    </>
  );
}
