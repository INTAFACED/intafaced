/**
 * Home as it stands now, on a computer and on the phone, for the first moment of the next visit: what `ui/desk/last-picture.ts` is for the desk, by the same
 * rules. Its glass is drawn by the graphics chip, and no copy of the page has that, so in the picture it is flat, as in a browser that can't draw it.
 */
import { photo } from '../../base/photo';
import { size } from '../../frame/sign';
import type { Shown } from '../../frame/last';
import { asOf, OPEN, placeOf, share, wordsOf } from '../desk/last-picture';

const FLAT = `
.glass { background: rgb(var(--g0)); }
.glass .pane, .ph .page.bare .pane { background: rgb(var(--g1)); box-shadow: inset 0 1px rgba(var(--t1), .19), inset 0 0 0 1px rgba(var(--t1), .06); }
.ph .page.bare { background: rgb(var(--g0)); }`;
const FLOATS = 'dialog,[popover],[role=tooltip],script,style';
const roomNow = (): HTMLElement | null => document.querySelector('#root .glass, #root .ph');

/** Somebody would read there that something is still on its way. */
function reads(home: Element): boolean {
  const words = document.createTreeWalker(home, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) if (/…\s*$/.test(words.currentNode.nodeValue ?? '') && words.currentNode.parentElement!.offsetWidth) return true;
  return false;
}
/** Everything on it is there and of now, it is their own, and nobody is in the middle of something. */
export function stands(room: HTMLElement): boolean {
  const home = room.querySelector<HTMLElement>('.home');
  return (
    !!home?.offsetWidth &&
    // A page over it, or a question that is being answered.
    !room.matches('.staged, .asks') &&
    !!room.querySelector('.who > .live, .feed.live') &&
    !home.matches('.ft-reading, [data-projecting]') &&
    !room.querySelector(`${OPEN}, [inert]`) &&
    !reads(home)
  );
}
/** Nothing that floats, nothing that somebody typed, and in place of "Live" the time it is from. */
export function asOld(copy: HTMLElement, at: number): void {
  for (const one of copy.querySelectorAll(FLOATS)) one.remove();
  for (const one of copy.querySelectorAll('input, textarea')) one.removeAttribute('value');
  for (const one of copy.querySelectorAll('textarea')) one.textContent = '';
  const page = copy.querySelector('.page');
  page?.classList.add('bare');
  // The other rooms lie there too, unseen.
  if (page) for (const one of [...page.children]) if (!one.matches('.home')) one.remove();
  const said = copy.querySelector('.who > .live, .feed.live');
  said?.classList.remove('live');
  if (said?.lastChild) said.lastChild.nodeValue = asOf(at);
}
/** Where it says so, with as much room beside it as the time needs. */
function says(room: HTMLElement): Shown['foot'] {
  const box = (one: string): DOMRect => room.querySelector(one)!.getBoundingClientRect();
  if (room.matches('.ph')) {
    const { left } = box('.feed');
    return share(left, 0, box('.top > :last-child').left - left, box('.top').bottom);
  }
  const { right } = box('.bar .palette');
  return share(right, 0, box('.who > .live').right - right, box('.bar').bottom);
}
function parts(room: HTMLElement): Shown['boxes'] {
  const home = room.querySelector<HTMLElement>('.home')!;
  if (room.matches('.ph')) {
    // One page that is pushed: what lies between its head and the dock. Its parts come one after the other and move each other down.
    const { bottom } = room.querySelector('.top')!.getBoundingClientRect(),
      { top } = room.querySelector('.dock')!.getBoundingClientRect();
    return [{ is: '.home', at: share(0, bottom, innerWidth, top - bottom), words: home.textContent!.length, long: true }];
  }
  return ['.hero', '.aside', '.mid', '.own'].flatMap((name) => {
    const one = home.querySelector<HTMLElement>(`:scope > ${name}`);
    return one?.offsetWidth ? [{ is: `.home > ${name}`, at: placeOf(one), words: wordsOf(one) }] : [];
  });
}
export async function take(): Promise<(Omit<Shown, 'in'> & { readonly picture: Blob }) | null> {
  const room = roomNow();
  if (!room || !stands(room)) return null;
  const phone = room.matches('.ph'),
    // It opens at its head.
    pushed = phone && !!room.querySelector('.room')?.scrollTop;
  if (pushed) return null;
  const at = Date.now(),
    sign = (): string => `${phone ? 'phone' : 'home'} ${size()}`,
    now = { at, sign: sign(), boxes: parts(room), foot: says(room) },
    picture = await photo(room, (copy) => asOld(copy, at), FLAT);
  return now.sign === sign() ? { ...now, picture } : null;
}
