import type { ComponentProps, ReactNode } from 'react';
import { TabBar } from '@intafaced/ui/app';
import type { FrameParts } from '../ProductFrame';
import { DeskBar } from './DeskBar';

export function deskFrame({
  path,
  onSignOut,
  search,
  tabs,
}: {
  path: string;
  onSignOut: () => void;
  search: ReactNode;
  tabs: ComponentProps<typeof TabBar> | undefined;
}): FrameParts {
  return {
    root: 'if-app ds',
    stage: { className: 'ds-stage', tabIndex: -1 },
    top: <DeskBar search={search} path={path} onSignOut={onSignOut} />,
    room: { className: 'ds-room' },
    foot: tabs ? <TabBar {...tabs} /> : null,
  };
}
