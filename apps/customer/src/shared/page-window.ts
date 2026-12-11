/**
 * The page's window, or null where there is none (a room drawn to a string on a server or in a node test): the target a
 * room hands `useEventListener` (outside.ts) for a page-wide event, read during render without failing there.
 */
export function pageWindow(): Window | null {
  return typeof window === 'undefined' ? null : window;
}
