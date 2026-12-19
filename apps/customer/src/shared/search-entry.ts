import { useEventListener } from './outside';
import { typing } from './typing';

export interface SearchBox {
  shown: boolean;
  open: (startText?: string) => void;
  close: () => void;
  slashText?: () => string | undefined;
}

export type SearchPress = 'chord' | 'slash';
export type SearchField = (by: SearchPress, event: KeyboardEvent) => HTMLElement | null | undefined;

const OPEN = 'intafaced:open-search';
const page = typeof window === 'undefined' ? null : window;

export const openSearch = (startText?: string): boolean =>
  !window.dispatchEvent(new CustomEvent(OPEN, { detail: startText, cancelable: true }));

function pressOf(event: KeyboardEvent): SearchPress | null {
  if (event.defaultPrevented || event.altKey) return null;
  if (event.metaKey || event.ctrlKey) return event.key.toLowerCase() === 'k' ? 'chord' : null;
  return event.key === '/' && !typing(event.target) ? 'slash' : null;
}

export function useSearchField(find: SearchField): void {
  useEventListener<KeyboardEvent>(
    page,
    'keydown',
    (event) => {
      const by = pressOf(event);
      const field = by && find(by, event);
      if (!field) return;
      event.preventDefault();
      field.focus();
    },
    true,
  );
}

export function useSearchBox(box: SearchBox): void {
  const take = (event: Event, startText?: string) => {
    if (!box.shown && document.querySelector('dialog[open], [aria-modal="true"]')) return;
    event.preventDefault();
    box.open(startText);
  };
  useEventListener<CustomEvent<string | null>>(page, OPEN, (event) => {
    if (!event.defaultPrevented) take(event, event.detail ?? undefined);
  });
  useEventListener<KeyboardEvent>(page, 'keydown', (event) => {
    const by = pressOf(event);
    if (by === 'slash' && box.slashText) take(event, box.slashText());
    else if (by === 'chord' && !box.shown) take(event);
    else if (by === 'chord') {
      event.preventDefault();
      box.close();
    }
  });
}
