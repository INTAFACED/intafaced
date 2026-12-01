/** `href` with this page's `look`, so the room's own address changes keep the layout being walked (look-variant.ts). */
export function withLook(href: string, search: string = location.search): string {
  const look = new URLSearchParams(search).get('look');
  if (!look) return href;
  const url = new URL(href, 'http://room');
  url.searchParams.set('look', look);
  return url.pathname + url.search;
}
