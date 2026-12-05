import { useState } from 'react';
import { Button, Menu } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { useSession } from '../../../../features/session/session';
import { perpsCopy } from '../copy';
import { DeskIcon, type DeskIconName } from '../desk-icons';
import { useLeaving } from '../leaving';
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
  if (typeof ResizeObserver === 'undefined') return;
  const watch = new ResizeObserver(reveal);
  watch.observe(strip);
  return () => watch.disconnect();
}

/**
 * The layout tabs at the start of the top bar (S10): one per layout, the shown one lit, each with its own menu (rename,
 * delete); then + opens the new-layout popover: start from scratch, or from one of the presets. + sits after the
 * tabs, outside their scrolling strip, so the popover it opens is drawn whole over the desk instead of clipped by it.
 */
export function LayoutTabs({
  state,
  setState,
  move,
  adding,
  setAdding,
  keyed,
  create,
  presets,
  names,
  markets,
  layer,
}: {
  state: PerpLayouts;
  setState: (update: PerpLayouts | ((held: PerpLayouts) => PerpLayouts)) => void;
  move: (update: (held: PerpLayouts) => PerpLayouts) => void;
  adding: boolean;
  setAdding: (open: boolean) => void;
  keyed: React.RefObject<Keyed>;
  create: (from: DeskPerpPresetId | 'scratch') => void;
  /** The presets the desk's kind offers (`presetIdsOf`). */
  presets: readonly DeskPerpPresetId[];
  names: Record<DeskPerpPresetId, string>;
  markets: Markets;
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
      <nav className="workspace-tabs lt-scroll-row" aria-label={t('Layouts')} data-testid="perps-layouts">
        {state.layouts.map((one, i) => {
          const shown = one.id === state.active;
          return (
            <div key={one.id} className={shown ? 'tab-pill tab-pill--active' : 'tab-pill'} data-testid={`perps-layout-${one.id}`}>
              <Button
                tone="bare"
                className="tab-main"
                aria-current={shown ? 'true' : undefined}
                ref={shown ? scrollShownTabIntoStrip : undefined}
                title={i < 8 ? t('Layout key', { n: i + 1 }) : undefined}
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
      <div className="pd-add">
        <Button
          ref={add}
          tone="bare"
          className="plus-btn"
          aria-label={t('New layout key')}
          title={t('New layout key')}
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
                if (typeof next !== 'string') move(() => next);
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

/** Each preset's icon on its tab; a layout started from scratch has the plain one. */
const LAYOUT_ICON: Partial<Record<string, DeskIconName>> = {
  trade: 'grid',
  'chart-focus': 'market',
  'two-charts': 'list',
  scanner: 'scan',
};
