/** Where the beta's build drops a link, the render record draws this empty marker naming its href (beta-links.compare.tsx). */
export const DROPPED = 'data-beta-dropped';

export function DroppedMarker({ href }: { href?: string }) {
  return <i {...{ [DROPPED]: href ?? '' }} />;
}
