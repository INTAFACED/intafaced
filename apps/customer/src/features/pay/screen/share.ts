export const absoluteLink = (path: string): string => `${location.origin}${path}`;

export { copyText } from '../../../shared/copy-text';

export const canShare = (): boolean => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

export async function shareLink(url: string, title: string): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    await navigator.share({ title, url });
    return 'shared';
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}
