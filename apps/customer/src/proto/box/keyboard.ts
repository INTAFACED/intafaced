type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'getModifierState'>;

const PLACES: Record<string, string> = { Comma: ',', BracketLeft: '[', BracketRight: ']', Period: '.', Slash: '/' };

export function charOf(e: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (e.key.length === 1 && e.key > ' ' && e.key <= '~') return e.key.toLowerCase();
  if (e.key.length > 1 && e.key !== 'Dead') return '';
  return /^Key([A-Z])$/.exec(e.code)?.[1]?.toLowerCase() ?? PLACES[e.code] ?? '';
}

export function digitOf(e: Pick<KeyboardEvent, 'key' | 'code'>): number | null {
  const row = /^Digit(\d)$/.exec(e.code)?.[1];
  if (row) return Number(row);
  return /^\d$/.test(e.key) ? Number(e.key) : null;
}

export type Held = 'none' | 'mod' | 'mod+shift' | 'mod+alt' | 'ctrl+shift' | 'alt' | 'other';
export function heldOf(e: Pressed): Held {
  const alt = e.altKey;
  if (alt && e.ctrlKey && e.getModifierState?.('AltGraph')) return 'other';
  if (e.metaKey && e.ctrlKey) return 'other';
  const mod = e.metaKey || e.ctrlKey;
  if (mod && alt) return e.shiftKey ? 'other' : 'mod+alt';
  if (mod && e.shiftKey) return e.ctrlKey ? 'ctrl+shift' : 'mod+shift';
  if (mod) return 'mod';
  if (alt) return e.shiftKey ? 'other' : 'alt';
  return e.shiftKey ? 'other' : 'none';
}
