/** What is drawn on a market, by everybody's charts of it and in every tab of this browser. The desk and the phone keep it on the same shelf. */
import { useEffect, useMemo } from 'react';
import { useLive } from '../../../base/use-live.ts';
import type { Live } from '../../../plug.ts';
import { NONE, openKept, together, type Drawings, type Shelf } from './drawings.ts';

export function useDrawn(shelf: Live<Drawings> & Shelf) {
  const kept = useLive(shelf),
    drawings = openKept('value' in kept ? kept.value : NONE).list,
    { latest, keep } = useMemo(() => together(shelf), [shelf]);
  useEffect(() => {
    latest();
    window.addEventListener('storage', latest);
    return () => window.removeEventListener('storage', latest);
  }, [latest]);
  return { drawings, latest, keep };
}
