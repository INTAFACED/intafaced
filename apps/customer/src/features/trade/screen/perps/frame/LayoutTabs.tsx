import type { Plan } from '../../summit/desk-plan';
import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useAppProduct } from '@intafaced/ui/product';
import { Button, Menu } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { useSession } from '../../../../session';
import { observeResize } from '../../../../../shared/outside';
import { perpsCopy } from '../copy';
import { DeskIcon } from '../desk-icons';
import { layoutTabsCopy } from '../layouts-book-copy';
import { iconOf, moveLayout, withIcon } from '../layouts-book-merge';
import type { LayoutWindows } from '../tab-markets';
import { useLeaving } from '../leaving';
import { MODIFIERS } from '../modifier-keys';
import { usePopover } from '../popover';
import {
  activeLayout,
  deleteLayout,
  freeName,
  renameLayout,
  startFrom,
  switchTo,
  withDesk,
  type DeskPerpPresetId,
  type Markets,
  type PerpLayout,
  type PerpLayouts,
} from '../layouts';
import { RenameDialog } from './RenameDialog';
import type { Keyed } from './frame-keys';
import { dragTabs } from './LayoutTabs-drag';
import { IconDialog, LayoutMark } from './LayoutTabs-icons';
import { NewLayoutChoices, type NewLayoutChoice } from './LayoutTabs-new';
import { LayoutNotices } from './LayoutTabs-notices';
import { PresetArt, ScratchArt } from './preset-art';
import './LayoutTabs.css';

function fitLayoutStrip(strip: HTMLElement | null) {
  const bar = strip?.closest<HTMLElement>('.topbar');
  const left = strip?.closest<HTMLElement>('.topbar-left');
  if (!strip || !bar || !left || typeof window === 'undefined') return;
  const spanOfParts = (box: Element) => {
    const parts = [...box.children].filter((part) => part.getClientRects().length > 0).map((part) => part.getBoundingClientRect());
    return parts.length ? Math.max(...parts.map((one) => one.right)) - Math.min(...parts.map((one) => one.left)) : 0;
  };
  const markCut = () => {
    const box = strip.getBoundingClientRect();
    const shown = strip.querySelector<HTMLElement>(':scope > .tab-pill--active');
    const over = strip.hasAttribute('data-reordering') ? undefined : shown?.getBoundingClientRect();
    for (const tab of strip.querySelectorAll<HTMLElement>(':scope > .tab-pill')) {
      const at = tab.getBoundingClientRect();
      const under = tab !== shown && over !== undefined && at.left < over.right - 0.5 && at.right > over.left + 0.5;
      tab.toggleAttribute('data-cut', under || at.left < box.left - 0.5 || at.right > box.right + 0.5);
    }
  };
  const fit = () => {
    markCut();
    strip.parentElement?.toggleAttribute('data-more-layouts', strip.scrollWidth > strip.clientWidth + 0.5);
    const style = getComputedStyle(bar);
    if (style.display !== 'grid') return void bar.removeAttribute('data-tabs-first');
    const name = bar.querySelector<HTMLElement>('.market-closed')?.offsetWidth ?? 0;
    const keys = bar.querySelector<HTMLElement>('.topbar-right');
    const gap = parseFloat(style.columnGap) || 0;
    const half = (bar.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd) - name - 2 * gap) / 2;
    const past = strip.scrollWidth - strip.clientWidth;
    const tabs = bar.hasAttribute('data-tabs-first') ? left.getBoundingClientRect().width + past > half + 0.5 : past > 0.5;
    bar.toggleAttribute('data-tabs-first', tabs || (keys ? spanOfParts(keys) : 0) > half + 0.5);
    markCut();
  };
  const wheel = (e: WheelEvent) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
    const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth : 1;
    const before = strip.scrollLeft;
    strip.scrollLeft += e.deltaY * unit * (getComputedStyle(strip).direction === 'rtl' ? -1 : 1);
    if (strip.scrollLeft !== before) e.preventDefault();
  };
  fit();
  strip.addEventListener('wheel', wheel, { passive: false });
  strip.addEventListener('scroll', markCut, { passive: true });
  const stopResize = observeResize(bar, fit);
  const changed = typeof MutationObserver === 'undefined' ? null : new MutationObserver(fit);
  changed?.observe(bar, { childList: true, subtree: true, characterData: true });
  document.fonts?.addEventListener?.('loadingdone', fit);
  return () => {
    strip.removeEventListener('wheel', wheel);
    strip.removeEventListener('scroll', markCut);
    stopResize();
    changed?.disconnect();
    document.fonts?.removeEventListener?.('loadingdone', fit);
    bar.removeAttribute('data-tabs-first');
  };
}

