/**
 * A freeze signed this device out. The page then starts again at the door, so that nothing of theirs is left on it, and the door says why. That it was a
 * freeze is all that is written down, for this tab and until it has been said once.
 */
const HERE = 'intafaced.ended-by-freeze';
export function tellAtTheDoor(): void {
  try {
    sessionStorage.setItem(HERE, '1');
  } catch {
    // Then the door only asks them to sign in.
  }
}
/** Whether the door has it to say. Asking takes it. */
export function toldAtTheDoor(): boolean {
  try {
    const is = sessionStorage.getItem(HERE) !== null;
    sessionStorage.removeItem(HERE);
    return is;
  } catch {
    return false;
  }
}
