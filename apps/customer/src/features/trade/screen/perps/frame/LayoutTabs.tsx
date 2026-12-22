import type { Plan } from '../../summit/desk-plan';
import { useState } from 'react';
import { Button, Menu } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { useSession } from '../../../../session';
import { observeResize } from '../../../../../shared/outside';
import { perpsCopy } from '../copy';
import { DeskIcon, type DeskIconName } from '../desk-icons';
import { useLeaving } from '../leaving';
import { MODIFIERS } from '../modifier-keys';
import { usePopover } from '../popover';
import {
  deleteLayout,
  renameLayout,
  startFrom,
  switchTo,
  type DeskPerpPresetId,
  type Markets,
  type PerpLayout,
  type PerpLayouts,
} from '../layouts';
import { RenameDialog } from './RenameDialog';
import type { Keyed } from './frame-keys';
import { PresetArt, ScratchArt } from './preset-art';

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
    for (const tab of strip.querySelectorAll<HTMLElement>(':scope > .tab-pill')) {
      const at = tab.getBoundingClientRect();
      tab.toggleAttribute('data-cut', at.left < box.left - 0.5 || at.right > box.right + 0.5);
    }
  };
  const fit = () => {
    markCut();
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
  windows?: { open: (layout: string) => void; disconnect: (() => void) | null } | null;
  layer: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = perpsCopy.useCopy();
  const { userId } = useSession();
  const [renaming, setRenaming] = useState<PerpLayout | null>(null);
  const [deleting, setDeleting] = useState<PerpLayout | null>(null);
  const { id: popover, key: add } = usePopover(adding, () => {
    const { back } = keyed.current;
    keyed.current.back = null;
    setAdding(false);
    if (back === null) return;
    if (back === document.body || !back.isConnected) (document.activeElement as HTMLElement | null)?.blur();
    else back.focus();
  });
  const presetsLeave = useLeaving(adding || null);
  return (
    <div className="pd-layouts">
      <nav
        className="workspace-tabs lt-scroll-row"
        data-window-tabs={windows ? true : undefined}
        aria-label={t('Layouts')}
        data-testid="perps-layouts"
        ref={fitLayoutStrip}
      >
        {state.layouts.map((one, i) => {
          const shown = one.id === state.active;
          return (
            <div key={one.id} className={shown ? 'tab-pill tab-pill--active' : 'tab-pill'} data-testid={`perps-layout-${one.id}`}>
              <Button
                tone="bare"
                className="tab-main"
                aria-current={shown ? 'true' : undefined}
                ref={shown ? scrollShownTabIntoStrip : undefined}
                title={one.name}
                data-tip-keys={i < 8 ? `${MODIFIERS.alt} ${i + 1}` : undefined}
                onClick={() => move((held) => switchTo(held, one.id))}
              >
                <DeskIcon name={LAYOUT_ICON[one.desk.preset ?? ''] ?? 'layout'} />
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
                  {
                    key: 'delete',
                    label: state.layouts.length > 1 ? t('Delete layout') : t('Delete layout last'),
                    disabled: state.layouts.length === 1,
                    onSelect: () => setDeleting(one),
                    testId: `perps-delete-${one.id}`,
                  },
                  ...(windows
                    ? [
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
                ]}
              />
            </div>
          );
        })}
      </nav>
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
            <Button
              ref={(el) => {
                keyed.current.first = el;
                if (el && keyed.current.focusFirst) {
                  keyed.current.focusFirst = false;
                  el.focus();
                }
              }}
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
            {summit && (
              <div className="sm-plan-choices">
                <Button tone="bare" onClick={() => summit('trade')} data-testid="perps-preset-summit">
                  {t('Summit')}
                </Button>
                <Button tone="bare" onClick={() => summit('focus')} data-testid="perps-preset-focus">
                  {t('Linked charts')}
                </Button>
                <Button tone="bare" onClick={() => summit('timeframes')} data-testid="perps-preset-timeframes">
                  {t('Summit timeframes')}
                </Button>
                <div>
                  {Array.from({ length: 8 }, (_, i) => (
                    <Button
                      key={i}
                      tone="bare"
                      aria-label={t('Summit charts', { count: i + 1 })}
                      data-testid={'perps-preset-charts-' + (i + 1)}
                      onClick={() => summit(i + 1)}
                    >
                      {i + 1}
                    </Button>
                  ))}
                </div>
              </div>
            )}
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
          </div>
        ) : null}
      </div>
      {renaming ? (
        <RenameDialog
          layout={renaming}
          close={() => setRenaming(null)}
          rename={(name) => {
            const next = renameLayout(state, renaming.id, name);
            if (typeof next === 'string') return next;
            setState(next);
            setRenaming(null);
            return null;
          }}
        />
      ) : null}
      {deleting ? (
        <Dialog title={t('Delete title', { name: deleting.name })} closeLabel={t('Close')} alert onClose={() => setDeleting(null)}>
          <p>{t(userId ? 'Delete body account' : 'Delete body')}</p>
          <div className="pd-dialog-keys">
            <Button tone="secondary" onClick={() => setDeleting(null)}>
              {t('Cancel')}
            </Button>
            <Button
              tone="down"
              onClick={() => {
                const next = deleteLayout(state, deleting.id);
                if (typeof next !== 'string') move(() => next, 'replace');
                setDeleting(null);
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

const LAYOUT_ICON: Partial<Record<string, DeskIconName>> = {
  trade: 'grid',
  'chart-focus': 'market',
  'two-charts': 'list',
  scanner: 'scan',
};
