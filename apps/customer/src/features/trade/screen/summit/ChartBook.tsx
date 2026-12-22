import { useState, type RefObject } from 'react';
import { PortalContainer } from '@intafaced/ui/lit';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import { useEventListener } from '../../../../shared/outside';
import type { VenueMarket } from '../../venue-api';
import type { ChartLayers } from '../futures/desk-parts';
import { Depth } from './Depth';
import { DepthTape } from './DepthTape';
import type { DepthChoice, TapeChoice } from './depth-choice';
import { depthCopy } from './depth-copy';

export function ChartBook({
  id,
  market,
  venueName,
  layers,
  hidden,
  layer,
  over,
  foot,
}: {
  id: string;
  market: VenueMarket;
  venueName: string;
  layers: ChartLayers;
  hidden: boolean;
  layer: RefObject<HTMLElement | null>;
  over: (() => void) | null;
  foot: boolean;
}) {
  const { t } = depthCopy.useCopy();
  const [tab, setTab] = useState<'book' | 'tape'>('book');
  const [depth, keepDepth] = useState<DepthChoice | null>(null);
  const [tape, keepTape] = useState<TapeChoice | null>(null);
  const part = { market, venueName, layers, inChart: true };
  const tabs = `${id}-tabs`;
  useEventListener<KeyboardEvent>(over && !hidden ? window : null, 'keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !(event.target instanceof Element)) return;
    const chart = document.getElementById(id)?.closest('.chart-panel');
    if (!chart?.contains(event.target) || event.target.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return;
    event.preventDefault();
    over?.();
    chart.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`)?.focus();
  });
  return (
    <aside
      className="pdc-book dp-in-chart"
      id={id}
      aria-label={t('Chart book')}
      data-testid="venue-book-tape"
      data-lit-tabs="head"
      data-over={over ? (foot ? 'foot' : 'whole') : undefined}
      hidden={hidden}
    >
      {hidden ? null : (
        <PortalContainer container={layer}>
          <Tabs
            id={tabs}
            items={[
              { value: 'book', label: t('Book and trades') },
              { value: 'tape', label: t('Last trades') },
            ]}
            value={tab}
            onChange={(next) => setTab(next === 'tape' ? 'tape' : 'book')}
          />
          <TabPanel id={tabs} value="book" current={tab}>
            <Depth {...part} id={`${id}-book`} kept={depth} keep={keepDepth} />
          </TabPanel>
          <TabPanel id={tabs} value="tape" current={tab}>
            <DepthTape {...part} id={`${id}-tape`} kept={tape} keep={keepTape} />
          </TabPanel>
        </PortalContainer>
      )}
    </aside>
  );
}
