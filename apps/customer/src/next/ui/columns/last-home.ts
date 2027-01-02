/**
 * Home as it stands now, on a computer and on the phone, for the first moment of the next visit: what `ui/desk/last-picture.ts` is for the desk, by the same
 * rules. Its glass is drawn by the graphics chip, and no copy of the page has that, so in the picture it is flat, as in a browser that can't draw it.
 */
import { photo } from '../../base/photo';
import { FLAT } from '../../frame/flat';
import type { Card, Shown } from '../../frame/last';
import { size } from '../../frame/sign';
import { asOf, blanked, OPEN, placeOf, pressesOf, share, wordsOf } from '../desk/last-picture';

/** These two are the ones of `frame/last.ts`, which the page asks for alone. The test holds them alike. */
export function reads(box: Element): boolean {
  const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const one = words.currentNode.parentElement!;
    if (/(^|\D)…\s*$/.test(words.currentNode.nodeValue!) && one.offsetWidth && one.getBoundingClientRect().top < innerHeight) return true;
  }
  return false;
}
export const inksOf = (box: Element): number =>
  [...box.querySelectorAll<HTMLElement>('canvas[width]:not(.pool)')].filter(
    (one) => one.offsetWidth && one.getBoundingClientRect().top < innerHeight,
  ).length;
const FLOATS = 'dialog,[popover],[role=tooltip],script,style';
/** Where money goes to or comes from, and a person's letters: nobody needs them for the first moment. */
const PRIVATE = /0x[\da-f]{3}|@/i;
const roomNow = (): HTMLElement | null => document.querySelector('#root .glass, #root .ph');

/** Everything on it is there and of now, it is their own, and nobody is in the middle of something. */
export function stands(room: HTMLElement): boolean {
  const home = room.querySelector<HTMLElement>('.home');
  return (
    !!home?.offsetWidth &&
    // A page over it, or a question that is being answered.
    !room.matches('.staged, .asks') &&
    !!room.querySelector('.who > .live, .feed.live') &&
    !home.matches('.ft-reading, [data-projecting]') &&
    !room.querySelector(`${OPEN}, [inert], [data-shut]`) &&
    ![...room.querySelectorAll<HTMLInputElement>('input, textarea')].some((one) => one.value) &&
    !reads(home)
  );
}
/** Nothing that floats or asks, nothing private that isn't a figure, and in place of "Live" the time it is from. */
export function asOld(copy: HTMLElement, at: number): void {
  for (const one of copy.querySelectorAll(FLOATS)) one.remove();
  // The other rooms lie there too, unseen.
  for (const one of copy.querySelectorAll('main')) if (!one.querySelector('.home')) one.remove();
  const page = copy.querySelector('.page');
  page?.classList.add('bare');
  for (const one of page?.querySelectorAll(':scope > :not(.home)') ?? []) one.remove();
  blanked(copy, PRIVATE);
  // Without a name it says "Your account".
  for (const one of copy.querySelectorAll('.me')) if (one.textContent !== 'Your account') blanked(one, /\S/);
  // What asks something of them, from the app or from somebody else, may have an answer by now.
  for (const one of copy.querySelectorAll<HTMLElement>('.needs.warm > *')) one.style.visibility = 'hidden';
  const said = copy.querySelector('.who > .live, .feed.live');
  said?.classList.remove('live');
  if (said?.lastChild) said.lastChild.nodeValue = asOf(at);
}
/** Where it says so, with as much room beside it as the time needs. On the phone that is all of its head, or the live glass would lie beside it. */
function says(room: HTMLElement): Shown['foot'] {
  const box = (one: string): DOMRect => room.querySelector(one)!.getBoundingClientRect();
  if (room.matches('.ph')) return share(0, 0, innerWidth, box('.top').bottom);
  const { right } = box('.bar .palette');
  return share(right, 0, box('.who > .live').right - right, box('.bar').bottom);
}
export function parts(room: HTMLElement): Shown['boxes'] {
  const home = room.querySelector<HTMLElement>('.home')!;
  if (room.matches('.ph')) {
    // One page that is pushed: what lies between its head and the dock. Its cards come one after the other and move each other down, so each is seen by
    // itself only where it stood, and otherwise all of them together. The strips lie edge to edge: between two cards nothing of the page behind shows.
    const { bottom } = room.querySelector('.top')!.getBoundingClientRect(),
      { top } = room.querySelector('.dock')!.getBoundingClientRect();
    let from = bottom;
    const cards = [...home.children].flatMap((one, i): Card[] => {
      const stood = one.getBoundingClientRect(),
        to = Math.min(stood.bottom, top);
      if (one.matches('.top, .home-end') || !(one as HTMLElement).offsetWidth || stood.top >= top || to <= from) return [];
      const at = share(0, from, innerWidth, to - from);
      from = to;
      return [{ is: `.home > :nth-child(${i + 1})`, at, stood: placeOf(one), words: wordsOf(one), inks: inksOf(one) }];
    });
    return [
      {
        is: '.home',
        at: share(0, bottom, innerWidth, top - bottom),
        words: home.textContent!.length,
        inks: inksOf(home),
        long: true,
        cards,
      },
    ];
  }
  return ['.hero', '.aside', '.mid', '.own'].flatMap((name) => {
    const one = home.querySelector<HTMLElement>(`:scope > ${name}`);
    return one?.offsetWidth ? [{ is: `.home > ${name}`, at: placeOf(one), words: wordsOf(one), inks: inksOf(one) }] : [];
  });
}
/** `now`: the figures stand for this moment, and not for one that somebody points at. */
export async function take(now: () => boolean): Promise<(Omit<Shown, 'in'> & { readonly picture: Blob }) | null> {
  const room = roomNow();
  if (!room || !now() || !stands(room)) return null;
  const phone = room.matches('.ph');
  // It opens at its head.
  if (phone && room.querySelector('.room')?.scrollTop) return null;
  const at = Date.now(),
    sign = (): string => `${phone ? 'phone' : 'home'} ${size()}`,
    is = { at, sign: sign(), boxes: parts(room), foot: says(room), presses: pressesOf(room) },
    picture = await photo(room, (copy) => asOld(copy, at), FLAT);
  return is.sign === sign() ? { ...is, picture } : null;
}
