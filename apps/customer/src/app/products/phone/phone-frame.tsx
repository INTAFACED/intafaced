import type { ComponentProps } from 'react';
import { PhoneTopBar, TabBar } from '@intafaced/ui/app';
import { appStage, type FrameParts } from '../ProductFrame';

export function phoneFrame({
  tiles,
  tabs,
  ...bar
}: ComponentProps<typeof PhoneTopBar> & { tiles: boolean; tabs: ComponentProps<typeof TabBar> | undefined }): FrameParts {
  return {
    root: 'if-app',
    stage: appStage(bar.workspace),
    top: <PhoneTopBar {...bar} />,
    main: 'app-main app-main--host',
    room: { className: 'app-room', 'data-panels': tiles ? 'tiles' : undefined },
    foot: tabs ? <TabBar {...tabs} /> : null,
  };
}
