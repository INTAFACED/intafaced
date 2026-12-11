import type * as React from 'react';
import type { GateReason, Jurisdiction, Mode, MoneyStatus, Refusal, RefusalVariant, TemplateId } from '../contracts.js';

export type { Refusal, RefusalVariant };

export type DecimalString = string;

export interface Money {
  value: DecimalString;
  asset: string;
  test?: boolean;
}

export type MovementStatus = MoneyStatus;

export interface MovementStep {
  label: string;
  at?: string;
  state: 'done' | 'current' | 'todo' | 'failed';
}

export interface Movement {
  id: string;
  title: string;
  direction: 'in' | 'out' | 'move';
  amount: Money;
  counterparty?: string;
  status: MovementStatus;
  steps: readonly MovementStep[];
  whereNow?: string;
  checkingUntil?: string;
  reference: string;
  expectedBy?: string;
  next?: string;
  returned?: boolean;
}

export interface ReviewLine {
  label: string;
  value: Money | string | null;
  note?: string;
}

export interface ReviewData {
  lines: readonly ReviewLine[];
  total: ReviewLine;
  recipientGets?: ReviewLine;
  arrival?: ReviewLine;
  confirmLabel: string;
  editLabel?: string;
  missing: Refusal;
  legal?: readonly LegalMomentId[];
}

export type RegionHolds = Readonly<Record<string, string>>;

export interface Notice {
  id: string;
  refusal: Refusal;
}

export type RoomState =
  | {
      kind: 'ready';
      stale?: { asOf: string; onRefresh?: () => void; regions?: RegionHolds };
      partial?: { missing: Refusal; regions?: RegionHolds };
    }
  | { kind: 'loading'; note?: string }
  | { kind: 'empty'; title: string; body?: string; action?: { label: string; href: string } }
  | { kind: 'refused'; refusal: Refusal }
  | { kind: 'gated'; gate: GateReason; refusal: Refusal }
  | { kind: 'money-status'; movement: Movement }
  | { kind: 'confirm'; review: ReviewData; onConfirm?: () => void; onEdit?: () => void }
  | { kind: 'receipt'; movement: Movement };

export type RoomStateKind = RoomState['kind'];

export type LegalMomentId =
  | 'crypto-risk-band'
  | 'crypto-risk-summary'
  | 'first-buy-warning'
  | 'cooling-off'
  | 'appropriateness'
  | 'credit-warning'
  | 'cfd-warning'
  | 'derivatives-uk-parked'
  | 'mica-marketing'
  | 'marketing-label'
  | 'regulated-status'
  | 'payee-check'
  | 'scam-stop'
  | 'withdraw-from-contract'
  | 'confirm-withdrawal'
  | 'talk-to-a-person'
  | 'asset-documents';

export type Market = Jurisdiction;

export interface RoomProps {
  title: string;
  titleLang?: string;
  titleRef?: React.Ref<HTMLHeadingElement>;
  description?: React.ReactNode;
  roomAction?: React.ReactNode;
  headingMarks?: Readonly<Record<`data-${string}`, string | undefined>>;
  bar?: React.ReactNode;
  section?: React.ReactNode;
  state: RoomState;
  mode?: Mode;
  legal?: readonly LegalMomentId[];
  market?: Market;
  onRiskSummary?: () => void;
  notices?: readonly Notice[];
  inFlight?: readonly Movement[];
  locale?: string;
  now?: Date;
  timeZone?: string;
  legalValues?: Readonly<Record<string, string | undefined>>;
}

export type { TemplateId };
