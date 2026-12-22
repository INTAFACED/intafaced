import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Ellipsis, Lock, LockOpen, Trash2 } from 'lucide-react';
import { Button, DateOrInput, moveFocusByArrow } from '@intafaced/ui/lit';
import { drawingsCopy, DRAWING_TONES, type ChartHost, type DrawingsApi, type drawingsMessages, type ToolId } from '../../../charts';
import { observeResize } from '../../../../shared/outside';
import { perpsChartCopy } from './chart-copy';
import { chartTagsCopy } from './chart-tags-copy';
import { RdMark } from './redesign/icons';
import './drawing-bar.css';

const OWN_COLOURS: readonly string[] = ['long', 'short'];
const LEGENDS = '.volume-line, .st-price-labels';
const CLEAR_OF_LEGEND_PX = 8;

function sayIfOverTheLegend(bar: HTMLElement) {
  const body = bar.closest<HTMLElement>('.chart-body');
  if (!body) return;
  const from = bar.getBoundingClientRect().left - CLEAR_OF_LEGEND_PX;
  const over = [...body.querySelectorAll(LEGENDS)].some((legend) => legend.getBoundingClientRect().right > from);
  body.toggleAttribute('data-bar-over-legend', over);
}

export function DeskDrawingBar({ api, host }: { api: DrawingsApi; host: ChartHost | null }) {
  const { t } = perpsChartCopy.useCopy();
  const { t: tags } = chartTagsCopy.useCopy();
  const { t: copyD } = drawingsCopy.useCopy();
  const [moreFor, setMoreFor] = useState<string | null>(null);
  const d = copyD as (key: keyof typeof drawingsMessages | `Tool ${ToolId}` | `Kind ${string}`) => string;
  const redrawTheChart = useCallback(
    (bar: HTMLDivElement | null) => {
      if (!bar || !host) return;
      const body = bar.closest<HTMLElement>('.chart-body');
      const redraw = () => {
        if (host.element.isConnected) host.chart.applyOptions({});
      };
      const settle = () => {
        sayIfOverTheLegend(bar);
        redraw();
      };
      const stops = [observeResize(bar, settle), observeResize(host.element, settle)];
      return () => {
        stops.forEach((stop) => stop());
        body?.removeAttribute('data-bar-over-legend');
        redraw();
      };
    },
    [host],
  );
  const stage = host?.element.parentElement;
  const placing = api.tool !== 'cursor';
  const chosen = placing ? null : api.selected;
  if (!stage || (!placing && !chosen)) return null;
  return createPortal(
    <div
      ref={redrawTheChart}
      className="db-bar"
      role="toolbar"
      aria-label={chosen ? t('Drawing chosen', { name: d(`Kind ${chosen.kind}`) }) : t('Drawing now', { name: d(`Tool ${api.tool}`) })}
      data-testid="perps-drawing-bar"
      data-placing={placing ? '' : undefined}
      data-more={chosen && moreFor === chosen.id ? '' : undefined}
      onKeyDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) moveFocusByArrow(event);
      }}
    >
      {chosen ? (
        <>
          <span className="db-name" title={d(`Kind ${chosen.kind}`)}>
            {d(`Kind ${chosen.kind}`)}
          </span>
          <Button
            tone="bare"
            className="icon-btn db-key db-more"
            aria-label={tags('Drawing more')}
            title={tags('Drawing more')}
            aria-expanded={moreFor === chosen.id}
            onClick={() => setMoreFor(moreFor === chosen.id ? null : chosen.id)}
          >
            <Ellipsis size={14} aria-hidden />
          </Button>
          <span className="db-extra">
            {OWN_COLOURS.includes(chosen.kind)
              ? null
              : DRAWING_TONES.map((tone) => (
                  <Button
                    key={tone}
                    tone="bare"
                    className="db-tone"
                    data-ink={tone === 'accent' && chosen.kind === 'anchoredVwap' ? 'average' : tone}
                    aria-label={t(`Colour ${tone}`)}
                    title={t(`Colour ${tone}`)}
                    aria-pressed={chosen.tone === tone}
                    disabled={chosen.locked}
                    onClick={() => api.setTone(chosen.id, tone)}
                  />
                ))}
            {chosen.kind === 'text' ? (
              <DateOrInput
                key={`${chosen.id}:${chosen.text ?? ''}`}
                type="text"
                className="cc-comp-input db-text"
                aria-label={t('Drawing text')}
                defaultValue={chosen.text ?? ''}
                maxLength={120}
                disabled={chosen.locked}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
                onBlur={(event) => {
                  if (event.currentTarget.value !== (chosen.text ?? '')) api.setText(chosen.id, event.currentTarget.value);
                }}
              />
            ) : null}
            {chosen.kind === 'anchoredVwap'
              ? ([-1, 1] as const).map((by) => (
                  <Button
                    key={by}
                    tone="bare"
                    className="icon-btn db-key"
                    aria-label={d(by < 0 ? 'Start earlier' : 'Start later')}
                    title={d(by < 0 ? 'Start earlier' : 'Start later')}
                    disabled={chosen.locked}
                    onClick={() => api.moveStart(chosen.id, by)}
                  >
                    {by < 0 ? <ChevronLeft size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                  </Button>
                ))
              : null}
            <Button
              tone="bare"
              className="icon-btn db-key"
              aria-label={d(chosen.locked ? 'Unlock drawing' : 'Lock drawing')}
              title={d(chosen.locked ? 'Unlock drawing' : 'Lock drawing')}
              aria-pressed={chosen.locked}
              onClick={() => api.setLocked(chosen.id, !chosen.locked)}
            >
              {chosen.locked ? <Lock size={14} aria-hidden /> : <LockOpen size={14} aria-hidden />}
            </Button>
          </span>
          <Button
            tone="bare"
            className="icon-btn db-key"
            aria-label={d('Delete drawing')}
            title={d('Delete drawing')}
            disabled={chosen.locked}
            onClick={() => api.remove(chosen.id)}
          >
            <Trash2 size={14} aria-hidden />
          </Button>
          {api.notice ? (
            <span className="db-hint" role="status">
              {api.notice}
            </span>
          ) : null}
        </>
      ) : (
        <>
          <span className="db-name" title={d(`Tool ${api.tool}`)}>
            {d(`Tool ${api.tool}`)}
          </span>
          <span className="db-hint" role="status">
            {api.notice ?? api.hint}
          </span>
          {api.tool === 'anchoredVwap' ? (
            <Button tone="quiet" size="sm" onClick={api.startInView}>
              {d('Start at middle')}
            </Button>
          ) : null}
          <Button
            tone="bare"
            className="icon-btn db-key"
            aria-label={t('Stop drawing')}
            title={t('Stop drawing')}
            onClick={() => api.setTool('cursor')}
          >
            <RdMark name="remove" size={14} />
          </Button>
        </>
      )}
    </div>,
    stage,
  );
}
