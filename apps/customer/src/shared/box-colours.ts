/**
 * The colours a chart draws with, read from the box it draws in, never from the page root: a chart inside a part of the
 * page that re-values the colour roles (`data-palette='lime-a'`, the new perp desk) draws that part's colours, and one
 * outside draws the look's (intafaced issue 11370). The canvas takes no CSS, so every chart reads its tokens here.
 *
 * With no box yet, the page root. A token that is not set reads empty, and so does every token outside a browser.
 */
export function boxColours(box: Element | null | undefined): (token: string) => string {
  if (typeof document === 'undefined') return () => '';
  const css = getComputedStyle(box ?? document.documentElement);
  return (token) => css.getPropertyValue(token).trim();
}
