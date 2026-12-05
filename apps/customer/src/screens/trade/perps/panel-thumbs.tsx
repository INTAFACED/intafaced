import type { ReactNode } from 'react';
import type { PerpPanelType } from './layouts';

/** The redesign's small drawing of each panel, its sample figures drawn as bars. A panel with none shows its icon. */
export const PANEL_THUMBS: Partial<Record<PerpPanelType, ReactNode>> = {
  watchlist: (
    <svg viewBox="0 0 144 78">
      <path d="M4 24l18-5 16 4 18-8 18 5 20-7" fill="none" stroke="var(--lit-up)" strokeWidth="1.5" />
      <path d="M4 52l18-4 16 5 18-6 18 4 20-6" fill="none" stroke="var(--lit-down)" strokeWidth="1.5" />
      <rect x="118" y="18.8" width="14.0" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="118" y="46.8" width="17.5" height="3.5" rx="1" fill="var(--lit-down)" />
      <rect x="118" y="29.8" width="17.5" height="3.5" rx="1" fill="var(--lit-text-3)" />
    </svg>
  ),
  chart: (
    <svg viewBox="0 0 144 78">
      <g stroke="var(--lit-up)" strokeWidth="2">
        <path d="M12 38v30M26 26v34M40 18v40M54 30v32M68 22v38M82 34v30M96 28v34M110 20v36M124 32v30" />
      </g>
      <g stroke="var(--lit-down)" strokeWidth="2">
        <path d="M19 30v26M33 22v30M47 26v28M61 36v24M75 30v26M89 38v22M103 24v30M117 34v26M131 28v28" />
      </g>
      <path d="M0 64h144" stroke="color-mix(in srgb, var(--lit-line-strong) 26%, var(--lit-line))" />
    </svg>
  ),
  positions: (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="12.4" width="18.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="88" y="12.4" width="21.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="27.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="88" y="27.8" width="35.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="6" y="41.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="88" y="41.8" width="35.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="6" y="55.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="88" y="55.8" width="35.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
    </svg>
  ),
  orders: (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="12.4" width="12.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="92" y="12.4" width="18.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="27.8" width="10.5" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="92" y="28.4" width="18.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="41.8" width="10.5" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="92" y="42.4" width="18.0" height="3.0" rx="1" fill="var(--lit-up)" />
      <rect x="6" y="55.8" width="14.0" height="3.5" rx="1" fill="var(--lit-down)" />
      <rect x="92" y="56.4" width="18.0" height="3.0" rx="1" fill="var(--lit-up)" />
    </svg>
  ),
  depth: (
    <svg viewBox="0 0 144 78">
      <rect x="30" y="8" width="54" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="38" y="8" width="20" height="8" rx="1" fill="var(--lit-down)" opacity=".55" />
      <rect x="6" y="11.4" width="12.0" height="3.0" rx="1" fill="var(--lit-down)" />
      <rect x="100" y="11.4" width="6.0" height="3.0" rx="1" fill="var(--lit-text-1)" />
      <rect x="30" y="22" width="54" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="44" y="22" width="14" height="8" rx="1" fill="var(--lit-down)" opacity=".55" />
      <rect x="6" y="25.4" width="12.0" height="3.0" rx="1" fill="var(--lit-down)" />
      <rect x="100" y="25.4" width="6.0" height="3.0" rx="1" fill="var(--lit-text-1)" />
      <rect x="26" y="36" width="62" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="34" y="36" width="19" height="8" rx="1" fill="var(--lit-up)" opacity=".55" />
      <rect x="6" y="39.4" width="12.0" height="3.0" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="39.4" width="6.0" height="3.0" rx="1" fill="var(--lit-text-1)" />
      <rect x="26" y="50" width="62" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="40" y="50" width="28" height="8" rx="1" fill="var(--lit-up)" opacity=".55" />
      <rect x="6" y="53.4" width="12.0" height="3.0" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="53.4" width="6.0" height="3.0" rx="1" fill="var(--lit-text-1)" />
    </svg>
  ),
  account: (
    <svg viewBox="0 0 144 78">
      <rect x="8" y="16.8" width="60.0" height="6.0" rx="1" fill="var(--lit-text-1)" />
      <rect x="8" y="31.8" width="21.0" height="3.5" rx="1" fill="var(--lit-up)" />
      <path d="M8 54l10-3 9 2 10-5 9 3 10-6 9 2 10-4 9 3 10-5 9 2 10-4 9 3 10-5" fill="none" stroke="var(--lit-up)" strokeWidth="1.4" />
      <path d="M112 46l6-6 6 4 6-8" fill="none" stroke="var(--lit-up)" strokeWidth="1.2" opacity=".55" />
    </svg>
  ),
  scanner: (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="12.4" width="18.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="62" y="12.4" width="12.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="104" y="12.4" width="15.0" height="3.0" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="27.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="62" y="27.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="104" y="27.8" width="21.0" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="6" y="41.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="62" y="41.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="104" y="41.8" width="17.5" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="6" y="55.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="62" y="55.8" width="14.0" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="104" y="55.8" width="24.5" height="3.5" rx="1" fill="var(--lit-down)" />
    </svg>
  ),
};
