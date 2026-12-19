import { useState } from 'react';
import { observeResize } from '../../../../shared/outside';

export function levelsThatFit(room: number, filled: number, level: number, drawn: number): number | null {
  if (room <= 0 || level <= 0) return null;
  return Math.max(1, Math.floor((room - filled + level * drawn) / (level * 2)));
}

function measured(room: HTMLElement): number | null {
  const levels = room.querySelectorAll<HTMLElement>('tr[data-side]');
  const filled = [...room.children].reduce((sum, part) => sum + part.getBoundingClientRect().height, 0);
  return levelsThatFit(room.clientHeight, filled, levels[0]?.getBoundingClientRect().height ?? 0, levels.length);
}

export function useLevelsThatFit(): { fit: number | null; room: (el: HTMLElement | null) => (() => void) | undefined } {
  const [fit, setFit] = useState<number | null>(null);
  const [room] = useState(() => (el: HTMLElement | null) => {
    if (!el) return undefined;
    const read = () => setFit(measured(el));
    read();
    return observeResize([el, ...el.children], read);
  });
  return { fit, room };
}
