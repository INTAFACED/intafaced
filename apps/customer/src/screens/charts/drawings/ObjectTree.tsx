import { useState, type ReactNode } from 'react';
import { Eye, EyeOff, Lock, LockOpen, Trash2 } from 'lucide-react';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import { Button } from '@intafaced/ui/lit';
import { usePreferences } from '../../../shared/preferences';
import { zoneName } from '../../trade/desk/time';
import { drawingsCopy, drawingsMessages } from './copy';
import { isVisible, SIZE_DEFAULT, TEXT_SIZES, TONES, type Drawing, type Tone } from './model';
import type { DrawingsApi } from './useDrawings';

type Translate = (key: keyof typeof drawingsMessages, vars?: Record<string, string>) => string;

function barTimeText(seconds: number, timeZone: string | undefined): string {
  const parts = dateTimeFormatter(
    {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
      timeZone,
    },
    'en-CA',
  ).formatToParts(seconds * 1000);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')} ${part('timeZoneName')}`;
}

/**
 * Every drawing on the chart, with its bar times and decimal prices, so a test can read the exact stored values. The
 * chart's indicators list themselves in the slot above the drawings (the studies bar fills it through `onIndicatorsSlot`).
 */
export function ObjectTree({ api, onIndicatorsSlot }: { api: DrawingsApi; onIndicatorsSlot?: (slot: HTMLElement | null) => void }) {
  const { t: copyT } = drawingsCopy.useCopy();
  const t = copyT as unknown as Translate;
  const { drawings, doc } = api;
  const rows = [...drawings].reverse();

  return (
    <section className="dw-tree" aria-label={t('Object tree')} data-testid="object-tree">
      <h2 className="dw-tree-title">{t('Object tree')}</h2>
      {onIndicatorsSlot ? (
        <>
          <p className="dw-note">{t('Object tree lead')}</p>
          <div className="dw-tree-slot" ref={onIndicatorsSlot} />
        </>
      ) : null}

      {drawings.length === 0 ? <p className="dw-note">{t('Object tree empty')}</p> : null}

      {doc.groups.length > 0 ? (
        <ul className="dw-groups">
          {doc.groups.map((group) => {
            const members = drawings.filter((d) => d.groupId === group.id).length;
            return (
              <li key={group.id} className="dw-row" data-group-id={group.id} data-hidden={group.hidden || undefined}>
                <span className="dw-row-name">
                  {group.name} <span className="dw-note">({members})</span>
                </span>
                <button type="button" className="dw-link" aria-pressed={group.hidden} onClick={() => api.toggleGroupHidden(group.id)}>
                  {group.hidden ? t('Show group') : t('Hide group')}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <ul className="dw-rows" aria-label={t('Object tree')}>
        {rows.map((drawing, index) => (
          <DrawingRow key={drawing.id} drawing={drawing} number={rows.length - index} api={api} t={t} visible={isVisible(doc, drawing)} />
        ))}
      </ul>

      {api.checked.length > 0 ? (
        <button type="button" className="dw-link" onClick={api.groupChecked}>
          {t('Group selected')} ({api.checked.length})
        </button>
      ) : null}
    </section>
  );
}

function DrawingRow({
  drawing,
  number,
  api,
  t,
  visible,
}: {
  drawing: Drawing;
  number: number;
  api: DrawingsApi;
  t: Translate;
  visible: boolean;
}) {
  const kind = t(`Kind ${drawing.kind}` as keyof typeof drawingsMessages);
  const name = t('Drawing name', { kind, n: String(number) });
  const selected = api.selectedId === drawing.id;
  const [levelText, setLevelText] = useState<string | null>(null);
  const zone = zoneName(usePreferences().timeZone);
  const points = drawing.points.map((p) => `${barTimeText(p.time, zone)} · ${p.price}`).join(' | ');
  const figures = api.figures(drawing);
  const hasLevels = drawing.kind === 'fib' || drawing.kind === 'fibExtension';
  const hasText = drawing.kind === 'text';

  return (
    <li
      className="dw-row"
      data-drawing-id={drawing.id}
      data-kind={drawing.kind}
      data-selected={selected || undefined}
      data-visible={visible}
      data-pane={drawing.pane ?? 0}
      {...(hasText ? { 'data-size': drawing.size ?? SIZE_DEFAULT, 'data-tone': drawing.tone } : {})}
    >
      <label className="dw-check">
        <input
          type="checkbox"
          aria-label={t('Check drawing', { name })}
          checked={api.checked.includes(drawing.id)}
          onChange={() => api.toggleChecked(drawing.id)}
        />
      </label>
      <button type="button" className="dw-row-name" aria-pressed={selected} onClick={() => api.select(selected ? null : drawing.id)}>
        {name}
      </button>
      <div className="dw-keys">
        <RowKey label={drawing.hidden ? t('Show drawing') : t('Hide drawing')} onClick={() => api.setHidden(drawing.id, !drawing.hidden)}>
          {!drawing.hidden ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
        </RowKey>
        <RowKey label={drawing.locked ? t('Unlock drawing') : t('Lock drawing')} onClick={() => api.setLocked(drawing.id, !drawing.locked)}>
          {drawing.locked ? <Lock size={14} aria-hidden /> : <LockOpen size={14} aria-hidden />}
        </RowKey>
        <RowKey label={t('Delete drawing')} disabled={drawing.locked} onClick={() => api.remove(drawing.id)}>
          <Trash2 size={14} aria-hidden />
        </RowKey>
      </div>
      <div className="dw-more">
        <span className="dw-note" data-testid="drawing-pane">
          {drawing.pane ? t('On pane', { n: String(drawing.pane) }) : t('On price pane')}
        </span>
        <span className="dw-points" data-testid="drawing-points">
          {points}
        </span>
        {figures.length > 0 ? (
          <ul className="dw-figures" data-testid="drawing-figures">
            {figures.map((line, i) => (
              <li key={`${i}-${line}`}>{line}</li>
            ))}
          </ul>
        ) : null}
        {hasText ? (
          <label className="dw-inline">
            <span>{t('Text label')}</span>
            <input
              key={`text-${drawing.id}-${drawing.text ?? ''}`}
              defaultValue={drawing.text ?? ''}
              maxLength={120}
              disabled={drawing.locked}
              onBlur={(event) => {
                if (event.currentTarget.value !== (drawing.text ?? '')) api.setText(drawing.id, event.currentTarget.value);
              }}
            />
          </label>
        ) : null}
        {hasText ? (
          <div className="dw-inline">
            <label>
              <span>{t('Text size label')}</span>
              <select
                value={String(drawing.size ?? SIZE_DEFAULT)}
                disabled={drawing.locked}
                onChange={(event) => api.setSize(drawing.id, Number(event.target.value))}
              >
                {TEXT_SIZES.map((size) => (
                  <option key={size} value={String(size)}>
                    {t('Text size option', { size: String(size) })}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('Text colour label')}</span>
              <select
                value={drawing.tone}
                disabled={drawing.locked}
                onChange={(event) => api.setTone(drawing.id, event.target.value as Tone)}
              >
                {TONES.map((tone) => (
                  <option key={tone} value={tone}>
                    {t(`Colour ${tone}` as keyof typeof drawingsMessages)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
        {hasLevels ? (
          <div className="dw-inline">
            <label>
              <span>{t('Levels label')}</span>
              <input
                value={levelText ?? (drawing.levels ?? []).join(', ')}
                disabled={drawing.locked}
                onChange={(event) => setLevelText(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="dw-link"
              disabled={drawing.locked || levelText === null}
              onClick={() => {
                api.setLevels(
                  drawing.id,
                  (levelText ?? '').split(',').filter((v) => v.trim() !== ''),
                );
                setLevelText(null);
              }}
            >
              {t('Save levels')}
            </button>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function RowKey({ label, ...rest }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return <Button tone="bare" className="dw-key" aria-label={label} title={label} {...rest} />;
}
