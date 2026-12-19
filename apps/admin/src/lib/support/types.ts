import type { SupportMacro, SupportSignature } from '@intafaced/contracts/support-macros';
import type {
  SupportAccountGrounding,
  SupportViewList,
  SupportTicketLifecycle,
  SupportTicketProperties,
  SupportCaseFile,
  SupportComment,
  SupportKbArticle,
  SupportTicket,
  SupportTicketEvent,
  SupportTicketPropertyChange,
} from '@intafaced/contracts';
import type { Part } from '@/lib/part';
import type { SupportChartsLookup } from '@intafaced/contracts/support-charts-lookup';
import type { SupportAccountFreezeRecord } from '@intafaced/contracts/support-account-freeze';
import type { TicketLinkKind } from './model';
import type { BulkPolicyView } from './bulk';
import type { SupportRatingSummary } from './ratings';
import type { QueueQuery } from './queue-query';

export type TicketStatus = 'open' | 'pending' | 'on_hold' | 'resolved' | 'closed';

export interface QueueEntry {
  readonly ticketId: string;
  readonly userId: string;
  readonly category: string;
  readonly status: TicketStatus;
  readonly subject: string;
  readonly score: number;
  readonly ageMs: number;
  readonly createdAt: string;
  readonly responseDue: { readonly dueAt: string; readonly targetMinutes: number } | null;
}

export interface QueueRead {
  readonly entries: readonly QueueEntry[];
  readonly limit: number;
}

export interface SupportBulkPolicyView {
  readonly asOf: string;
  readonly policy: Part<BulkPolicyView>;
}

export interface QueueViewRef {
  readonly id: string;
  readonly name: string;
  readonly shared: boolean;
  readonly ownerId: string;
  readonly mine: boolean;
}

export interface QueueRefusal {
  readonly what: 'filter' | 'search' | 'view';
  readonly code: string | null;
  readonly field: string | null;
}

export interface SupportQueueView {
  readonly asOf: string;
  readonly queue: Part<QueueRead>;
  readonly query?: QueueQuery;
  readonly view?: QueueViewRef | null;
  readonly refused?: QueueRefusal;
}

export interface SupportViewsView {
  readonly asOf: string;
  readonly meId: string;
  readonly list: Part<SupportViewList>;
  readonly counts: Part<readonly { readonly viewId: string; readonly count: number }[]>;
}

export interface TicketDetail {
  readonly ticket: SupportTicket;
  readonly comments: Part<readonly SupportComment[]>;
  readonly events: Part<readonly SupportTicketEvent[]>;
  readonly propertyChanges: Part<readonly SupportTicketPropertyChange[]>;
}

export interface SupportTicketView {
  readonly asOf: string;
  readonly detail: Part<TicketDetail>;
}

export interface SupportRating {
  readonly ticketId: string;
  readonly userId: string;
  readonly score: number;
  readonly note: string | null;
  readonly createdAt: string;
}

export interface TicketExtrasView {
  readonly asOf: string;
  readonly caseFile: Part<SupportCaseFile | null>;
  readonly rating: Part<SupportRating | null>;
}

export interface SupportKbView {
  readonly asOf: string;
  readonly articles: Part<readonly SupportKbArticle[]>;
}

export interface SupportTicketLinkView {
  readonly ticketId: string;
  readonly kind: TicketLinkKind;
  readonly recordId: string;
  readonly recoveryRequired: boolean;
  readonly linkedBy: string;
  readonly linkedAt: string;
}

export interface SupportCustomerView {
  readonly asOf: string;
  readonly account: Part<SupportAccountGrounding>;
  readonly orders: Part<readonly string[]>;
  readonly links: Part<readonly SupportTicketLinkView[]>;
}

export interface SupportAccountFreezesView {
  readonly asOf: string;
  readonly freezes: Part<readonly SupportAccountFreezeRecord[]>;
}

export interface SupportChartsLookupView {
  readonly asOf: string;
  readonly lookup: Part<SupportChartsLookup>;
}

export interface SupportPropertiesView {
  readonly asOf: string;
  readonly properties: Part<SupportTicketProperties>;
}

export interface SupportLifecycleView {
  readonly asOf: string;
  readonly lifecycle: Part<SupportTicketLifecycle>;
}

export interface SupportRatingSummaryView {
  readonly asOf: string;
  readonly summary: Part<SupportRatingSummary>;
}

import type { StaffDirectoryRow, StaffMemberView, StaffPolicyView } from './staff';
import type { AvailabilityLogRow, GroupLogRow, RoutingOverview, TicketRoutingView, WaitingRow } from './routing';

export interface SupportStaffView {
  readonly asOf: string;
  readonly meId: string;
  readonly roster: Part<readonly StaffDirectoryRow[]>;
  readonly policy: Part<StaffPolicyView>;
  readonly routing: Part<RoutingOverview>;
  readonly log: Part<readonly AvailabilityLogRow[]>;
}

export interface SupportGroupLogView {
  readonly asOf: string;
  readonly groupId: string;
  readonly log: Part<readonly GroupLogRow[]>;
}

export interface SupportRoutingWaitingView {
  readonly asOf: string;
  readonly waiting: Part<readonly WaitingRow[]>;
}

export interface SupportTicketRoutingView {
  readonly asOf: string;
  readonly meId: string;
  readonly routing: Part<TicketRoutingView>;
  readonly roster: Part<readonly StaffMemberView[]>;
}

import type { DeskGroupView, DeskScopeView } from './groups';

export interface SupportGroupsView {
  readonly asOf: string;
  readonly meId: string;
  readonly groups: Part<readonly DeskGroupView[]>;
  readonly scope: Part<DeskScopeView>;
  readonly roster: Part<readonly StaffMemberView[]>;
  readonly routing: Part<RoutingOverview>;
}

export interface SupportMacrosView {
  readonly asOf: string;
  readonly macros: Part<readonly SupportMacro[]>;
  readonly signature: Part<SupportSignature>;
}
