import { useEffect } from 'react';
import { trackObscuringBars } from '@intafaced/ui/a11y';

/** Measures the fixed bars (`data-obscures`) into the root's scroll padding while the part is mounted, and takes it off after. */
export function useObscuringBars(): void {
  useEffect(() => trackObscuringBars(), []);
}
