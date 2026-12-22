import type { ReactNode } from 'react';
import type { WidgetView } from '../summit/desk-plan';
import type { PerpPanelType } from './layouts';

type Thumbs = Partial<Record<PerpPanelType | WidgetView, ReactNode>>;

export const PANEL_THUMBS: Thumbs = {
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

export const DESKTOP_THUMBS: Thumbs = {
  ...PANEL_THUMBS,
  'order-entry': (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="6" width="64" height="10" rx="1" fill="var(--lit-up)" opacity=".55" />
      <rect x="74" y="6" width="64" height="10" rx="1" fill="var(--lit-page)" />
      <rect x="6" y="24" width="18" height="3" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="30" width="132" height="9" rx="1" fill="var(--lit-page)" />
      <rect x="6" y="45" width="14" height="3" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="51" width="132" height="9" rx="1" fill="var(--lit-page)" />
      <rect x="6" y="66" width="132" height="9" rx="1" fill="var(--lit-text-1)" />
    </svg>
  ),
  tape: (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="6" width="14" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="62" y="6" width="20" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="118" y="6" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="18" width="14" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="62" y="18" width="12" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="118" y="18" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="30" width="14" height="3.5" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="30" width="26" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="118" y="30" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="42" width="14" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="62" y="42" width="9" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="118" y="42" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="54" width="14" height="3.5" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="54" width="16" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="118" y="54" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="66" width="14" height="3.5" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="66" width="22" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="118" y="66" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
    </svg>
  ),
  asset: (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="8" width="40" height="6" rx="1" fill="var(--lit-text-1)" />
      <rect x="6" y="20" width="22" height="3.5" rx="1" fill="var(--lit-up)" />
      <path d="M6 44l16-6 14 4 16-10 18 5 16-8 18 6 16-9 18 4" fill="none" stroke="var(--lit-up)" strokeWidth="1.5" />
      <rect x="6" y="58" width="20" height="3" rx="1" fill="var(--lit-text-3)" />
      <rect x="54" y="58" width="20" height="3" rx="1" fill="var(--lit-text-3)" />
      <rect x="102" y="58" width="20" height="3" rx="1" fill="var(--lit-text-3)" />
      <rect x="6" y="66" width="28" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="54" y="66" width="22" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="102" y="66" width="30" height="3.5" rx="1" fill="var(--lit-text-1)" />
    </svg>
  ),
  pnl: (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="6" width="34" height="5" rx="1" fill="var(--lit-text-1)" />
      <rect x="8" y="36" width="9" height="12" rx="1" fill="var(--lit-up)" opacity=".75" />
      <rect x="23" y="28" width="9" height="20" rx="1" fill="var(--lit-up)" opacity=".75" />
      <rect x="38" y="49" width="9" height="9" rx="1" fill="var(--lit-down)" opacity=".75" />
      <rect x="53" y="22" width="9" height="26" rx="1" fill="var(--lit-up)" opacity=".75" />
      <rect x="68" y="49" width="9" height="14" rx="1" fill="var(--lit-down)" opacity=".75" />
      <rect x="83" y="17" width="9" height="31" rx="1" fill="var(--lit-up)" opacity=".75" />
      <rect x="98" y="26" width="9" height="22" rx="1" fill="var(--lit-up)" opacity=".75" />
      <rect x="113" y="49" width="9" height="11" rx="1" fill="var(--lit-down)" opacity=".75" />
      <rect x="128" y="20" width="9" height="28" rx="1" fill="var(--lit-up)" opacity=".75" />
      <path d="M0 48.5h144" stroke="var(--lit-line-strong)" />
    </svg>
  ),
  'closed-trades': (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="8" width="16" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="56" y="8" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="112" y="8" width="24" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="6" y="20" width="16" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="56" y="20" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="112" y="20" width="18" height="3.5" rx="1" fill="var(--lit-down)" />
      <rect x="6" y="32" width="16" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="56" y="32" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="112" y="32" width="26" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="6" y="44" width="16" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="56" y="44" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="112" y="44" width="20" height="3.5" rx="1" fill="var(--lit-up)" />
      <rect x="6" y="56" width="16" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="56" y="56" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="112" y="56" width="16" height="3.5" rx="1" fill="var(--lit-down)" />
      <rect x="6" y="68" width="16" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="56" y="68" width="20" height="3.5" rx="1" fill="var(--lit-text-3)" />
      <rect x="112" y="68" width="22" height="3.5" rx="1" fill="var(--lit-up)" />
    </svg>
  ),
  'option-chain': (
    <svg viewBox="0 0 144 78">
      <rect x="62" y="6" width="20" height="6" rx="1" fill="var(--lit-page)" />
      <rect x="66" y="7.5" width="12" height="3" rx="1" fill="var(--lit-text-1)" />
      <rect x="10" y="7.5" width="40" height="3" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="7.5" width="12" height="3" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="18" width="20" height="6" rx="1" fill="var(--lit-page)" />
      <rect x="66" y="19.5" width="12" height="3" rx="1" fill="var(--lit-text-1)" />
      <rect x="10" y="19.5" width="34" height="3" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="19.5" width="16" height="3" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="30" width="20" height="6" rx="1" fill="var(--lit-page)" />
      <rect x="66" y="31.5" width="12" height="3" rx="1" fill="var(--lit-text-1)" />
      <rect x="10" y="31.5" width="26" height="3" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="31.5" width="20" height="3" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="42" width="20" height="6" rx="1" fill="var(--lit-page)" />
      <rect x="66" y="43.5" width="12" height="3" rx="1" fill="var(--lit-text-1)" />
      <rect x="10" y="43.5" width="20" height="3" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="43.5" width="26" height="3" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="54" width="20" height="6" rx="1" fill="var(--lit-page)" />
      <rect x="66" y="55.5" width="12" height="3" rx="1" fill="var(--lit-text-1)" />
      <rect x="10" y="55.5" width="14" height="3" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="55.5" width="32" height="3" rx="1" fill="var(--lit-down)" />
      <rect x="62" y="66" width="20" height="6" rx="1" fill="var(--lit-page)" />
      <rect x="66" y="67.5" width="12" height="3" rx="1" fill="var(--lit-text-1)" />
      <rect x="10" y="67.5" width="10" height="3" rx="1" fill="var(--lit-up)" />
      <rect x="100" y="67.5" width="38" height="3" rx="1" fill="var(--lit-down)" />
    </svg>
  ),
  'option-payoff': (
    <svg viewBox="0 0 144 78">
      <path d="M0 48h144" stroke="var(--lit-line-strong)" />
      <path d="M6 62h52l18-14" fill="none" stroke="var(--lit-down)" strokeWidth="1.8" />
      <path d="M76 48l52-40" fill="none" stroke="var(--lit-up)" strokeWidth="1.8" />
      <rect x="74.5" y="12" width="3" height="54" rx="1" fill="var(--lit-text-3)" opacity=".5" />
    </svg>
  ),
  social: (
    <svg viewBox="0 0 144 78">
      <circle cx="12" cy="13" r="5" fill="var(--lit-text-3)" />
      <rect x="24" y="8" width="30" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="24" y="15" width="96" height="3" rx="1" fill="var(--lit-text-3)" />
      <circle cx="12" cy="37" r="5" fill="var(--lit-text-3)" />
      <rect x="24" y="32" width="24" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="24" y="39" width="72" height="3" rx="1" fill="var(--lit-text-3)" />
      <circle cx="12" cy="61" r="5" fill="var(--lit-text-3)" />
      <rect x="24" y="56" width="36" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="24" y="63" width="104" height="3" rx="1" fill="var(--lit-text-3)" />
    </svg>
  ),
  exposure: (
    <svg viewBox="0 0 144 78">
      <rect x="6" y="8" width="18" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="34" y="6" width="100" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="34" y="6" width="78" height="8" rx="1" fill="var(--lit-up)" opacity=".7" />
      <rect x="6" y="26" width="18" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="34" y="24" width="100" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="34" y="24" width="52" height="8" rx="1" fill="var(--lit-down)" opacity=".7" />
      <rect x="6" y="44" width="18" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="34" y="42" width="100" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="34" y="42" width="34" height="8" rx="1" fill="var(--lit-up)" opacity=".7" />
      <rect x="6" y="62" width="18" height="3.5" rx="1" fill="var(--lit-text-1)" />
      <rect x="34" y="60" width="100" height="8" rx="1" fill="var(--lit-page)" />
      <rect x="34" y="60" width="18" height="8" rx="1" fill="var(--lit-up)" opacity=".7" />
    </svg>
  ),
  protection: (
    <svg viewBox="0 0 144 78">
      <path d="M6 40l18-8 16 6 18-12 18 6 20-8 20 5 22-9" fill="none" stroke="var(--lit-text-1)" strokeWidth="1.5" />
      <path d="M0 14h144" stroke="var(--lit-up)" strokeWidth="1.5" strokeDasharray="4 4" />
      <path d="M0 62h144" stroke="var(--lit-down)" strokeWidth="1.5" strokeDasharray="4 4" />
      <rect x="112" y="9" width="26" height="10" rx="1" fill="var(--lit-up)" />
      <rect x="112" y="57" width="26" height="10" rx="1" fill="var(--lit-down)" />
    </svg>
  ),
};
