/** From somebody else's ten minutes to their own trades: where Home reads a public address, or borrows an account. The hand is already in the field. */
import { seen } from '../../base/rest';
import { flushSync } from 'react-dom';
import { firstLook } from '../../base/first-look';
import type { Plug } from '../../plug';

const FIELD = '.ft-input input';
/** The field somebody can see, taken. */
export function takeField(phone: boolean, behavior: ScrollBehavior = 'auto'): boolean {
  const field = [...document.querySelectorAll<HTMLInputElement>(FIELD)].find(seen);
  // On a phone the keyboard takes the lower half: the question, the field and the way to a borrowed account stand above it.
  if (phone) (field?.closest('.pane') ?? field)?.scrollIntoView({ block: 'start', behavior });
  field?.focus({ preventScroll: true });
  return !!field;
}
export function toOwnTrades(plug: Plug, back: () => void, phone: boolean): void {
  const who = plug.who.read(),
    now = plug.copy?.now.read();
  // The account a visitor borrowed goes, so that the field for their own stands there again.
  if (who.is === 'known' && who.value.as === 'visitor' && now?.is === 'known' && now.value.at === 'read') void plug.copy?.clear();
  const home = (): void => (plug.copy ? firstLook(plug.copy, back) : back());
  let tries = 0;
  const again = (): void => {
    if (!takeField(phone) && tries++ < 180) requestAnimationFrame(again);
  };
  if (!phone) {
    home();
    requestAnimationFrame(again);
    return;
  }
  // A phone brings up its keyboard only for a field that is taken in the press itself.
  flushSync(home);
  again();
}
