import type { ReactNode } from 'react';
import { useWorkspaceOn, Workspace } from './Workspace';

/** Direction B takes over Home, Markets, a coin and the Pro Desk on a desktop-sized window in the demo; the phone layout stays. */
export function DirectionB({ path, session, children }: { path: string; session: boolean; children: ReactNode }) {
  const on = useWorkspaceOn(path);
  return on && session ? <Workspace /> : <>{children}</>;
}
