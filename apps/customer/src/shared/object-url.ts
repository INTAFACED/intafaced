import { useEffect } from 'react';

export function useBlobUrlLifetime(url: string | null | undefined): void {
  useEffect(() => {
    if (!url?.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);
}
