import type { ReactNode } from 'react';
import type { WidgetView } from '../summit/desk-plan';
import type { PerpPanelType } from './layouts';
import { DESKTOP_THUMBS, PANEL_THUMBS } from './panel-thumbs';

export function PanelThumb({ kind, wide, fallback }: { kind: PerpPanelType | WidgetView; wide: boolean; fallback: ReactNode }) {
  const thumbs = wide ? DESKTOP_THUMBS : PANEL_THUMBS;
  return <>{thumbs[kind] ?? fallback}</>;
}
