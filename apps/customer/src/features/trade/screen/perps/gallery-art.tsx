import type { ReactNode } from 'react';
import type { WidgetView } from '../summit/desk-plan';
import type { PerpPanelType } from './layouts';

const TEXT = 'var(--ds-summit-secondary)';
const QUIET = 'var(--ds-summit-muted)';
const LINE = 'var(--ds-summit-border-strong)';
const FIELD = 'var(--ds-summit-field)';
const UP = 'var(--market-up-text)';
const DOWN = 'var(--market-down-text)';
const PART = 0.65;

type Stroke = [x: number, y: number, length: number];
const across = (strokes: readonly Stroke[]) => strokes.map(([x, y, length]) => `M${x} ${y}h${length}`).join('');

const Data = ({ ink, at, sides }: { ink: string; at: readonly Stroke[]; sides?: boolean }) => (
  <path d={across(at)} stroke={ink} strokeWidth="2" strokeOpacity={sides ? PART : 1} />
);
const Thin = ({ ink, d, sides, dashed }: { ink: string; d: string; sides?: boolean; dashed?: boolean }) => (
  <path d={d} fill="none" stroke={ink} strokeOpacity={sides ? PART : 1} strokeDasharray={dashed ? '3 3' : undefined} />
);
const Box = ({ x, y, w, h, fill = FIELD, part }: { x: number; y: number; w: number; h: number; fill?: string; part?: boolean }) => (
  <rect x={x} y={y} width={w} height={h} fill={fill} fillOpacity={part ? PART : 1} />
);
const Art = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 112 48" width="112" height="48">
    {children}
  </svg>
);

const RUN = [34, 30, 33, 26, 29, 21, 24, 17, 20, 13, 17, 9, 12, 6, 10] as const;
const Candles = () => (
  <>
    {RUN.slice(1).map((close, i) => {
      const open = RUN[i]!;
      const ink = close < open ? UP : DOWN;
      const top = Math.min(open, close);
      const low = Math.max(open, close);
      const x = 8 * i;
      return (
        <g key={x} opacity={PART}>
          <path d={`M${x + 2.5} ${top - 3}V${low + 4}`} stroke={ink} />
          <rect x={x} y={top} width="5" height={low - top} fill={ink} />
        </g>
      );
    })}
  </>
);

const CURVE = 'M0 37.5l9-3 8 2 9-7 9 3 9-6 9 2 9-6 9 3 9-6 9 3 9-6 14-4';
const LADDER = [10, 16, 24, 33, 44] as const;
const WINS = [9, 16, -7, 20, -11, 25, 14, -8, 18] as const;
const EXPOSED = [
  [78, UP],
  [52, DOWN],
  [34, UP],
  [18, UP],
] as const;
const CALLS = [38, 30, 22, 14] as const;

