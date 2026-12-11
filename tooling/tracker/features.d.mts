export type DeclaredStatus = 'done' | 'wip' | 'ready' | 'socket';

export interface Feature {
  id: string;
  title: string;
  module: string;
  phase: string;
  plane: string;
  status: DeclaredStatus;
  dependsOn: string[];
  owner: string | null;
  note: string | null;
  requires: string[];
}

export const FEATURES: Feature[];
