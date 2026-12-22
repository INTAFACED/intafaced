import type { ReactNode } from 'react';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { belowOf } from '../layouts';

const WIDTH = 144;
const HEIGHT = 46;
const GAP = 2;
const TEXT = 'var(--ds-summit-secondary)';
const UP = 'var(--market-up-text)';
const DOWN = 'var(--market-down-text)';
const PART = 0.65;
const ROW = 5;
const CANDLE = 5;

const WALK = [
  0.62, 0.55, 0.6, 0.46, 0.52, 0.4, 0.47, 0.33, 0.38, 0.24, 0.31, 0.2, 0.28, 0.36, 0.3, 0.44, 0.39, 0.52, 0.47, 0.6, 0.54, 0.68, 0.61, 0.5,
  0.56, 0.42, 0.48, 0.35, 0.29, 0.37, 0.26, 0.33, 0.45, 0.41, 0.55, 0.63, 0.57, 0.7, 0.64, 0.51, 0.45, 0.53, 0.38, 0.43, 0.3, 0.22, 0.29,
  0.18,
] as const;
const priceAt = (step: number) => WALK[step % WALK.length]!;

interface Room {
  x: number;
  y: number;
  w: number;
  h: number;
}
const Ink = ({ d, ink = TEXT, sides }: { d: string; ink?: string; sides?: boolean }) => (
  <path d={d} fill="none" stroke={ink} strokeOpacity={sides ? PART : 0.7} vectorEffect="non-scaling-stroke" />
);

function Candles({ x, y, w, h }: Room) {
  const count = Math.max(2, Math.floor((w - 4) / CANDLE));
  const at = (step: number) => y + 4 + priceAt(step) * (h - 8);
  return Array.from({ length: count }, (_, i) => {
    const [open, close] = [at(i), at(i + 1)];
    const ink = close < open ? UP : DOWN;
    const left = x + 2 + i * CANDLE;
    return (
      <g key={i} opacity={PART}>
        <path
          d={`M${left + 1.5} ${Math.max(y + 1, Math.min(open, close) - 2)}V${Math.min(y + h - 1, Math.max(open, close) + 2)}`}
          stroke={ink}
          vectorEffect="non-scaling-stroke"
        />
        <rect x={left} y={Math.min(open, close)} width="3" height={Math.max(1, Math.abs(open - close))} fill={ink} />
      </g>
    );
  });
}

function Price({ x, y, w, h }: Room, from: number) {
  const steps = Math.max(3, Math.round((w - 4) / 5));
  const points = Array.from(
    { length: steps + 1 },
    (_, i) => `${(x + 2 + (i * (w - 4)) / steps).toFixed(1)} ${(y + 2 + priceAt(from + i) * (h - 4)).toFixed(1)}`,
  );
  return <Ink d={`M${points.join('L')}`} />;
}

function Rows({ x, y, w, h }: Room, side?: 'first' | 'last') {
  const rows = Math.max(1, Math.floor((h - 2) / ROW));
  const first = Math.min(10, w * 0.4);
  const last = Math.min(8, w * 0.28);
  const lines = Array.from({ length: rows }, (_, i) => y + 3.5 + i * ROW);
  const column = (part: 'first' | 'last', keep: (i: number) => boolean) =>
    lines
      .filter((_, i) => keep(i))
      .map((at) => (part === 'first' ? `M${x + 2} ${at}h${first}` : `M${x + w - 2 - last} ${at}h${last}`))
      .join('');
  const falls = (i: number) => i % 3 === 2;
  return (
    <>
      {side === 'first' ? null : <Ink d={column('first', () => true)} />}
      {side === 'last' ? null : <Ink d={column('last', () => true)} />}
      {side ? <Ink d={column(side, (i) => !falls(i))} ink={UP} sides /> : null}
      {side ? <Ink d={column(side, falls)} ink={DOWN} sides /> : null}
    </>
  );
}

function Wedge({ x, y, w, h }: Room) {
  const right = x + w - 1;
  const most = w - 4;
  const middle = y + h / 2;
  return (
    <g fillOpacity={PART}>
      <path d={`M${right} ${y + 1}h${-most}L${right - 1} ${middle - 1.5}h1z`} fill={DOWN} />
      <path d={`M${right} ${y + h - 1}h${-most}L${right - 1} ${middle + 1.5}h1z`} fill={UP} />
    </g>
  );
}