export const GALLERY_ART: Partial<Record<PerpPanelType | WidgetView, ReactNode>> = {
  watchlist: (
    <Art>
      <Data
        ink={TEXT}
        at={[
          [0, 5, 20],
          [0, 17, 16],
          [0, 29, 20],
          [0, 41, 14],
        ]}
      />
      <Data
        ink={QUIET}
        at={[
          [54, 5, 22],
          [58, 17, 18],
          [52, 29, 24],
          [60, 41, 16],
        ]}
      />
      <Data
        ink={UP}
        at={[
          [96, 5, 16],
          [98, 29, 14],
        ]}
        sides
      />
      <Data
        ink={DOWN}
        at={[
          [94, 17, 18],
          [100, 41, 12],
        ]}
        sides
      />
    </Art>
  ),
  scanner: (
    <Art>
      <Box x={0} y={0} w={26} h={9} />
      <Box x={29} y={0} w={20} h={9} />
      <Box x={52} y={0} w={24} h={9} />
      <Data
        ink={TEXT}
        at={[
          [0, 18, 18],
          [0, 30, 14],
          [0, 42, 20],
        ]}
      />
      <Data
        ink={QUIET}
        at={[
          [52, 18, 20],
          [56, 30, 16],
          [50, 42, 22],
        ]}
      />
      <Data
        ink={UP}
        at={[
          [90, 18, 22],
          [96, 30, 16],
        ]}
        sides
      />
      <Data ink={DOWN} at={[[100, 42, 12]]} sides />
    </Art>
  ),
  asset: (
    <Art>
      <Data ink={TEXT} at={[[0, 3, 30]]} />
      <Data ink={UP} at={[[36, 3, 16]]} sides />
      <Thin ink={TEXT} d="M0 26.5l12-4 11 3 13-8 14 4 12-7 14 5 13-7 23 3" />
      <Data
        ink={QUIET}
        at={[
          [0, 38, 16],
          [42, 38, 16],
          [84, 38, 16],
        ]}
      />
      <Data
        ink={TEXT}
        at={[
          [0, 44, 26],
          [42, 44, 20],
          [84, 44, 28],
        ]}
      />
    </Art>
  ),
  chart: (
    <Art>
      <Candles />
    </Art>
  ),
  positions: (
    <Art>
      <Data
        ink={QUIET}
        at={[
          [0, 3, 14],
          [34, 3, 12],
          [66, 3, 14],
        ]}
      />
      <Thin ink={LINE} d="M0 9.5h112" />
      <Data
        ink={TEXT}
        at={[
          [0, 18, 20],
          [0, 30, 16],
          [0, 42, 20],
          [34, 18, 14],
          [34, 30, 18],
          [34, 42, 12],
        ]}
      />
      <Data
        ink={UP}
        at={[
          [66, 18, 18],
          [66, 42, 14],
        ]}
        sides
      />
      <Data ink={DOWN} at={[[66, 30, 16]]} sides />
      <Thin ink={QUIET} d="M98.5 14.5h13v7h-13zM98.5 26.5h13v7h-13zM98.5 38.5h13v7h-13z" />
    </Art>
  ),
  orders: (
    <Art>
      <Data
        ink={QUIET}
        at={[
          [0, 3, 10],
          [34, 3, 16],
          [72, 3, 12],
        ]}
      />
      <Thin ink={LINE} d="M0 9.5h112" />
      <Data
        ink={UP}
        at={[
          [0, 18, 12],
          [0, 30, 12],
        ]}
        sides
      />
      <Data ink={DOWN} at={[[0, 42, 14]]} sides />
      <Data
        ink={TEXT}
        at={[
          [34, 18, 22],
          [34, 30, 18],
          [34, 42, 22],
          [72, 18, 14],
          [72, 30, 18],
          [72, 42, 12],
        ]}
      />
      <Thin ink={QUIET} d="M104 15.5l5 5m0-5l-5 5M104 27.5l5 5m0-5l-5 5M104 39.5l5 5m0-5l-5 5" />
    </Art>
  ),
  'order-entry': (
    <Art>
      <Box x={0} y={0} w={55} h={12} fill={UP} part />
      <Box x={57} y={0} w={55} h={12} />
      <Box x={0} y={17} w={112} h={13} />
      <Box x={0} y={35} w={112} h={13} />
      <Data
        ink={QUIET}
        at={[
          [6, 24, 16],
          [6, 42, 12],
        ]}
      />
      <Data
        ink={TEXT}
        at={[
          [78, 24, 28],
          [86, 42, 20],
        ]}
      />
    </Art>
  ),
  depth: (
    <Art>
      {LADDER.map((size, i) => (
        <g key={size}>
          <Box x={54 - size} y={i * 10 + 1} w={size} h={6} fill={UP} part />
          <Box x={58} y={i * 10 + 1} w={LADDER[LADDER.length - 1 - i]!} h={6} fill={DOWN} part />
        </g>
      ))}
      <Thin ink={LINE} d="M56 0v48" />
    </Art>
  ),
  tape: (
    <Art>
      <Data
        ink={UP}
        at={[
          [0, 4, 22],
          [0, 14, 22],
          [0, 34, 22],
        ]}
        sides
      />
      <Data
        ink={DOWN}
        at={[
          [0, 24, 22],
          [0, 44, 22],
        ]}
        sides
      />
      <Data
        ink={TEXT}
        at={[
          [54, 4, 12],
          [46, 14, 20],
          [52, 24, 14],
          [42, 34, 24],
          [56, 44, 10],
        ]}
      />
      <Data
        ink={QUIET}
        at={[
          [92, 4, 20],
          [92, 14, 20],
          [92, 24, 20],
          [92, 34, 20],
          [92, 44, 20],
        ]}
      />
    </Art>
  ),
  account: (
    <Art>
      <Data ink={TEXT} at={[[0, 3, 46]]} />
      <Data ink={UP} at={[[0, 10, 22]]} sides />
      <Thin ink={TEXT} d={CURVE} />
      <Thin ink={LINE} d="M0 47.5h112" />
    </Art>
  ),
  pnl: (
    <Art>
      {WINS.map((won, i) => (
        <Box key={won} x={i * 13} y={won > 0 ? 30 - won : 31} w={7} h={Math.abs(won)} fill={won > 0 ? UP : DOWN} part />
      ))}
      <Thin ink={LINE} d="M0 30.5h112" />
    </Art>
  ),
  'closed-trades': (
    <Art>
      <Data
        ink={TEXT}
        at={[
          [0, 5, 18],
          [0, 17, 22],
          [0, 29, 16],
          [0, 41, 20],
        ]}
      />
      <Data
        ink={QUIET}
        at={[
          [44, 5, 26],
          [44, 17, 26],
          [44, 29, 26],
          [44, 41, 26],
        ]}
      />
      <Data
        ink={UP}
        at={[
          [92, 5, 20],
          [88, 29, 24],
        ]}
        sides
      />
      <Data
        ink={DOWN}
        at={[
          [98, 17, 14],
          [94, 41, 18],
        ]}
        sides
      />
    </Art>
  ),
  'option-chain': (
    <Art>
      <Box x={46} y={0} w={20} h={48} />
      <Data
        ink={TEXT}
        at={[
          [51, 6, 10],
          [51, 18, 10],
          [51, 30, 10],
          [51, 42, 10],
        ]}
      />
      <Data ink={UP} at={CALLS.map((size, i): Stroke => [0, 6 + i * 12, size])} sides />
      <Data ink={DOWN} at={CALLS.map((size, i): Stroke => [112 - size, 42 - i * 12, size])} sides />
    </Art>
  ),
  'option-payoff': (
    <Art>
      <Thin ink={LINE} d="M0 30.5h112" />
      <Thin ink={LINE} d="M62.5 0v48" dashed />
      <Thin ink={DOWN} d="M0 40.5h46l14-10" sides />
      <Thin ink={UP} d="M60 30.5l46-27" sides />
    </Art>
  ),
  social: (
    <Art>
      <g fill="none" stroke={QUIET}>
        <circle cx="5" cy="6" r="4.5" />
        <circle cx="5" cy="24" r="4.5" />
        <circle cx="5" cy="42" r="4.5" />
      </g>
      <Data
        ink={TEXT}
        at={[
          [16, 3, 26],
          [16, 21, 20],
          [16, 39, 30],
        ]}
      />
      <Data
        ink={QUIET}
        at={[
          [16, 9, 84],
          [16, 27, 62],
          [16, 45, 92],
        ]}
      />
    </Art>
  ),
  exposure: (
    <Art>
      <Data ink={TEXT} at={EXPOSED.map((_, i): Stroke => [0, 6 + i * 12, 18])} />
      {EXPOSED.map(([size, ink], i) => (
        <g key={size}>
          <Box x={26} y={3 + i * 12} w={86} h={6} />
          <Box x={26} y={3 + i * 12} w={size} h={6} fill={ink} part />
        </g>
      ))}
    </Art>
  ),
  protection: (
    <Art>
      <Thin ink={UP} d="M0 8.5h88" sides dashed />
      <Thin ink={DOWN} d="M0 39.5h88" sides dashed />
      <Box x={90} y={4} w={22} h={9} fill={UP} part />
      <Box x={90} y={35} w={22} h={9} fill={DOWN} part />
      <Thin ink={TEXT} d="M0 27.5l12-5 11 4 13-8 13 4 14-5 13 3 12-6" />
    </Art>
  ),
};
