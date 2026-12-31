import { useEffect, useEffectEvent } from 'react';
import { SENT } from '../base/felt-here.ts';

/** So long "Sent. Keep trading." stands in Search. Then they are where they were, without a press. */
const READ_MS = 1_400;
export function useSaid(hint: string | null | undefined, leave: () => void): void {
  const over = useEffectEvent(leave);
  useEffect(() => {
    if (hint !== SENT) return;
    const t = setTimeout(over, READ_MS);
    return () => clearTimeout(t);
  }, [hint]);
}
