import { useState } from 'react';
import type { VenueOrder } from '../../venue-api';
import { SESSION_NEEDED } from '../../venue/VenueKit';
import { SessionFirstSheet, useSessionFirst } from '../../venue/VenueSession';
import type { BreakevenNote } from './use-breakeven';
import { useHeldExit } from './use-held-exit';

export function BreakevenAnswer({
  note,
  openOrders,
  again,
}: {
  note: BreakevenNote | null;
  openOrders: readonly VenueOrder[] | null;
  again: () => void;
}) {
  const [gone, setGone] = useState<BreakevenNote | null>(null);
  const [asks, setAsks] = useState<BreakevenNote | null>(null);
  const sessionFirst = useSessionFirst();
  const rests = useHeldExit(note?.held ?? null, openOrders, () => setGone(note));
  if (note?.code === SESSION_NEEDED && sessionFirst && asks !== note) setAsks(note);
  if (!note || note === gone) return null;
  if (note === asks) return <SessionFirstSheet onLive={again} onClose={() => setGone(note)} />;
  const { tone, text } = rests && note.onceHeld ? { tone: 'good', text: note.onceHeld } : note;
  return (
    <p
      className={tone === 'good' ? 'lt-note lt-note-good' : 'lt-note lt-note-bad'}
      role="status"
      data-testid="breakeven-note"
      data-tone={tone}
      data-code={note.code ?? undefined}
    >
      {text}
    </p>
  );
}
