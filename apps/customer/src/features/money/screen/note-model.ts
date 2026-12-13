export const NOTE_MAX = 500;

export type NoteProblem = 'empty' | 'tooLong' | 'control' | 'unchanged';

export function noteProblem(text: string, saved: string | undefined): NoteProblem | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return 'empty';
  if (/[\u0000-\u001F]/.test(trimmed)) return 'control';
  if (trimmed.length > NOTE_MAX) return 'tooLong';
  if (trimmed === saved) return 'unchanged';
  return null;
}
