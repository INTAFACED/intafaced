import type { DeskModule, Part } from '@/lib/desk';
import type { CommonDeskId } from './common-sections';
import type { ModuleId as AdminModuleId } from '@/lib/modules';

export type OpsDeskId = 'bank' | 'p2p' | 'academy' | 'more' | 'protocol' | 'pay';

export type CellKind = 'text' | 'int' | 'bool' | 'time' | 'bps' | 'seconds' | 'amount' | 'code' | 'list' | 'assetAmounts';

export interface Column {
  readonly key: string;
  readonly label: string;
  readonly kind: CellKind;
  readonly nullable?: boolean;
  readonly detail?: boolean;
  readonly parentNullable?: boolean;
  readonly mustBe?: string | number | boolean;
  readonly alwaysNull?: boolean;
  readonly words?: Readonly<Record<string, string>>;
}

export interface ReadSpec {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly module: DeskModule;
  readonly plainName?: string;
  readonly procedure: string;
  readonly recordName?: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly windowDays?: number;
  readonly windowInUtcDays?: true;
  readonly sendEmptyInput?: boolean;
  readonly shape: 'record' | 'list';
  readonly rowsKey?: string;
  readonly idKey?: string;
  readonly rowsWhere?: { readonly key: string; readonly equals: string };
  readonly filters?: Readonly<Record<string, { readonly label: string; readonly emptyText: string }>>;
  readonly narrowed?: { readonly key: string; readonly value: string; readonly label: string };
  readonly anonymousRows?: true;
  readonly columns: readonly Column[];
  readonly page?: number;
  readonly cursorKey?: string;
  readonly emptyText: string;
  readonly forbiddenText: string;
  readonly refusals?: Readonly<Record<string, string>>;
  readonly rowAction?: RowAction;
  readonly collapsed?: true;
  readonly namesFrom?: {
    readonly read: string;
    readonly idKey: string;
    readonly nameKey: string;
    readonly label: string;
    readonly missing: string;
  };
}

export type RowAction =
  | 'market.vendor.vet'
  | 'market.listing.takedown'
  | 'academy.ambassador'
  | 'academy.residency'
  | 'p2p.dispute.escalate'
  | 'p2p.dispute.sign'
  | 'pay.transfer.detail'
  | 'identity.kyc_document.open'
  | 'identity.kyc_selfie.decide'
  | 'identity.kyc.approve'
  | 'pay.deposit_address'
  | 'pay.deposit_travel_rule';

export type SectionAction =
  'academy.ambassador.appoint' | 'bank.card.status' | 'bank.card.funding' | 'pay.transfer.lookup' | 'bank.customer.balances';

export type SectionPanel = 'protocol.blockers' | 'protocol.trust' | 'agents.routes';

export interface Unavailable {
  readonly id: string;
  readonly label: string;
  readonly reason: string;
  readonly need: number | null;
}

export interface DisabledAction {
  readonly id: string;
  readonly label: string;
  readonly reason: string;
}

export interface DeskLink {
  readonly href: string;
  readonly label: string;
  readonly why: string;
}

export interface DeskSection {
  readonly id: string;
  readonly title: string;
  readonly intro: string;
  readonly reads: readonly ReadSpec[];
  readonly unavailable: readonly Unavailable[];
  readonly disabledActions: readonly DisabledAction[];
  readonly links: readonly DeskLink[];
  readonly sectionAction?: SectionAction;
  readonly panel?: SectionPanel;
}

export interface DeskSpec {
  readonly id: OpsDeskId;
  readonly module: AdminModuleId;
  readonly endpoint: string;
  readonly title: string;
  readonly intro: string;
  readonly sections: readonly DeskSection[];
  readonly commonSet?: CommonDeskId;
  readonly pages?: readonly DeskPage[];
  readonly filter?: Readonly<Record<string, string>>;
}

export interface DeskPage {
  readonly id: string;
  readonly title: string;
  readonly href: string;
}

export type CellValue = string | number | boolean | null | readonly string[];

export interface Cell {
  readonly key: string;
  readonly label: string;
  readonly kind: CellKind;
  readonly detail: boolean;
  readonly value: CellValue;
  readonly words?: string;
}

export interface Row {
  readonly id: string;
  readonly cells: readonly Cell[];
}

export type ReadData =
  | { readonly shape: 'record'; readonly cells: readonly Cell[] }
  | {
      readonly shape: 'list';
      readonly rows: readonly Row[];
      readonly pageFull: boolean;
      readonly nextCursor?: string | null;
    };

export interface ReadOutcome {
  readonly id: string;
  readonly asOf: string;
  readonly part: Part<ReadData>;
}

export interface DeskView {
  readonly deskId: OpsDeskId;
  readonly asOf: string;
  readonly reads: Readonly<Record<string, ReadOutcome>>;
}
