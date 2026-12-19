import type { ReactNode } from 'react';
import { useWorkspaceOn, Workspace } from './Workspace';

export function DirectionB({ path, session, children }: { path: string; session: boolean; children: ReactNode }) {
  const on = useWorkspaceOn(path);
  return on && session ? <Workspace /> : <>{children}</>;
}
