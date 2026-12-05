import { type ReactNode } from 'react';
import { NotLive } from './components';

export function Arrives({ reason, children }: { reason: string; children: ReactNode }) {
  return <NotLive reason={reason}>{children}</NotLive>;
}
const recordStates = ['active', 'revoked', 'disabled', 'pending', 'delivered', 'failed', 'dead'] as const;
export type RecordStatus = (typeof recordStates)[number];
