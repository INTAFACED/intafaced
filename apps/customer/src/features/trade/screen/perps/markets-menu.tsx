import { useCallback, useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';
import { WATCHLIST_MAX_LISTS } from '@intafaced/contracts/watchlists-preferences';
import { useAppProduct } from '@intafaced/ui/product';
import { symbolsOf, type useWatchlists } from '../../../watchlists';
import { deskMarketsCopy } from './markets-copy';

const GAP_PX = 4;
const EDGE_PX = 8;

const NARROW_PANEL_PX = 320;

export function placeBeside(menu: HTMLElement, key: HTMLElement, panel: HTMLElement | null = null): void {
  menu.showPopover?.();
  const at = key.getBoundingClientRect();
  const room = panel?.getBoundingClientRect();
  const fill = room !== undefined && room.width > 0 && room.width < NARROW_PANEL_PX;
  if (fill) menu.style.inlineSize = `${room.width}px`;
  const size = menu.getBoundingClientRect();
  const start = fill ? room.left : getComputedStyle(key).direction === 'rtl' ? at.right - size.width : at.left;
  const below = at.bottom + GAP_PX;
  const fits = below + size.height <= innerHeight - EDGE_PX;
  menu.style.left = `${fill ? start : Math.max(EDGE_PX, Math.min(start, innerWidth - size.width - EDGE_PX))}px`;
  const above = at.top - GAP_PX - size.height;
  menu.style.top = `${fits ? below : Math.max(EDGE_PX, above)}px`;
}

export function WatchlistMenu({
  id,
  under,
  over,
  lists,
  signedIn,
  current,
  builtIn,
  favourites,
  currentName,
  onCreate,
  onRename,
  onDelete,
  onPick,
}: {
  id: string;
  under: React.RefObject<HTMLElement | null>;
  over: React.RefObject<HTMLElement | null>;
  lists: ReturnType<typeof useWatchlists>;
  signedIn: boolean;
  current: string;
  builtIn: readonly { id: string; name: string }[];
  favourites: { id: string; name: string };
  currentName: string | null;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (name: string) => Promise<boolean>;
  onDelete: () => void;
  onPick: (id: string) => void;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const wide = useAppProduct() === 'desktop';
  const venueTitle = useId();
  const ownTitle = useId();
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const [name, setName] = useState('');
  const place = useCallback(
    (menu: HTMLDivElement | null) => {
      if (!wide || !menu || !under.current) return;
      placeBeside(menu, under.current, over.current);
      menu.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus();
    },
    [wide, under, over],
  );
  const editable = signedIn && lists.status === 'ready';
  const startNaming = (kind: 'new' | 'rename') => {
    setNaming(kind);
    setName(kind === 'rename' ? (currentName ?? '') : '');
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (name.trim() === '' || naming === null) return;
    if (await (naming === 'new' ? onCreate : onRename)(name)) setNaming(null);
  };
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  const own = lists.status === 'ready' ? lists.value : [];
  const item = (list: { id: string; name: string }, first: boolean, count?: number) => (
    <Button
      key={list.id}
      tone="quiet"
      size="sm"
      role="menuitemradio"
      aria-checked={list.id === current}
      aria-description={count === undefined ? undefined : t('Markets on list', { count: String(count) })}
      data-count={wide ? count : undefined}
      autoFocus={first}
      onClick={() => onPick(list.id)}
    >
      {list.name}
    </Button>
  );
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (naming !== null || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')];
    const at = items.findIndex((one) => one === e.target);
    const last = items.length - 1;
    const to = { ArrowDown: at === last ? 0 : at + 1, ArrowUp: at <= 0 ? last : at - 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    items[to]?.focus();
  };
  return (
    <div
      id={id}
      ref={place}
      popover={wide ? 'manual' : undefined}
      className="pdm-menu"
      data-lit-keys="menu"
      role={naming === null ? 'menu' : 'dialog'}
      aria-label={t('Watchlists')}
      data-testid="perps-watchlist-menu"
      onKeyDown={onKeyDown}
    >
      <div className="pdm-menu-group" role="group" aria-labelledby={wide ? venueTitle : undefined}>
        {wide ? (
          <span id={venueTitle} className="pdm-menu-title">
            {t('From the venue')}
          </span>
        ) : null}
        {builtIn.map((list, i) => item(list, i === 0))}
      </div>
      <div className="pdm-menu-group" role="group" aria-labelledby={wide ? ownTitle : undefined}>
        {wide ? (
          <span id={ownTitle} className="pdm-menu-title">
            {t('Your lists')}
          </span>
        ) : null}
        {own.length > 0 ? own.map((list) => item(list, false, symbolsOf(list).length)) : item(favourites, false)}
      </div>
      {editable && naming === null ? (
        <div className="pdm-menu-group" role="group" aria-label={t('Edit your lists')}>
          <Button
            tone="quiet"
            size="sm"
            role="menuitem"
            disabled={own.length >= WATCHLIST_MAX_LISTS}
            onClick={() => startNaming('new')}
            data-testid="perps-watchlist-new"
          >
            <Plus aria-hidden="true" /> {t('New list')}
          </Button>
          {currentName !== null ? (
            <Button tone="quiet" size="sm" role="menuitem" onClick={() => startNaming('rename')} data-testid="perps-watchlist-rename">
              {t('Rename list', { name: currentName })}
            </Button>
          ) : null}
          {currentName !== null && wide ? (
            <Button tone="quiet" size="sm" role="menuitem" onClick={onDelete} data-testid="perps-watchlist-delete">
              {t('Delete list', { name: currentName })}
            </Button>
          ) : null}
        </div>
      ) : null}
      {editable && naming !== null ? (
        <form className="pdm-name" data-lit-fields="fill" onSubmit={(event) => void submit(event)} data-testid="perps-watchlist-name">
          <TextField label={t('List name')} value={name} onChange={setName} maxLength={40} autoFocus autoComplete="off" />
          <span className="pdm-name-keys">
            <Button tone="primary" size="sm" type="submit" disabled={name.trim() === ''}>
              {t('Save name')}
            </Button>
            <Button tone="quiet" size="sm" type="button" onClick={() => setNaming(null)}>
              {t('Cancel')}
            </Button>
          </span>
        </form>
      ) : null}
      {!signedIn ? (
        <p className="pdm-menu-note">
          {t('Lists signed out')}{' '}
          <ButtonLink size="sm" tone="quiet" href={`/login?redirect=${encodeURIComponent(here)}`}>
            {t('Sign in')}
          </ButtonLink>
        </p>
      ) : lists.status === 'error' ? (
        <p className="pdm-menu-note" role="alert">
          {t('Lists failed')}{' '}
          <Button size="sm" tone="quiet" onClick={lists.reload}>
            {t('Try again')}
          </Button>
        </p>
      ) : null}
    </div>
  );
}
