import { useEffect } from 'react';
import { trackObscuringBars } from '@intafaced/ui/a11y';

export function useObscuringBars(): void {
  useEffect(() => trackObscuringBars(), []);
}
