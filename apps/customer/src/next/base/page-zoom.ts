/**
 * How large the page is drawn (`size.ts`), said on the body. On the page's root it would be the same picture, but there a browser works out the look of every
 * single element anew whenever it changes, also of those that take no part in it: 1,400 of them each time somebody went from the desk to Home.
 */
export const pageZoom = (doc: Document | undefined = document): number => Number(doc?.body?.style.zoom) || 1;
export function zoomPage(doc: Document, size: number | null): void {
  if (size === null) doc.body.style.removeProperty('zoom');
  else doc.body.style.zoom = String(size);
}
