import type { CommandValues } from '../shared/command-values';
import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Search } from 'lucide-react';
import { CommandBuy } from '../features/trade';
import { Button } from '@intafaced/ui/lit';
import { SearchKey } from '@intafaced/ui/app';
import { useLocation } from './location';
import { shellCopy } from './shell-copy';
import { useEventListener, useWhenSet } from '../shared/outside';
import { openSearch, useSearchBox } from '../shared/search-entry';

const Finder = lazy(() => import('./Finder'));
const HELD_WHILE_LOADING = new Set('Backspace Delete Enter Tab ArrowUp ArrowDown ArrowLeft ArrowRight Home End PageUp PageDown'.split(' '));

export type Kind = 'all' | 'markets' | 'screens' | 'help' | 'activity';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

export function useHeldSearch() {
  const [values, setValues] = useState<CommandValues>({});
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [kind, setKind] = useState<Kind>('all');
  const [watchPage, setWatchPage] = useState(0);
  const counted = useRef<string | null>(null);
  const typedEarly = useRef(false);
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
    typedEarly,
  };
}

export type Held = ReturnType<typeof useHeldSearch>;

export function TopSearch({ held, words, helpCap, desk }: { held: Held; desk?: boolean; words?: string; helpCap?: number | null }) {
  const { t } = shellCopy.useCopy();
  const [buy, setBuy] = useState<{ asset: string; symbol: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const { open, setOpen, used, setUsed, query, setQuery, setActive, setKind, typedEarly } = held;
  useWhenSet(open || null, () => {
    inputRef.current?.focus();
  });
  const path = useLocation();
  const passingThrough = path.split('?')[0] === '/';
  useWhenSet(path, () => setBuy(null));

  function show(startText?: string) {
    if (buy) return;
    if (!open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : triggerRef.current;
      setKind('all');
      typedEarly.current = false;
    }
    setUsed(true);
    setOpen(true);
    inputRef.current?.focus();
    if (startText === undefined) return inputRef.current?.select();
    setQuery(startText);
    setActive(0);
    setKind('all');
  }
  function holdEarlyKey(event: globalThis.KeyboardEvent) {
    const letter = event.key.length === 1;
    if (event.isComposing || (letter ? event.metaKey || event.ctrlKey || event.altKey : !HELD_WHILE_LOADING.has(event.key))) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!letter && event.key !== 'Backspace') return true;
    const first = !typedEarly.current;
    typedEarly.current = true;
    setQuery((text) => (letter ? (first ? '' : text) + event.key : first ? '' : text.slice(0, -1)));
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

  useSearchBox({
    shown: open,
    open: show,
    close: () => close(true),
    slashText: () => (location.pathname.startsWith('/trade') ? undefined : '/'),
  });
  useEventListener<globalThis.KeyboardEvent>(
    open ? document : null,
    'keydown',
    (event) => {
      if (!inputRef.current && holdEarlyKey(event)) return;
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      const actions = boxRef.current?.querySelector<HTMLDetailsElement>('.finder-pane[open]');
      if (actions) {
        actions.open = false;
        inputRef.current?.focus();
        return;
      }
      close(true);
    },
    true,
  );
  useEventListener<PointerEvent>(open ? document : null, 'pointerdown', (event) => {
    if (event.target instanceof Node && !boxRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) close();
  });
  useEventListener(open && !passingThrough ? window : null, 'popstate', () => close());

  return (
    <>
      {desk ? (
        <Button
          tone="bare"
          className="topbar-icon"
          aria-expanded={open}
          aria-haspopup="dialog"
          ref={triggerRef}
          aria-label={words}
          aria-keyshortcuts="Meta+K Control+K"
          onClick={() => openSearch()}
        >
          <Search size={18} aria-hidden="true" />
        </Button>
      ) : (
        <div className="tb-search-host">
          <SearchKey
            ref={triggerRef}
            className="tb-search"
            label={words ?? t('Search markets')}
            words={query || (words ?? t('Search markets'))}
            kbd={isMac ? '⌘K' : 'Ctrl K'}
            expanded={open}
            onPress={() => openSearch()}
          />
        </div>
      )}
      {buy &&
        createPortal(
          <div data-system="app" className="finder-buy" data-palette={desk ? 'titanium' : undefined}>
            <Suspense fallback={null}>
              <CommandBuy
                {...buy}
                onClose={() => {
                  setBuy(null);
                  setOpen(true);
                }}
              />
            </Suspense>
          </div>,
          document.body,
        )}
      {used && open && (
        <Suspense fallback={null}>
          <Finder
            held={held}
            onBuy={(asset, symbol) => {
              setOpen(false);
              setBuy({ asset, symbol });
            }}
            helpCap={helpCap}
            inputRef={inputRef}
            boxRef={boxRef}
            triggerRef={triggerRef}
            close={() => close()}
            closeAndFocus={() => close(true)}
          />
        </Suspense>
      )}
    </>
  );
}
