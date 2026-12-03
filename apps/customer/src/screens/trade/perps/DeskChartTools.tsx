import { useCallback, useContext, useState } from 'react';
import { Button, PortalContainer } from '@intafaced/ui/lit';
import { X } from 'lucide-react';
import type { Candle } from '../../../data/types';
import { useSession } from '../../../features/session/session';
import type { ChartHost } from '../../charts/chart-host';
import { CompareTools } from '../../charts/CompareTools';
import { DrawingsLayer } from '../../charts/drawings/DrawingsLayer';
import type { DrawingLimits } from '../../charts/drawings/model';
import { FEATURESETS } from '../../charts/featureset';
import { ownerValue, useChartOwnerCounts } from '../../charts/owner-values';
import { StudiesBar } from '../../charts/studies/StudiesBar';
import { storeKey } from '../../charts/studies/model';
import { TemplatesMenu } from '../../charts/TemplatesMenu';
import { planTemplate, readStudies, type ChartTemplate, type TemplateRefusal } from '../../charts/templates';
import { ChartLookContext, withChartLook } from '../../charts/chart-look';
import { DESK_CHART_MODES } from '@intafaced/contracts/desk-settings-preferences';
import { templatesCopy } from '../../charts/templates-copy';
import type { ChartInterval } from '../chart/candles';
import type { DeskMarket } from '../desk/market';
import { perpsChartCopy } from './chart-copy';
import { comparisonsOf, drawingsOf, withComparisons, withDrawings } from './desk-chart-record';
import { useDeskSettingsRecord } from './desk-settings';

/** The perp desk's chart parts: the workbench's studies, drawings and templates, on candles (charts-desk-embed-feed-ops-018). */
export const PERP_DESK = FEATURESETS['perp-desk'];
/** The key the desk's studies are kept under on this device, beside the workbenches' own. */
const STUDIES_AT = 'perp-desk';

export type DeskChartMenu = 'drawings' | 'studies' | 'compare';

type Applied =
  { name: string; count: number; placed: number; keptFor: string | null; kept: number } | { refused: TemplateRefusal | 'Not saved' };

/**
 * What the perp desk's chart draws from the chart workbench, each in a menu opened from the panel's head: the indicators
 * (the workbench's studies bar, with chart templates in its head), the comparisons (the workbench's compare tools, the
 * compared markets kept with the account) and the drawing tools with undo (the drawings kept with the account). Every part
 * stays mounted while its menu is closed, so what it draws stays on the chart; a closed menu is only folded away.
 */
