import { useEffect } from 'react';

/**
 * A `blob:` URL a room made for a picked file (a preview), handed back to the browser when the room replaces it or goes
 * (garden/no-effect-in-product), so the file's copy is not kept for the life of the page. `null` holds nothing; a `data:`
 * or other URL is left alone. Knows no screen.
 */
export function useBlobUrlLifetime(url: string | null | undefined): void {
  useEffect(() => {
    if (!url?.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);
}
