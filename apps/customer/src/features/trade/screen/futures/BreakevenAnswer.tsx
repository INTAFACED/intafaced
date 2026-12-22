import { useState } from 'react';
import type { VenueOrder } from '../../venue-api';
import type { BreakevenNote } from './use-breakeven';
import { useHeldExit } from './use-held-exit';

export function BreakevenAnswer({ note, openOrders }: { note: BreakevenNote | null; openOrders: readonly VenueOrder[] | null }) {
  const [gone, setGone] = useState<BreakevenNote | null>(null);
  useHeldExit(note?.held ?? null, openOrders, () => setGone(note));
  if (!note || note === gone) return null;
  return (
    <p
      className={note.tone === 'good' ? 'lt-note lt-note-good' : 'lt-note lt-note-bad'}
      role="status"
      data-testid="breakeven-note"
      data-tone={note.tone}
      data-code={note.code ?? undefined}
    >
      {note.text}
    </p>
  );
}
