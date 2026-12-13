import * as React from 'react';
import { Stepper } from '../components/b2-basics.js';
import { GateArea, Region, RoomFrame, WHOLE_ROOM_STATES } from './frame.js';
import type { RoomProps } from './types.js';

type Slot = React.ReactNode;
const isPro = (p: RoomProps) => p.mode === 'pro';

export interface OverviewProps extends RoomProps {
  hero: Slot;
  heroReserve?: number;
  actions?: Slot;
  needsYou?: Slot;
  rooms?: Slot;
  sections?: Slot;
  pro?: Slot;
  watching?: Slot;
}

export function OverviewTemplate(p: OverviewProps) {
  return (
    <RoomFrame {...p} template="overview" liveBefore={p.rooms}>
      <Region name="rooms" ghost="keys" live>
        {p.rooms}
      </Region>
      <div className="lt-grid lt-grid-main-side">
        <div className="lt-col-main">
          <Region name="hero" data primary ghost="figure" label="Balance" reserve={p.heroReserve}>
            {p.hero}
          </Region>
          <Region name="actions" data label="Actions" ghost="keys">
            {p.actions}
          </Region>
          <Region name="needs-you" data ghost="rows" label="Needs you">
            {p.needsYou}
          </Region>
          {isPro(p) ? (
            <Region name="pro" data ghost="chart" label="Performance">
              {p.pro}
            </Region>
          ) : null}
          <Region name="sections" data ghost="rows" label="Activity">
            {p.sections}
          </Region>
        </div>
        <div className="lt-col-side">
          <Region name="watching" data ghost="rows" label="Watching">
            {p.watching}
          </Region>
        </div>
      </div>
    </RoomFrame>
  );
}

export interface RecordListProps extends RoomProps {
  filters?: Slot;
  export?: Slot;
  summary?: Slot;
  list: Slot;
  detail?: Slot;
  detailOnly?: boolean;
  tools?: Slot;
}

export function RecordListTemplate(p: RecordListProps) {
  if (p.detailOnly) {
    return (
      <RoomFrame {...p} template="record-list">
        <div className="lt-grid lt-grid-reading">
          <Region name="detail" data primary ghost="rows" label="Details">
            {p.detail}
          </Region>
        </div>
      </RoomFrame>
    );
  }
  return (
    <RoomFrame {...p} template="record-list">
      <div className="lt-toolbar">
        <Region name="filters" ghost="keys">
          {p.filters}
        </Region>
        {isPro(p) ? <Region name="tools">{p.tools}</Region> : null}
        <Region name="export" data label="Export" ghost="keys">
          {p.export}
        </Region>
      </div>
      <Region name="summary" data ghost="figure" label="Summary">
        {p.summary}
      </Region>
      <div className={p.detail ? 'lt-grid lt-grid-list-detail' : 'lt-grid'}>
        <Region name="list" data primary ghost="rows" label="Records">
          {p.list}
        </Region>
        {p.detail ? (
          <Region name="detail" data ghost="rows" label="Details">
            {p.detail}
          </Region>
        ) : null}
      </div>
    </RoomFrame>
  );
}

export interface MonitorProps extends RoomProps {
  figures: readonly Slot[];
  chart?: Slot;
  panels?: Slot;
  explain?: Slot;
  actions?: Slot;
  pro?: Slot;
  related?: Slot;
}

export function MonitorTemplate(p: MonitorProps) {
  const figures = isPro(p) ? p.figures : p.figures.slice(0, 1);
  return (
    <RoomFrame {...p} template="monitor">
      <Region name="figures" data primary ghost="figure" label="Key figures">
        {figures.length > 0 ? (
          <div className="lt-figures" data-count={figures.length}>
            {figures.map((f, i) => (
              <div key={i} className="lt-figure-cell">
                {f}
              </div>
            ))}
          </div>
        ) : null}
      </Region>
      <Region name="actions" data label="Actions" ghost="keys">
        {p.actions}
      </Region>
      <div className="lt-grid lt-grid-main-side">
        <div className="lt-col-main">
          <Region name="chart" data ghost="chart" label="Chart">
            {p.chart}
          </Region>
          {isPro(p) ? (
            <Region name="pro" data ghost="chart" label="More charts">
              {p.pro}
            </Region>
          ) : null}
          <Region name="panels" data ghost="grid" label="Details">
            {p.panels}
          </Region>
        </div>
        <div className="lt-col-side">
          <Region name="explain" ghost="text" label="What this means">
            {p.explain}
          </Region>
          <Region name="related" data ghost="rows" label="Related">
            {p.related}
          </Region>
        </div>
      </div>
    </RoomFrame>
  );
}

export interface FlowProps extends RoomProps {
  steps?: { labels: readonly string[]; current: number };
  step: Slot;
  summary?: Slot;
  actions?: Slot;
  advanced?: Slot;
  help?: Slot;
}

function stepNow(p: FlowProps): number | null {
  if (!p.steps) return null;
  switch (p.state.kind) {
    case 'money-status':
    case 'receipt':
      return null;
    case 'empty':
      return 0;
    case 'confirm':
      return p.steps.labels.length - 1;
    default:
      return p.steps.current;
  }
}

