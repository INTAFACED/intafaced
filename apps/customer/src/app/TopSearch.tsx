import type { CommandValues } from '../shared/command-values';
import { lazy, Suspense, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { SearchKey } from '@intafaced/ui/app';
import { useLocation } from './location';
import { shellCopy } from './shell-copy';
import { useEventListener, useWhenSet } from '../shared/outside';

const Finder = lazy(() => import('./Finder'));

export type Kind = 'all' | 'markets' | 'screens' | 'help' | 'activity';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

const typingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const OPEN_SEARCH = 'intafaced:open-search';
export function openTopSearch() {
  window.dispatchEvent(new Event(OPEN_SEARCH));
}

export function useHeldSearch() {
  const [values, setValues] = useState<CommandValues>({});
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [kind, setKind] = useState<Kind>('all');
  const [watchPage, setWatchPage] = useState(0);
  const counted = useRef<string | null>(null);
  return {
    values,
    setValues,
    open,
    setOpen,
    used,
    setUsed,
    query,
    setQuery,
    active,
    setActive,
    kind,
    setKind,
    watchPage,
    setWatchPage,
    counted,
  };
}

export type Held = ReturnType<typeof useHeldSearch>;

export function TopSearch({ held, words, helpCap }: { held: Held; words?: string; helpCap?: number | null }) {
  const { t } = shellCopy.useCopy();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const { open, setOpen, used, setUsed, query, setKind } = held;
  useWhenSet(open || null, () => {
    inputRef.current?.focus();
  });
  const passingThrough = useLocation().split('?')[0] === '/';

  function show() {
    if (!open) {
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return false;
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : triggerRef.current;
      setKind('all');
    }
    setUsed(true);
    setOpen(true);
    return true;
  }
  function close(restoreFocus = false) {
    if (!restoreFocus) setOpen(false);
    else {
      flushSync(() => setOpen(false));
      const target = returnFocusRef.current?.isConnected ? returnFocusRef.current : triggerRef.current;
      target?.focus();
    }
  }

  useEventListener<globalThis.KeyboardEvent>(window, 'keydown', (event) => {
    const slash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !typingTarget(event.target);
    const chord = (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k';
    if ((slash || chord) && !event.defaultPrevented) {
      if (!open && !show()) return;
      event.preventDefault();
      if (open && chord) return close(true);
      inputRef.current?.focus();
      if (slash && !location.pathname.startsWith('/trade')) {
        held.setQuery('/');
        held.setActive(0);
        held.setKind('all');
      } else inputRef.current?.select();
    }
  });
  useEventListener<globalThis.KeyboardEvent>(
    open ? document : null,
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close(true);
    },
    true,
  );
  useEventListener<Event>(window, OPEN_SEARCH, () => {
    inputRef.current?.focus();
    show();
  });
  useEventListener<PointerEvent>(open ? document : null, 'pointerdown', (event) => {
    if (event.target instanceof Node && !boxRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) close();
  });
  useEventListener(open && !passingThrough ? window : null, 'popstate', () => close());

  return (
    <div className="tb-search-host">
      <SearchKey
        ref={triggerRef}
        className="tb-search"
        label={words ?? t('Search markets')}
        words={query || (words ?? t('Search markets'))}
        kbd={isMac ? '⌘K' : 'Ctrl K'}
        expanded={open}
        onPress={() => (open ? inputRef.current?.focus() : show())}
      />
      {used && open && (
        <Suspense fallback={null}>
          <Finder
            held={held}
            helpCap={helpCap}
            inputRef={inputRef}
            boxRef={boxRef}
            triggerRef={triggerRef}
            close={() => close()}
            closeAndFocus={() => close(true)}
          />
        </Suspense>
      )}
    </div>
  );
}
