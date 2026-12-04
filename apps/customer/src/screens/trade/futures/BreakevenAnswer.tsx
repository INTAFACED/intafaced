import type { BreakevenNote } from './use-breakeven';

/** What a press of Breakeven came to, drawn where it was pressed: the position's row, or the chart. */
export function BreakevenAnswer({ note }: { note: BreakevenNote | null }) {
  if (!note) return null;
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
