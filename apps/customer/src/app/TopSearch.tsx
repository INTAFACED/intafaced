import type { CommandValues } from '../shared/command-values';
import { Component, Suspense, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { CommandBuy } from '../features/trade/PortfolioTicket';
import { SearchKey } from '@intafaced/ui/app';
import { lazyPart, retryFailedRooms, STAY_ON_PAGE } from '../shared/lazy-room';
import { useLocation } from './location';
import { DeskSearchKey } from './products/desk/DeskSearchKey';
import { shellCopy } from './shell-copy';
import { useEventListener, useWhenSet } from '../shared/outside';
import { openSearch, useSearchBox } from '../shared/search-entry';

const Finder = lazyPart(() => import('./Finder'), STAY_ON_PAGE);
const HELD_WHILE_LOADING = new Set('Backspace Delete Enter Tab ArrowUp ArrowDown ArrowLeft ArrowRight Home End PageUp PageDown'.split(' '));
const UNDO_KEYS = new Set('xyz');

class WindowGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    retryFailedRooms();
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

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

export function TopSearch({
  held,
  words,
  helpCap,
  desk,
  onLoadFailed,
}: {
  held: Held;
  desk?: boolean;
  words?: string;
  helpCap?: number | null;
  onLoadFailed?: () => void;
}) {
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
    flushSync(() => {
      setUsed(true);
      setOpen(true);
    });
    if (inputRef.current) inputRef.current.focus();
    else returnFocusRef.current?.blur();
    if (startText === undefined) return inputRef.current?.select();
    setQuery(startText);
    setActive(0);
    setKind('all');
  }
  function typeEarly(edit: (text: string) => string) {
    const first = !typedEarly.current;
    typedEarly.current = true;
    setQuery((text) => edit(first ? '' : text));
  }
  function holdEarlyKey(event: globalThis.KeyboardEvent) {
    const letter = event.key.length === 1;
    const command = event.metaKey || event.ctrlKey;
    if (event.isComposing || (letter ? command && !UNDO_KEYS.has(event.key.toLowerCase()) : !HELD_WHILE_LOADING.has(event.key)))
      return false;
    event.preventDefault();
    event.stopPropagation();
    if (command || event.altKey) return true;
    if (letter) typeEarly((text) => text + event.key);
    else if (event.key === 'Backspace') typeEarly((text) => text.slice(0, -1));
    return true;
  }
  function loadFailed() {
    setBuy(null);
    setOpen(false);
    returnFocus();
    onLoadFailed?.();
  }
  function returnFocus() {
    const target = returnFocusRef.current?.isConnected ? returnFocusRef.current : triggerRef.current;
    target?.focus();
  }
  function close(restoreFocus = false) {
    if (!restoreFocus) setOpen(false);
    else {
      flushSync(() => setOpen(false));
      returnFocus();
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
  useEventListener<KeyboardEvent>(used ? null : document, 'keydown', (event) => {
    if (event.key === 'Meta' || event.key === 'Control') void Finder.preload().catch(() => undefined);
  });
  useEventListener<ClipboardEvent>(
    open ? document : null,
    'paste',
    (event) => {
      if (inputRef.current) return;
      event.preventDefault();
      typeEarly((text) => text + (event.clipboardData?.getData('text/plain') ?? '').trim());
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
        <DeskSearchKey ref={triggerRef} words={words} expanded={open} onPress={() => openSearch()} />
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
            <WindowGuard onFail={loadFailed}>
              <Suspense fallback={null}>
                <CommandBuy
                  {...buy}
                  onClose={() => {
                    setBuy(null);
                    setOpen(true);
                  }}
                />
              </Suspense>
            </WindowGuard>
          </div>,
          document.body,
        )}
      {used && open && (
        <WindowGuard onFail={loadFailed}>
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
        </WindowGuard>
      )}
    </>
  );
}
