import { useId } from 'react';
import type { DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { belowOf } from '../layouts';

/** An empty desk: a dotted page with a plus. */
export function ScratchArt() {
  const dots = useId();
  return (
    <svg viewBox="0 0 152 76" aria-hidden="true">
      <defs>
        <pattern id={dots} width="10" height="10" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r="1" fill="var(--lit-text-3)" />
        </pattern>
      </defs>
      <rect x="0" y="0" width="152" height="76" fill={`url(#${dots})`} />
      <rect x="64" y="26" width="24" height="24" rx="4" fill="var(--lit-page)" stroke="var(--lit-text-3)" />
      <path d="M76 32v12M70 38h12" stroke="var(--lit-text-1)" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** A small drawing of a layout's panels, from its own grid: the chart panels marked, the rest plain. */
export function PresetArt({ desk }: { desk: DeskWorkspaceV2 }) {
  return (
    <span className="pd-preset-art" aria-hidden="true">
      {desk.panels
        .filter((panel) => panel !== belowOf(desk))
        .map((panel) => (
          <span
            key={panel.id}
            data-type={panel.type}
            style={{
              gridColumn: `${panel.grid.x + 1} / span ${panel.grid.w}`,
              gridRow: `${panel.grid.y + 1} / span ${panel.grid.h}`,
            }}
          >
            <svg viewBox="0 0 46 48" preserveAspectRatio="xMidYMid meet">
              {panel.type === 'chart' ? (
                <path d="M5 35l6-8 5 4 7-12 6 7 5-5 6 8" fill="none" stroke="var(--lit-up)" strokeWidth="1.4" />
              ) : panel.type === 'order-entry' ? (
                <path d="M12 15v20M19 11v28M26 19v12M33 13v24" stroke="var(--lit-down)" strokeOpacity=".55" strokeWidth="2" />
              ) : (
                <path d="M16 11v28M23 11v28M30 11v28" stroke="var(--lit-up)" strokeOpacity=".6" strokeWidth="2" />
              )}
            </svg>
          </span>
        ))}
    </span>
  );
}
