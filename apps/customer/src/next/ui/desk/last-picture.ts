/**
 * The desk as it stands now, for the first moment of the next visit (`frame/last.ts`). It becomes a picture, so nothing in it can be pressed or read by the
 * app. What is about to be decided is never in it: while a review, a window or a question is open there is none, and the ticket has no figure.
 */
import { seen } from '../../base/rest';
import { photo } from '../../base/photo';
import { clockTime, dayDate } from '../../base/shared';
import { sign } from '../../frame/sign';
import type { Shown } from '../../frame/last';
import type { Drawn } from '../../enter/load';

/** These two are the ones of `frame/last.ts`. The page asks for that file alone, so nothing is shared with it, and the test holds them alike. */
export const OPEN =
  'dialog[open],[role=dialog]:not(dialog,[popover]),[role=alertdialog]:not(dialog,[popover]),[role=menu]:not([popover]),:popover-open';
export const waits = (box: Element): boolean =>
  !!box.querySelector('.pending[role=status]') ||
  [...box.querySelectorAll('.muted')].some((one) => one.textContent?.trimEnd().endsWith('…'));
// An order that is being written stands as lines on the chart too.
const BUSY = `${OPEN},.orderForm[data-open],.later.over,.workArea[data-shut],.waitReady,.stopResult,.boxBroken`,
  FLOATS = 'dialog,[popover],[role=tooltip],.notice,.foot .warn,script,style';

/** What a box is. Its name says only what it once came as: every box can be changed into another one. */
const takesOrders = (box: Element): boolean => !!box.querySelector('.ticket, .orderForm');
const draws = (box: Element): boolean => !!box.querySelector('.chart');
/** Everything on it is there and of now, and nobody is in the middle of something. */
export function stands(desk: HTMLElement): boolean {
  const boxes = [...desk.querySelectorAll<HTMLElement>('.box:not([hidden])')];
  return (
    boxes.length > 0 &&
    !desk.hasAttribute('data-asleep') &&
    !!desk.querySelector('.foot:not(.old, .waking)') &&
    !desk.querySelector(BUSY) &&
    !boxes.some(waits) &&
    boxes.filter(draws).every((one) => [...one.querySelectorAll<Drawn>('canvas')].some((c) => c.candles))
  );
}

/** Takes the words that are like this out of a copy, and leaves room as wide as they were, so that nothing moves up. */
export function blanked(copy: Element, like: RegExp): void {
  const words = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const one = words.currentNode;
    if (like.test(one.nodeValue ?? '')) one.nodeValue = one.nodeValue!.replace(/\S/g, '\u2007');
  }
}

/** How old figures look on the desk, and nothing that could be taken for one of now. */
export function asOld(copy: HTMLElement, at: number): void {
  for (const one of copy.querySelectorAll(FLOATS)) one.remove();
  copy.setAttribute('data-asleep', '');
  for (const one of copy.querySelectorAll('.ladder, .printsList')) one.classList.add('before');
  // What somebody typed was for then.
  for (const one of copy.querySelectorAll('input')) one.removeAttribute('value');
  for (const ticket of copy.querySelectorAll('.box')) {
    if (!takesOrders(ticket)) continue;
    blanked(ticket, /\d/);
    for (const one of ticket.querySelectorAll('[placeholder]')) one.removeAttribute('placeholder');
  }
  const foot = copy.querySelector('.foot'),
    said = foot?.querySelector('.sayAll');
  foot?.classList.add('waking');
  if (said) said.textContent = `${asOf(at)} · opening the desk…`;
}

/** How much is written where somebody sees it. A list goes on far below its edge, and those rows come late. */
export function wordsOf(box: Element): number {
  const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT),
    { top, bottom } = box.getBoundingClientRect();
  let n = 0;
  while (words.nextNode()) {
    const at = words.currentNode.parentElement!.getBoundingClientRect();
    if (at.height && at.top < bottom && at.bottom > top) n += words.currentNode.nodeValue!.length;
  }
  return n;
}
/** In shares of the window. */
export const share = (x: number, y: number, w: number, h: number): Shown['foot'] => [
  x / innerWidth,
  y / innerHeight,
  w / innerWidth,
  h / innerHeight,
];
export function placeOf(one: Element): Shown['foot'] {
  const { x, y, width, height } = one.getBoundingClientRect();
  return share(x, y, width, height);
}
/** What only opens something, and in which part of the page it stands. `frame/last.ts` finds the live one by it, and the test holds them alike. */
export const nameOf = (one: HTMLElement): string =>
  `${one.dataset['goes']} ${one.closest('[aria-label]:not([data-goes])')?.getAttribute('aria-label') ?? ''}`;
/** Everything that takes a press, and what lies over the page with room beside its buttons. */
const PRESSED = '[data-goes],button,a,input,select,textarea,[role=slider],.dock';
/** Where a press leads that only opens something, and where one begins that does more: that one is never carried over to the live page. */
export function pressesOf(room: HTMLElement): NonNullable<Shown['presses']> {
  return [...room.querySelectorAll<HTMLElement>(PRESSED)].flatMap((one) => {
    let { left, top, right, bottom } = one.getBoundingClientRect();
    const within = (by: { left: number; top: number; right: number; bottom: number }): void => {
      left = Math.max(left, by.left);
      top = Math.max(top, by.top);
      right = Math.min(right, by.right);
      bottom = Math.min(bottom, by.bottom);
    };
    within({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });
    // A row of a list that is pushed up lies under its edge.
    for (let up = one.parentElement; up && up !== room && right > left && bottom > top; up = up.parentElement)
      if (!/^(visible)?$/.test(getComputedStyle(up).overflow)) within(up.getBoundingClientRect());
    // The search's own field is the search.
    if (right - left < 1 || bottom - top < 1 || one.matches('label[data-goes] input')) return [];
    const [x, y, w, h] = share(left, top, right - left, bottom - top).map((n) => Math.round(n * 1e4) / 1e4) as [
      number,
      number,
      number,
      number,
    ];
    // What asks something of them isn't in the picture.
    return [one.dataset['goes'] && !one.closest('.needs.warm') ? [x, y, w, h, nameOf(one)] : [x, y, w, h]];
  });
}
export const asOf = (at: number): string => `As of ${dayDate(at)}, ${clockTime(at)}`;
export async function take(user: string | null, market: string): Promise<(Omit<Shown, 'in'> & { readonly picture: Blob }) | null> {
  const desk = document.querySelector<HTMLElement>('#root .summit');
  if (!desk?.offsetWidth || !seen(desk) || !stands(desk)) return null;
  const at = Date.now(),
    boxes = [...desk.querySelectorAll<HTMLElement>('.box:not([hidden])')]
      .filter((one) => !takesOrders(one))
      .map((one) => ({
        is: `.box:not([hidden])[data-box="${CSS.escape(one.dataset['box'] ?? '')}"]`,
        at: placeOf(one),
        words: wordsOf(one),
      })),
    foot = placeOf(desk.querySelector('.foot')!),
    presses = pressesOf(desk),
    is = sign(user);
  const picture = await photo(desk, (copy) => asOld(copy, at));
  // The desk went on being arranged meanwhile.
  return is === sign(user) ? { at, sign: is, market, boxes, foot, presses, picture } : null;
}
