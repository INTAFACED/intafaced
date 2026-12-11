import type { ReactNode } from 'react';
import { t as copyText } from '../copy';
import type { AcademyTab } from '../academy-lms';
import { AcademySectionTabs } from '../academy-sections';

export function academyCatalogue({
  current,
  away,
  onLeave,
}: {
  current: AcademyTab;
  away?: boolean;
  onLeave?: () => void;
}) {
  return {
    title: copyText('moreroutes.academy'),
    description: copyText('moreroutes.learn.practise.and.join.hosted.sessions'),
    state: { kind: 'ready' as const },
    filters: <AcademySectionTabs current={current} away={away} onLeave={onLeave} />,
  };
}

export function AcademyVisitor({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  return <div data-academy-visitor={signedIn ? undefined : 'true'}>{children}</div>;
}
