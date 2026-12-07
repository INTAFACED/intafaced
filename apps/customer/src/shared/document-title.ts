import { useEffect } from 'react';

/** Keeps the browser tab's title at `title` while the part is on screen. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
