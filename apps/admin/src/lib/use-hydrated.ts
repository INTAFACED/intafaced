import { useSyncExternalStore } from 'react';

const noSubscribe = () => () => {};

/**
 * False in the served HTML and during hydration, true once React runs the page. A desk serves its controls disabled
 * until then (`<fieldset disabled={!hydrated}>`): a click on the served HTML before React attaches does nothing, and
 * text typed there is not in the forms' state (J-academy-14 #1, intafaced#9661; J-campaigns-17 #1, intafaced#10477).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}