export function DeskChartTools({
  idPrefix,
  layer,
  host,
  bars,
  market,
  markets,
  interval,
  open,
  onClose,
}: {
  /** Each menu's id starts with this (the panel's own `useId`), so two chart panels on one desk never repeat one. */
  idPrefix: string;
  /** The desk's overlay layer, inside its palette: the workbench parts' popovers and dialogs are drawn there. */
  layer: React.RefObject<HTMLDivElement | null>;
  host: ChartHost | null;
  bars: readonly Candle[];
  market: DeskMarket;
  markets: readonly DeskMarket[];
  interval: ChartInterval;
  open: DeskChartMenu | null;
  onClose: () => void;
}) {
  const { t } = perpsChartCopy.useCopy();
  const { t: tt } = templatesCopy.useCopy();
  const { userId } = useSession();
  const symbol = market.symbol;
  const { record, change } = useDeskSettingsRecord();
  const { mode } = useContext(ChartLookContext);
  const owner = useChartOwnerCounts();
  const drawingCap = ownerValue(owner, 'drawingCap');
  const brushCap = ownerValue(owner, 'brushPointCap');
  const limits: DrawingLimits = {
    drawingCap: drawingCap.ok ? drawingCap.value : null,
    drawingWhy: drawingCap.ok ? undefined : drawingCap.why,
    brushPointCap: brushCap.ok ? brushCap.value : null,
    brushWhy: brushCap.ok ? undefined : brushCap.why,
  };
  const [nonce, setNonce] = useState(0);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [compareNote, setCompareNote] = useState<string | null>(null);
  const studiesKey = storeKey(userId, STUDIES_AT);
  const kept = record.status === 'ready' ? record.value : null;

  const saveDrawings = useCallback(
    async (doc: Parameters<typeof withDrawings>[2]) => (await change((value) => withDrawings(value, symbol, doc))).ok,
    [change, symbol],
  );
  const setCompared = async (next: string[]) => {
    const written = await change((value) => withComparisons(value, symbol, next));
    setCompareNote(written.ok ? null : t('Comparisons not saved', { code: written.code }));
  };

  const applyTemplate = async (template: ChartTemplate) => {
    if (!kept) return setApplied({ refused: 'Not saved' });
    const plan = planTemplate(template, {
      features: PERP_DESK,
      studies: readStudies(studiesKey),
      symbol,
      drawings: drawingsOf(kept, symbol),
      drawingCap: limits.drawingCap,
    });
    if ('refused' in plan) return setApplied({ refused: plan.refused });
    try {
      localStorage.setItem(studiesKey, JSON.stringify(plan.studies));
    } catch {
      return setApplied({ refused: 'Not drawable' });
    }
    const doc = plan.placing?.doc;
    const drawn = DESK_CHART_MODES.find((one) => one === plan.style.mode) ?? mode;
    if (doc || drawn !== mode) {
      const written = await change((value) => {
        const styled = drawn === mode ? value : withChartLook(value, { mode: drawn });
        return doc ? withDrawings(styled, symbol, doc) : styled;
      });
      if (!written.ok) return setApplied({ refused: 'Not saved' });
    }
    setNonce((n) => n + 1);
    setApplied({ name: template.name, count: plan.count, placed: plan.placing?.placed ?? 0, keptFor: plan.keptFor, kept: plan.kept });
  };

  const head = (menu: DeskChartMenu, title: string, extra?: React.ReactNode) => (
    <header className="pdc-fly-head">
      <h2 className="pdc-fly-title" id={`${idPrefix}-${menu}-title`}>
        {title}
      </h2>
      {extra}
      <Button
        tone="quiet"
        size="sm"
        aria-label={t('Close menu', { menu: title })}
        title={t('Close menu', { menu: title })}
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </Button>
    </header>
  );
  const fly = (menu: DeskChartMenu) => {
    const shown = open === menu;
    return {
      id: `${idPrefix}-${menu}`,
      className: 'pdc-fly',
      role: shown ? 'dialog' : undefined,
      'aria-labelledby': shown ? `${idPrefix}-${menu}-title` : undefined,
      'data-testid': `perps-fly-${menu}`,
      hidden: !shown,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      },
    };
  };

  return (
    <PortalContainer container={layer}>
      <div {...fly('studies')}>
        {head(
          'studies',
          t('Indicators title'),
          PERP_DESK.templates ? (
            <TemplatesMenu
              current={() => ({
                studies: readStudies(studiesKey),
                style: mode,
                scheme: 'standard',
                drawings: kept ? { symbol, doc: drawingsOf(kept, symbol) } : undefined,
              })}
              onApply={(template) => void applyTemplate(template)}
            />
          ) : null,
        )}
        {applied ? (
          <p
            role="status"
            className="lt-note pdc-fly-note"
            data-testid="perps-template"
            data-why={'refused' in applied ? applied.refused : undefined}
          >
            {'refused' in applied
              ? applied.refused === 'Not saved'
                ? t('Template not saved')
                : applied.refused === 'Drawings over cap'
                  ? tt('Drawings over cap', { cap: String(limits.drawingCap ?? '') })
                  : tt(applied.refused)
              : [
                  tt('Applied', { name: applied.name, count: applied.count }),
                  applied.placed > 0 ? tt('Drawings placed', { count: applied.placed }) : '',
                  applied.keptFor ? tt('Drawings kept for', { count: applied.kept, symbol: applied.keptFor }) : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
          </p>
        ) : null}
        <div className="pdc-fly-body">
          {PERP_DESK.studies ? (
            <StudiesBar key={`studies:${nonce}`} host={host} market={market} interval={interval} bars={bars} workbench={STUDIES_AT} />
          ) : null}
        </div>
      </div>

      <div {...fly('compare')}>
        {head('compare', t('Comparisons title'))}
        <div className="pdc-fly-body">
          <CompareTools
            host={host}
            market={market}
            markets={markets}
            interval={interval}
            style={mode}
            bars={bars}
            percent={false}
            compared={kept ? comparisonsOf(kept, symbol) : undefined}
            onCompared={kept ? (next) => void setCompared(next) : undefined}
          />
          {compareNote ? (
            <p role="status" className="lt-note" data-testid="perps-compare-not-saved">
              {compareNote}
            </p>
          ) : null}
        </div>
      </div>

      <div {...fly('drawings')}>
        {head('drawings', t('Drawing tools title'))}
        {record.status === 'loading' ? (
          <p role="status" className="lt-note pdc-fly-note">
            {t('Reading your drawings')}
          </p>
        ) : record.status === 'failed' ? (
          <p role="status" className="lt-note pdc-fly-note" data-testid="perps-drawings-unread">
            {t('Drawings not read')}{' '}
            <Button tone="quiet" size="sm" onClick={record.reload}>
              {t('Try again')}
            </Button>
          </p>
        ) : PERP_DESK.drawings ? (
          <div className="pdc-fly-body" data-testid="perps-drawing-tools">
            <DrawingsLayer
              key={`drawings:${symbol}:${nonce}`}
              host={host}
              bars={bars}
              workbench={STUDIES_AT}
              symbol={symbol}
              tickSize={market.tickSize}
              limits={limits}
              account={kept ? { doc: drawingsOf(kept, symbol), save: saveDrawings } : undefined}
            />
          </div>
        ) : null}
      </div>
    </PortalContainer>
  );
}
