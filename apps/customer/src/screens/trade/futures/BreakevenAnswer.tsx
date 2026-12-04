import type { BreakevenNote } from './use-breakeven';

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
