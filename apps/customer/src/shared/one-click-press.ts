import { useEventListener } from './outside';

const PRESSED = 'one-click-pressed';
const presses = new EventTarget();

/** Presses the one-click switch that stands on the open desk, as its own button does. */
export const pressOneClick = () => void presses.dispatchEvent(new Event(PRESSED));
export const useOneClickPressed = (press: () => void) => useEventListener(presses, PRESSED, press);
