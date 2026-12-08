import { useState } from 'react';
import { Button, Field, Select } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { drawingsCopy, type drawingsMessages } from './copy';
import type { DrawingsApi } from './useDrawings';
import { TOOL_GROUPS, type ToolId } from './tools';
import { TEXT_SIZES, TONES, type Tone } from './model';

type Translate = (key: keyof typeof drawingsMessages, vars?: Record<string, string>) => string;

/**
 * The drawing toolbar: tool groups, undo and redo, delete, text, magnet, hide all and clear all (which asks first, in an
 * in-app dialog). Every tool is a button with its name as its label, so a test finds it by its name.
 */
export function DrawingToolbar({
  api,
  picked = false,
}: {
  api: DrawingsApi;
  /** The tools and the magnet are picked elsewhere (the perp desk's drawing menu): only what acts on the drawings shows. */
  picked?: boolean;
}) {
  const { t: copyT } = drawingsCopy.useCopy();
  const t = copyT as unknown as Translate;
  const [confirmClear, setConfirmClear] = useState(false);
  const hasDrawings = api.drawings.length > 0;

  return (
    <div
      className="dw-toolbar"
      {...(picked ? {} : { role: 'toolbar', 'aria-label': t('Drawing tools'), 'aria-orientation': 'vertical' as const })}
    >
      {(picked ? [] : TOOL_GROUPS).map((group) => (
        <div key={group.id} className="dw-group" role="group" aria-label={t(`Group ${group.id}` as keyof typeof drawingsMessages)}>
          {group.tools.map((tool) => (
            <ToolButton key={tool} tool={tool} active={api.tool === tool} onPick={() => api.setTool(tool)} t={t} />
          ))}
        </div>
      ))}

      <div className="dw-group dw-actions" role="group" aria-label={t('Drawing actions')}>
        <Button type="button" tone="secondary" size="sm" disabled={!api.canUndo} onClick={api.undo}>
          {t('Undo')}
        </Button>
        <Button type="button" tone="secondary" size="sm" disabled={!api.canRedo} onClick={api.redo}>
          {t('Redo')}
        </Button>
        <Button type="button" tone="secondary" size="sm" disabled={!api.selected} onClick={api.deleteSelected}>
          {t('Delete selected')}
        </Button>
        {picked ? null : (
          <Button
            tone="bare"
            type="button"
            className="dw-toggle"
            aria-pressed={api.magnet}
            disabled={!api.magnetAvailable}
            onClick={() => api.setMagnet(!api.magnet)}
          >
            {api.magnet ? t('Magnet on') : t('Magnet off')}
          </Button>
        )}
        <Button
          tone="bare"
          type="button"
          className="dw-toggle"
          aria-pressed={api.selected?.locked ?? false}
          disabled={!api.selected}
          onClick={() => api.selected && api.setLocked(api.selected.id, !api.selected.locked)}
        >
          {api.selected?.locked ? t('Unlock selected') : t('Lock selected')}
        </Button>
        <Button type="button" tone="secondary" size="sm" disabled={!hasDrawings} onClick={api.hideAll}>
          {api.hiddenAll ? t('Show all drawings') : t('Hide all drawings')}
        </Button>
        <Button type="button" tone="secondary" size="sm" disabled={!hasDrawings} onClick={() => setConfirmClear(true)}>
          {t('Clear all drawings')}
        </Button>
      </div>

      <Field
        className="dw-text-field"
        label={t('Text label')}
        value={api.textValue}
        onChange={(event) => api.setTextValue(event.target.value)}
        maxLength={120}
      />
      <Select
        className="dw-text-field"
        label={t('Text size label')}
        value={String(api.textSize)}
        onChange={(value) => api.setTextSize(Number(value))}
        options={TEXT_SIZES.map((size) => ({ value: String(size), label: t('Text size option', { size: String(size) }) }))}
      />
      <Select
        className="dw-text-field"
        label={t('Text colour label')}
        value={api.textTone}
        onChange={(value) => api.setTextTone(value as Tone)}
        options={TONES.map((tone) => ({ value: tone, label: t(`Colour ${tone}` as keyof typeof drawingsMessages) }))}
      />

      {!api.magnetAvailable ? <p className="dw-note">{t('Magnet blank')}</p> : null}
      <p className="dw-hint" role="status">
        {api.hint}
      </p>
      {api.notice ? (
        <p className="dw-notice" role="alert" data-code={api.noticeCode ?? undefined}>
          {api.notice}
          <Button tone="bare" type="button" className="dw-link" onClick={api.clearNotice}>
            {t('Dismiss')}
          </Button>
        </p>
      ) : null}
      {!api.saved ? (
        <p className="dw-notice" role="alert" data-testid="drawings-not-saved">
          {t('Not saved on this device')}
          <Button tone="bare" type="button" className="dw-link" onClick={api.retrySave}>
            {t('Try saving again')}
          </Button>
        </p>
      ) : null}

      {confirmClear ? (
        <Sheet
          open
          role="alertdialog"
          title={t('Clear all title')}
          description={t('Clear all body')}
          onClose={() => setConfirmClear(false)}
          footer={
            <>
              <Button tone="secondary" size="md" onClick={() => setConfirmClear(false)}>
                {t('Cancel')}
              </Button>
              <Button
                tone="primary"
                size="md"
                onClick={() => {
                  setConfirmClear(false);
                  api.clearAll();
                }}
              >
                {t('Clear all confirm')}
              </Button>
            </>
          }
        >
          {null}
        </Sheet>
      ) : null}
    </div>
  );
}

function ToolButton({ tool, active, onPick, t }: { tool: ToolId; active: boolean; onPick(): void; t: Translate }) {
  const label = t(`Tool ${tool}` as keyof typeof drawingsMessages);
  return (
    <Button tone="bare" type="button" className="dw-tool" aria-pressed={active} aria-label={label} onClick={onPick}>
      {label}
    </Button>
  );
}