const idOfTab = (tab: HTMLElement) => tab.dataset.layout;

function keepInWindow(chooser: HTMLElement) {
  const past = chooser.getBoundingClientRect().right - document.documentElement.clientWidth + WINDOW_EDGE_PX;
  if (past > 0) chooser.style.setProperty('margin-inline-start', `${-Math.ceil(past)}px`);
}
const WINDOW_EDGE_PX = 8;

function scrollShownTabIntoStrip(key: HTMLButtonElement | null) {
  const tab = key?.parentElement;
  const strip = tab?.parentElement;
  if (!tab || !strip) return;
  const reveal = () => {
    const t = tab.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    const past = t.right > s.right ? Math.ceil(t.right - s.right) : t.left < s.left ? Math.floor(t.left - s.left) : 0;
    if (past !== 0) strip.scrollBy({ left: past });
  };
  reveal();
  return observeResize(strip, reveal);
}

export function LayoutTabs({
  state,
  setState,
  move,
  adding,
  setAdding,
  keyed,
  create,
  summit,
  duplicate,
  presets,
  names,
  markets,
  windows,
  layer,
}: {
  state: PerpLayouts;
  setState: (update: PerpLayouts | ((held: PerpLayouts) => PerpLayouts)) => void;
  move: (update: (held: PerpLayouts) => PerpLayouts, how?: 'push' | 'replace') => void;
  adding: boolean;
  setAdding: (open: boolean) => void;
  keyed: React.RefObject<Keyed>;
  summit?: (plan: Plan) => void;
  duplicate?: ((source: PerpLayout) => void) | undefined;
  create: (from: DeskPerpPresetId | 'scratch') => void;
  presets: readonly DeskPerpPresetId[];
  names: Record<DeskPerpPresetId, string>;
  markets: Markets;
  windows?: LayoutWindows | null;
  layer: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = perpsCopy.useCopy();
  const { userId } = useSession();
  const [renaming, setRenaming] = useState<PerpLayout | null>(null);
  const [deleting, setDeleting] = useState<PerpLayout | null>(null);
  const [marking, setMarking] = useState<PerpLayout | null>(null);
  const [said, setSaid] = useState('');
  const { t: w } = layoutTabsCopy.useCopy();
  const wide = useAppProduct() === 'desktop';
  const bar = useRef<HTMLElement | null>(null);
  const place = (id: string, to: number) => {
    const from = state.layouts.findIndex((one) => one.id === id);
    const at = Math.max(0, Math.min(state.layouts.length - 1, to));
    if (from < 0 || from === at) return;
    flushSync(() => setState((held) => moveLayout(held, id, at)));
    setSaid(w('Tab place', { name: state.layouts[from]!.name, place: at + 1, count: state.layouts.length }));
  };
  const latestPlace = useRef(place);
  latestPlace.current = place;
  const tabOf = (id: string) => bar.current?.querySelector<HTMLElement>(`[data-layout="${CSS.escape(id)}"]`) ?? null;
  const focusTab = (id: string) => {
    const tab = tabOf(id);
    tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    tab?.querySelector<HTMLElement>('.tab-main')?.focus();
  };
  const placeByKey = (id: string, to: number) => {
    place(id, to);
    focusTab(id);
  };
  const strip = useCallback(
    (el: HTMLElement | null) => {
      bar.current = el;
      const stopFit = fitLayoutStrip(el);
      const stopDrag = el && wide ? dragTabs(el, idOfTab, (id, to) => latestPlace.current(id, to)) : undefined;
      return () => {
        stopFit?.();
        stopDrag?.();
      };
    },
    [wide],
  );
  const tabKey = (e: React.KeyboardEvent, at: number) => {
    if (!wide || e.altKey) return;
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const by = step && (rtl ? -step : step);
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && by) {
      e.preventDefault();
      e.stopPropagation();
      return placeByKey(state.layouts[at]!.id, at + by);
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    const last = state.layouts.length - 1;
    const to = by ? at + by : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    const next = to === null ? undefined : state.layouts[Math.max(0, Math.min(last, to))];
    if (!next) return;
    e.preventDefault();
    focusTab(next.id);
  };
  const startPlan = ({ plan, template }: NewLayoutChoice) => {
    const before = new Set(state.layouts.map((one) => one.id));
    summit?.(plan);
    const { tune } = template ?? {};
    if (!tune) return;
    setState((held) => {
      const made = activeLayout(held);
      if (before.has(made.id)) return held;
      const name = freeName(
        held.layouts.filter((one) => one !== made),
        w(template!.title as 'Scalping' | 'Swing trading'),
      );
      const tuned = withDesk(held, tune(made.desk));
      return { ...tuned, layouts: tuned.layouts.map((one) => (one.id === made.id ? { ...one, name } : one)) };
    });
  };
  const { id: popover, key: add } = usePopover(adding, () => {
    const { back } = keyed.current;
    keyed.current.back = null;
    setAdding(false);
    if (back === null) return;
    if (back === document.body || !back.isConnected) (document.activeElement as HTMLElement | null)?.blur();
    else back.focus();
  });
  const presetsLeave = useLeaving(adding || null, wide ? keepInWindow : undefined);
  const firstChoice = (el: HTMLButtonElement | null) => {
    keyed.current.first = el;
    if (!el || !keyed.current.focusFirst) return;
    keyed.current.focusFirst = false;
    el.focus();
  };
  return (
    <div className="pd-layouts" data-wide={wide || undefined}>
      <nav
        className="workspace-tabs lt-scroll-row"
        data-window-tabs={windows ? true : undefined}
        aria-label={t('Layouts')}
        data-testid="perps-layouts"
        ref={strip}
      >
        {state.layouts.map((one, i) => {
          const shown = one.id === state.active;
          return (
            <div
              key={one.id}
              className={shown ? 'tab-pill tab-pill--active' : 'tab-pill'}
              data-layout={one.id}
              data-testid={`perps-layout-${one.id}`}
            >
              <Button
                tone="bare"
                className="tab-main"
                aria-current={shown ? 'true' : undefined}
                ref={shown ? scrollShownTabIntoStrip : undefined}
                title={one.name}
                data-tip-keys={i < 8 ? `${MODIFIERS.alt} ${i + 1}` : undefined}
                aria-keyshortcuts={wide ? 'Control+Shift+ArrowLeft Control+Shift+ArrowRight' : undefined}
                onKeyDown={(e) => tabKey(e, i)}
                onClick={() => move((held) => switchTo(held, one.id))}
              >
                <LayoutMark name={iconOf(one.desk)} />
                <span>{one.name}</span>
              </Button>
              <span className="tab-sep" aria-hidden="true" />
              <Menu
                tone="bare"
                className="tab-glyph"
                align="start"
                triggerLabel={t('Layout menu', { name: one.name })}
                label={<DeskIcon name="layout" />}
                container={layer}
                items={[
                  { key: 'rename', label: t('Rename layout'), onSelect: () => setRenaming(one), testId: `perps-rename-${one.id}` },
                  ...(wide
                    ? [
                        { key: 'icon', label: w('Choose icon'), onSelect: () => setMarking(one), testId: `perps-mark-${one.id}` },
                        {
                          key: 'earlier',
                          label: w('Move earlier'),
                          disabled: i === 0,
                          onSelect: () => placeByKey(one.id, i - 1),
                          testId: `perps-earlier-${one.id}`,
                        },
                        {
                          key: 'later',
                          label: w('Move later'),
                          disabled: i === state.layouts.length - 1,
                          onSelect: () => placeByKey(one.id, i + 1),
                          testId: `perps-later-${one.id}`,
                        },
                      ]
                    : []),
                  ...(duplicate
                    ? [
                        {
                          key: 'duplicate',
                          label: t('Duplicate layout'),
                          onSelect: () => duplicate(one),
                          testId: `perps-duplicate-${one.id}`,
                        },
                      ]
                    : []),
                  ...(windows
                    ? [
                        {
                          key: 'window',
                          label: w('New window'),
                          onSelect: () => windows.openWindow(one.id),
                          testId: `perps-new-window-${one.id}`,
                        },
                        ...(windows.openOnOtherScreen
                          ? [
                              {
                                key: 'screen',
                                label: w('Other screen'),
                                onSelect: () => void windows.openOnOtherScreen?.(one.id),
                                testId: `perps-other-screen-${one.id}`,
                              },
                            ]
                          : []),
                        {
                          key: 'linked-tab',
                          label: t('Open linked tab'),
                          onSelect: () => windows.open(one.id),
                          testId: `perps-window-${one.id}`,
                        },
                      ]
                    : []),
                  ...(shown && windows?.disconnect
                    ? [
                        {
                          key: 'disconnect-tab',
                          label: t('Disconnect tab'),
                          onSelect: windows.disconnect,
                          testId: 'perps-window-disconnect',
                        },
                      ]
                    : []),
                  {
                    key: 'delete',
                    label: state.layouts.length > 1 ? t('Delete layout') : t('Delete layout last'),
                    disabled: state.layouts.length === 1,
                    onSelect: () => setDeleting(one),
                    testId: `perps-delete-${one.id}`,
                  },
                ]}
              />
            </div>
          );
        })}
      </nav>
      {wide ? (
        <div className="lt-all">
          <Menu
            tone="bare"
            className="topbar-icon"
            align="end"
            triggerLabel={w('All layouts')}
            label={<DeskIcon name="chevron" />}
            container={layer}
            testId="perps-layouts-all"
            look={{ list: 'lt-menu lt-all-list', item: 'lt-menu-item' }}
            items={state.layouts.map((one) => ({
              key: one.id,
              label: one.name,
              icon: <LayoutMark name={iconOf(one.desk)} />,
              chosen: one.id === state.active,
              onSelect: () => move((held) => switchTo(held, one.id)),
            }))}
          />
        </div>
      ) : null}
      <div className="pd-add">
        <Button
          ref={add}
          tone="bare"
          className="plus-btn"
          aria-label={t('New layout')}
          title={t('New layout')}
          data-desk-key="newLayout"
          aria-expanded={adding}
          aria-controls={adding ? popover : undefined}
          onClick={() => {
            keyed.current.back = null;
            setAdding(!adding);
          }}
          data-testid="perps-layout-add"
        >
          <DeskIcon name="plus" />
        </Button>
        {presetsLeave.shown ? (
          <div
            id={popover}
            className="lo-panel lo-menu lo-presets"
            role="dialog"
            aria-label={t('New layout')}
            data-testid="perps-presets"
            ref={presetsLeave.ref}
            {...presetsLeave.marks}
          >
            {wide ? (
              <NewLayoutChoices
                create={create}
                summit={summit && startPlan}
                presets={presets}
                names={names}
                markets={markets}
                first={firstChoice}
                close={() => setAdding(false)}
              />
            ) : (
              <>
                <Button
                  ref={firstChoice}
                  tone="bare"
                  className="lo-preset-card"
                  onClick={() => create('scratch')}
                  data-testid="perps-preset-scratch"
                >
                  <span className="lo-preset-title">{t('Start from scratch')}</span>
                  <span className="lo-preset-art">
                    <ScratchArt />
                  </span>
                </Button>
                {presets.map((preset) => (
                  <Button
                    key={preset}
                    tone="bare"
                    className="lo-preset-card"
                    onClick={() => create(preset)}
                    data-testid={`perps-preset-${preset}`}
                  >
                    <span className="lo-preset-title">{names[preset]}</span>
                    <PresetArt desk={startFrom(preset, markets)} />
                  </Button>
                ))}
              </>
            )}
          </div>
        ) : null}
      </div>
      {wide ? <LayoutNotices blocked={windows?.blocked ?? false} unblock={() => windows?.unblock()} /> : null}
      <span className="sr-only" role="status">
        {said}
      </span>
      {marking ? (
        <IconDialog
          layout={marking}
          close={() => setMarking(null)}
          choose={(icon) => {
            setState((held) => ({
              ...held,
              layouts: held.layouts.map((one) => (one.id === marking.id ? { ...one, desk: withIcon(one.desk, icon) } : one)),
            }));
            setMarking(null);
          }}
        />
      ) : null}
      {renaming ? (
        <RenameDialog
          layout={renaming}
          close={() => setRenaming(null)}
          rename={(name) => {
            const next = renameLayout(state, renaming.id, name);
            if (typeof next === 'string') return next;
            setState((held) => {
              const renamed = renameLayout(held, renaming.id, name);
              return typeof renamed === 'string' ? held : renamed;
            });
            setRenaming(null);
            return null;
          }}
        />
      ) : null}
      {deleting ? (
        <Dialog title={t('Delete title', { name: deleting.name })} closeLabel={t('Close')} alert onClose={() => setDeleting(null)}>
          <p>{(wide ? w : t)(userId ? 'Delete body account' : 'Delete body')}</p>
          <div className="pd-dialog-keys">
            <Button tone="secondary" onClick={() => setDeleting(null)}>
              {t('Cancel')}
            </Button>
            <Button
              tone="down"
              onClick={() => {
                move((held) => {
                  const next = deleteLayout(held, deleting.id);
                  return typeof next === 'string' ? held : next;
                }, 'replace');
                setDeleting(null);
                requestAnimationFrame(() => focusTab(bar.current?.querySelector<HTMLElement>('.tab-pill--active')?.dataset.layout ?? ''));
              }}
              data-testid="perps-delete-confirm"
            >
              {t('Delete')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
