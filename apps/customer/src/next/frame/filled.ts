/** What the picture of a desk is taken by, and goes by: whether the boxes have their figures, and whether something of its own lies over them. */

/** The desk's little menus always lie in it, closed. Only an open one counts. */
export const OPEN =
  'dialog[open],[role=dialog]:not(dialog,[popover]),[role=alertdialog]:not(dialog,[popover]),[role=menu]:not([popover]),:popover-open';
/** Something in this box is still being read: all of it, or one figure ("Reading…"). */
export const waits = (box: Element): boolean =>
  !!box.querySelector('.pending[role=status]') ||
  [...box.querySelectorAll('.muted')].some((one) => one.textContent?.trimEnd().endsWith('…'));
