import { useState, type RefObject } from 'react';
import { PortalContainer } from '@intafaced/ui/lit';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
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
}: {
  id: string;
  market: VenueMarket;
  venueName: string;
  layers: ChartLayers;
  hidden: boolean;
  layer: RefObject<HTMLElement | null>;
}) {
  const { t } = depthCopy.useCopy();
  const [tab, setTab] = useState<'book' | 'tape'>('book');
  const [depth, keepDepth] = useState<DepthChoice | null>(null);
  const [tape, keepTape] = useState<TapeChoice | null>(null);
  const part = { market, venueName, layers, inChart: true };
  const tabs = `${id}-tabs`;
  return (
    <aside
      className="pdc-book dp-in-chart"
      id={id}
      aria-label={t('Chart book')}
      data-testid="venue-book-tape"
      data-lit-tabs="head"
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
