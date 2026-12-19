import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { PhoneBarScope } from '@intafaced/ui/app';

type Box = ComponentPropsWithoutRef<'div'> & { [data: `data-${string}`]: string | undefined };

export interface FrameParts {
  root: string;
  stage: Box;
  top: ReactNode;
  main?: string;
  room: Box;
  foot: ReactNode;
}

export const appStage = (workspace = false): Box => ({
  'data-system': 'app',
  className: workspace ? 'app-shell app-canvas app-workspace' : 'app-shell app-canvas',
  'data-palette': workspace ? undefined : 'titanium',
  tabIndex: -1,
});

/** External: Every product is drawn in this one tree: a screen that moves between products (a window made narrower, the desk opening) keeps its state, because its place in the tree never changes. */
export function ProductFrame({ parts, skip, children }: { parts: FrameParts; skip: string; children: ReactNode }) {
  return (
    <PhoneBarScope>
      <div className={parts.root}>
        <a href="#main" className="skip-link">
          {skip}
        </a>
        <div {...parts.stage}>
          {parts.top}
          <main id="main" tabIndex={-1} className={parts.main}>
            <div {...parts.room}>{children}</div>
          </main>
          {parts.foot}
        </div>
      </div>
    </PhoneBarScope>
  );
}
