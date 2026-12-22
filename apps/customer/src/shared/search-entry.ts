import { useEventListener } from './outside';
import { typing } from './typing';

export interface TextSpan {
  from: number;
  to: number;
}
export interface SearchBox {
  shown: boolean;
  open: (startText?: string, picked?: TextSpan) => void;
  close: () => void;
  slashText?: () => string | undefined | null;
}

export type SearchPress = 'chord' | 'slash';
export type SearchField = (by: SearchPress, event: KeyboardEvent) => HTMLElement | null | undefined;

const OPEN = 'intafaced:open-search';
const page = typeof window === 'undefined' ? null : window;
const modalOpen = () => document.querySelector('dialog[open], [aria-modal="true"]') !== null;

const TOGGLE = Symbol('toggle search');
type SearchRequest = { startText?: string; picked?: TextSpan } | typeof TOGGLE;
const request = (detail: SearchRequest): boolean => !window.dispatchEvent(new CustomEvent(OPEN, { detail, cancelable: true }));
export const openSearch = (startText?: string, picked?: TextSpan): boolean => request({ startText, picked });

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
      if (by === 'chord' && !event.repeat && request(TOGGLE)) {
        event.preventDefault();
        return;
      }
      if (modalOpen()) return;
      event.preventDefault();
      if (!event.repeat) field.focus();
    },
    true,
  );
}

export function useSearchBox(box: SearchBox): void {
  useEventListener<CustomEvent<SearchRequest>>(page, OPEN, (event) => {
    if (event.defaultPrevented || (!box.shown && modalOpen())) return;
    event.preventDefault();
    const { detail } = event;
    if (detail !== TOGGLE) box.open(detail.startText, detail.picked);
    else if (box.shown) box.close();
    else box.open();
  });
  useEventListener<KeyboardEvent>(page, 'keydown', (event) => {
    const by = pressOf(event);
    const text = by === 'slash' && box.slashText ? box.slashText() : null;
    if (text !== null && openSearch(text)) event.preventDefault();
    if (by === 'chord' && (event.repeat || request(TOGGLE))) event.preventDefault();
  });
}
