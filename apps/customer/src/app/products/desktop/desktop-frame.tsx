import type { ComponentProps } from 'react';
import { DesktopBar } from '@intafaced/ui/app';
import { appStage, type FrameParts } from '../ProductFrame';

export function desktopFrame({ tiles, ...bar }: ComponentProps<typeof DesktopBar> & { tiles: boolean }): FrameParts {
  return {
    root: 'if-app',
    stage: appStage(bar.workspace),
    top: <DesktopBar {...bar} />,
    main: 'app-main app-main--host',
    room: { className: 'app-room', 'data-panels': tiles ? 'tiles' : undefined },
    foot: null,
  };
}
