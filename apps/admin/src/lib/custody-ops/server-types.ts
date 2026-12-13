import type { Part } from '@/lib/part';
import type { CustodyApprover, CustodyTask } from './model';
import type { OpenItems } from './open-items';

export interface CustodyOpsRead {
  readonly asOf: string;
  readonly pending: Part<readonly CustodyTask[]>;
  readonly recent: Part<readonly CustodyTask[]>;
  readonly approvers: Part<readonly CustodyApprover[]>;
  readonly openItems: Part<OpenItems>;
}

export const PENDING_WINDOW = 50;
export const RECENT_WINDOW = 30;