function Order({ x, y, w, h }: Room) {
  const half = (w - 5) / 2;
  const fields = Math.max(1, Math.min(3, Math.floor((h - 8) / 7)));
  return (
    <>
      <rect x={x + 2} y={y + 2} width={half} height="3" fill={UP} fillOpacity={PART} />
      <rect x={x + 3 + half} y={y + 2} width={half} height="3" fill="var(--ds-summit-border-strong)" />
      <Ink d={Array.from({ length: fields }, (_, i) => `M${x + 2} ${y + 10.5 + i * 7}h${w - 4}`).join('')} />
    </>
  );
}

function Value(room: Room, from: number) {
  const top = Math.min(8, room.h / 3);
  return (
    <>
      <Ink d={`M${room.x + 2} ${room.y + 3.5}h${Math.min(16, room.w * 0.5)}`} />
      {room.h < 12 ? null : Price({ ...room, y: room.y + top, h: room.h - top }, from)}
    </>
  );
}

function Results({ x, y, w, h }: Room) {
  const bars = Math.max(3, Math.floor((w - 4) / 5));
  const zero = y + h * 0.6;
  return Array.from({ length: bars }, (_, i) => {
    const won = 0.62 - priceAt(i * 3 + 4);
    const tall = Math.max(1, Math.abs(won) * h * 0.9);
    return (
      <rect
        key={i}
        x={x + 2 + i * 5}
        y={won > 0 ? zero - tall : zero}
        width="3"
        height={Math.min(tall, y + h - zero - 1 + (won > 0 ? tall : 0))}
        fill={won > 0 ? UP : DOWN}
        fillOpacity={PART}
      />
    );
  });
}

function Payoff({ x, y, w, h }: Room) {
  const zero = y + h * 0.62;
  return (
    <>
      <Ink d={`M${x + 2} ${zero + 3}h${w * 0.4}L${x + w * 0.55} ${zero}`} ink={DOWN} sides />
      <Ink d={`M${x + w * 0.55} ${zero}L${x + w - 2} ${y + 3}`} ink={UP} sides />
    </>
  );
}

function drawn(panel: DeskPanel, room: Room, isMain: boolean, chart: number): ReactNode {
  const { type, settings } = panel;
  if (type === 'chart') return isMain ? <Candles {...room} /> : Price(room, chart * 11);
  if (type === 'depth') return <Wedge {...room} />;
  if (type === 'order-entry') return <Order {...room} />;
  if (type === 'account') return Value(room, 20);
  if (type === 'asset')
    return settings.summitView === 'protection' ? Rows(room, 'last') : settings.summitView === 'exposure' ? Rows(room) : Value(room, 6);
  if (type === 'pnl') return <Results {...room} />;
  if (type === 'option-payoff') return <Payoff {...room} />;
  return Rows(room, type === 'tape' || type === 'orders' ? 'first' : type === 'social' ? undefined : 'last');
}

export function LayoutMiniature({ desk }: { desk: DeskWorkspaceV2 }) {
  const panels = desk.panels.filter((panel) => panel !== belowOf(desk));
  const columns = Math.max(...panels.map(({ grid }) => grid.x + grid.w));
  const rows = Math.max(...panels.map(({ grid }) => grid.y + grid.h));
  const charts = panels.filter((panel) => panel.type === 'chart');
  const main = charts.reduce<DeskPanel | null>(
    (most, one) => (!most || one.grid.w * one.grid.h > most.grid.w * most.grid.h ? one : most),
    null,
  );
  return (
    <svg className="lt-mini" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      {panels.map((panel) => {
        const { grid } = panel;
        const line = (at: number, of: number, size: number) => Math.round((at / of) * (size + GAP));
        const x = line(grid.x, columns, WIDTH);
        const y = line(grid.y, rows, HEIGHT);
        const room = { x, y, w: line(grid.x + grid.w, columns, WIDTH) - GAP - x, h: line(grid.y + grid.h, rows, HEIGHT) - GAP - y };
        return (
          <g key={panel.id} data-type={panel.type}>
            <rect x={room.x} y={room.y} width={room.w} height={room.h} rx="1" fill="var(--ds-summit-wash)" />
            {drawn(panel, room, panel === main, charts.indexOf(panel))}
          </g>
        );
      })}
    </svg>
  );
}

export const ScratchMark = () => (
  <svg className="lt-mini" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
    <rect x="0.5" y="0.5" width={WIDTH - 1} height={HEIGHT - 1} rx="3" fill="none" stroke="var(--ds-summit-border-strong)" />
    <path d={`M${WIDTH / 2 - 6} ${HEIGHT / 2}h12M${WIDTH / 2} ${HEIGHT / 2 - 6}v12`} stroke={TEXT} strokeLinecap="round" />
  </svg>
);
