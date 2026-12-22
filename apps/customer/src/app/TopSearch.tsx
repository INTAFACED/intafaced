import type { CommandValues } from '../shared/command-values';
import { useRef, useState, type ComponentProps } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { CommandBuy } from '../features/trade/PortfolioTicket';
import { SearchKey } from '@intafaced/ui/app';
import { lazyPart, retryFailedRooms, STAY_ON_PAGE } from '../shared/lazy-room';
import { HeldWhileLoading } from './HeldWhileLoading';
import { useLocation } from './location';
import { DeskSearchKey } from './products/desk/DeskSearchKey';
import { shellCopy } from './shell-copy';
import { currentPreferences } from '../shared/preferences';
import { useEventListener, useWhenSet } from '../shared/outside';
import { openSearch, useSearchBox, type TextSpan } from '../shared/search-entry';

const Finder = lazyPart(() => import('./Finder'), STAY_ON_PAGE);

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
  const picked = useRef<TextSpan | null>(null);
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
    picked,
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
  const [buy, setBuy] = useState<Omit<ComponentProps<typeof CommandBuy>, 'onClose'> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const buyRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const { open, setOpen, used, setUsed, query, setQuery, setActive, setKind, typedEarly, picked } = held;
  useWhenSet(open || null, () => {
    inputRef.current?.focus();
  });
  const path = useLocation();
  const passingThrough = path.split('?')[0] === '/';
  useWhenSet(path, () => setBuy(null));

  function show(startText?: string, startPicked?: TextSpan) {
    if (buy) return backToWindow();
    picked.current = startPicked ?? null;
    if (!open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : triggerRef.current;
      setKind('all');
      if (!query.trim()) setActive(0);
      typedEarly.current = false;
      retryFailedRooms();
    }
    flushSync(() => {
      setUsed(true);
      setOpen(true);
    });
    if (inputRef.current) inputRef.current.focus();
    else returnFocusRef.current?.blur();
    if (startText === undefined) return inputRef.current?.select();
    flushSync(() => {
      setQuery(startText);
      setActive(0);
      setKind('all');
    });
    if (startPicked) inputRef.current?.setSelectionRange(startPicked.from, startPicked.to);
  }
  function typeEarly(edit: (text: string) => string) {
    const first = !typedEarly.current;
    typedEarly.current = true;
    const at = picked.current;
    if (!at) return setQuery((text) => edit(first ? '' : text));
    const typed = edit(first ? '' : query.slice(at.from, at.to));
    picked.current = { from: at.from, to: at.from + typed.length };
    setQuery(query.slice(0, at.from) + typed + query.slice(at.to));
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
  function backToWindow() {
    setBuy(null);
    setOpen(true);
  }
  function close(restoreFocus = false) {
    if (!restoreFocus) setOpen(false);
    else {
      flushSync(() => setOpen(false));
      returnFocus();
    }
  }

  function toggleActions(): boolean {
    const box = buy ? buyRef.current : boxRef.current;
    const menu = box?.querySelector<HTMLDetailsElement>('.finder-pane[data-actions]');
    if (!menu) return false;
    menu.open = !menu.open;
    (menu.open ? menu : box)?.querySelector('input')?.focus();
    return true;
  }

  useSearchBox({
    shown: open || buy !== null,
    open: show,
    close: () => {
      if (toggleActions()) return;
      if (!buy) close(true);
      else if (!buyRef.current?.querySelector('dialog[open]')) backToWindow();
    },
    slashText: () => {
      if (desk && !currentPreferences().deskKeys) return null;
      return location.pathname.startsWith('/trade') ? undefined : '/';
    },
  });
  useEventListener<globalThis.KeyboardEvent>(
    open ? document : null,
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      const back = boxRef.current?.querySelector<HTMLButtonElement>('[data-finder-back]');
      if (back) return back.click();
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
          <div ref={buyRef} data-system="app" className="finder-buy" data-palette={desk ? 'titanium' : undefined}>
            <HeldWhileLoading onCancel={backToWindow} onFail={loadFailed}>
              <CommandBuy {...buy} onClose={backToWindow} />
            </HeldWhileLoading>
          </div>,
          document.body,
        )}
      {used && open && (
        <HeldWhileLoading onType={typeEarly} onCancel={() => close(true)} onFail={loadFailed}>
          <Finder
            held={held}
            onBuy={({ asset, symbol, side, amount, inCoin = false }) => {
              setOpen(false);
              setBuy({ asset, symbol, side, start: amount ? { amount, inCoin } : undefined });
            }}
            helpCap={helpCap}
            inputRef={inputRef}
            boxRef={boxRef}
            triggerRef={triggerRef}
            close={() => close()}
            closeAndFocus={() => close(true)}
          />
        </HeldWhileLoading>
      )}
    </>
  );
}