export function FlowTemplate(p: FlowProps) {
  const current = stepNow(p);
  return (
    <RoomFrame {...p} template="flow" liveAfter={p.help}>
      {p.steps && current !== null ? <Stepper labels={p.steps.labels} current={current} /> : null}
      <div className="lt-grid lt-grid-flow">
        <div className="lt-col-main">
          <Region name="step" data primary ghost="form" label="This step">
            {p.step}
          </Region>
          {isPro(p) ? (
            <Region name="advanced" data ghost="form" label="Advanced">
              {p.advanced}
            </Region>
          ) : null}
          <Region name="actions" data ghost="keys" ghostCount={2} label="Actions">
            {p.actions}
          </Region>
        </div>
        <div className="lt-col-side">
          <Region name="summary" data ghost="rows" label="Summary">
            {p.summary}
          </Region>
          <Region name="help" live>
            {p.help}
          </Region>
        </div>
      </div>
    </RoomFrame>
  );
}

export interface SettingsProps extends RoomProps {
  index?: Slot;
  sections: Slot;
  explain?: Slot;
}

export function SettingsTemplate(p: SettingsProps) {
  return (
    <RoomFrame {...p} template="settings" gateArea>
      <div className="lt-grid lt-grid-settings">
        <Region name="index" label="Sections" ghost="rows" live>
          {p.index}
        </Region>
        <GateArea>
          <Region name="sections" data primary ghost="rows" label="Settings">
            {p.sections}
          </Region>
          <Region name="explain" ghost="text" label="What this means">
            {p.explain}
          </Region>
        </GateArea>
      </div>
    </RoomFrame>
  );
}

export interface CatalogueProps extends RoomProps {
  filters?: Slot;
  featured?: Slot;
  items: Slot;
  item?: Slot;
}

export function CatalogueTemplate(p: CatalogueProps) {
  if (p.item !== undefined) {
    return (
      <RoomFrame {...p} template="catalogue">
        <div className="lt-grid lt-grid-reading">
          <Region name="item" data primary ghost="text" label="Product">
            {p.item}
          </Region>
        </div>
      </RoomFrame>
    );
  }
  return (
    <RoomFrame {...p} template="catalogue" liveBefore={p.filters}>
      <Region name="filters" ghost="keys" live>
        {p.filters}
      </Region>
      {!isPro(p) ? (
        <Region name="featured" data ghost="figure" label="Featured">
          {p.featured}
        </Region>
      ) : null}
      <Region name="items" data primary ghost="grid" label="Products">
        {p.items}
      </Region>
    </RoomFrame>
  );
}

export interface DeskProps extends RoomProps {
  instrument: Slot;
  chart: Slot;
  book?: Slot;
  tape?: Slot;
  ticket: Slot;
  orders?: Slot;
  pairs?: Slot;
  arrangement?: { columns: readonly { region: 'pairs' | 'chart' | 'book' | 'tape'; width: string }[] };
}

const TICKET_TRACK = '16.40625rem';

function arrangedStyle(arrangement: NonNullable<DeskProps['arrangement']>): React.CSSProperties {
  const names = [...arrangement.columns.map((c) => c.region), 'ticket'];
  const row = (fill: (name: string) => string) => `'${names.map(fill).join(' ')}'`;
  const style: React.CSSProperties & Record<`--${string}`, string> = {
    '--lt-desk-columns': [...arrangement.columns.map((c) => c.width), TICKET_TRACK].join(' '),
    '--lt-desk-areas': [row(() => 'instrument'), row((n) => n), row(() => 'orders')].join(' '),
  };
  return style;
}

export function DeskTemplate(p: DeskProps) {
  const pro = isPro(p);
  if (WHOLE_ROOM_STATES.has(p.state.kind)) {
    return (
      <RoomFrame {...p} template="desk">
        <div className="lt-grid lt-grid-reading">
          <Region name="ticket" primary label="Order" />
        </div>
      </RoomFrame>
    );
  }
  return (
    <RoomFrame {...p} template="desk">
      <div
        className="lt-desk"
        data-desk={pro ? 'pro' : 'simple'}
        data-arranged={pro && p.arrangement ? '' : undefined}
        style={pro && p.arrangement ? arrangedStyle(p.arrangement) : undefined}
      >
        <Region name="instrument" data ghost="figure" label="Price">
          {p.instrument}
        </Region>
        {pro ? (
          <Region name="pairs" data ghost="rows" label="Markets">
            {p.pairs}
          </Region>
        ) : null}
        <Region name="chart" data ghost="chart" label="Chart">
          {p.chart}
        </Region>
        {pro ? (
          <Region name="book" data ghost="rows" label="Order book">
            {p.book}
          </Region>
        ) : null}
        {pro ? (
          <Region name="tape" data ghost="rows" label="Trades">
            {p.tape}
          </Region>
        ) : null}
        <Region name="ticket" data primary ghost="form" label="Order">
          {p.ticket}
        </Region>
        {pro ? (
          <Region name="orders" data ghost="rows" label="Orders and positions">
            {p.orders}
          </Region>
        ) : null}
      </div>
    </RoomFrame>
  );
}

export interface ReadingProps extends RoomProps {
  meta?: Slot;
  toc?: Slot;
  body: Slot;
  related?: Slot;
  contact?: Slot;
  footer?: Slot;
}

export function ReadingTemplate(p: ReadingProps) {
  return (
    <RoomFrame {...p} template="reading" gateArea>
      <div className="lt-grid lt-grid-reading-toc">
        <Region name="toc" data ghost="rows" label="On this page" live>
          {p.toc}
        </Region>
        <GateArea>
          <div className="lt-reading-main">
            <Region name="meta" data label="Details" ghost="text">
              {p.meta}
            </Region>
            <Region name="body" data primary ghost="text" label="Article">
              {p.body}
            </Region>
            <Region name="related" data ghost="rows" label="Related">
              {p.related}
            </Region>
          </div>
        </GateArea>
      </div>
      <Region name="contact" live>
        {p.contact}
      </Region>
      <Region name="footer">{p.footer}</Region>
    </RoomFrame>
  );
}
