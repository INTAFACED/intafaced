/**
 * Data shapes the eight templates take. Rooms pass data and copy only: never class names, colours or sizes.
 * Names that become shared contracts move to
 * `../contracts.ts` through the kit's owner.
 */
import type * as React from 'react';
import type { GateReason, Jurisdiction, Mode, MoneyStatus, Refusal, RefusalVariant, TemplateId } from '../contracts.js';

export type { Refusal, RefusalVariant };

/** An exact decimal amount as the API sends it ("1250.50"). Never a JS number (AGENTS.md, Money 2). */
export type DecimalString = string;

export interface Money {
  value: DecimalString;
  /** ISO 4217 code or an asset symbol ("GBP", "BTC", "USDC"). */
  asset: string;
  /** True for an illustrative figure: it renders with the TEST label. */
  test?: boolean;
}

/** Ledger status of one movement. `unknown` says "We're checking" with a time; it never guesses. */
export type MovementStatus = MoneyStatus;

export interface MovementStep {
  label: string;
  /** ISO time the step happened, when it has. */
  at?: string;
  state: 'done' | 'current' | 'todo' | 'failed';
}

/** One movement of money as the ledger sees it: the In-flight lane, money status and the shared receipt. */
export interface Movement {
  id: string;
  title: string;
  direction: 'in' | 'out' | 'move';
  amount: Money;
  counterparty?: string;
  status: MovementStatus;
  steps: readonly MovementStep[];
  /** Where the money is now, in ledger words ("Returned to your balance at 10:51"). Required when failed. */
  whereNow?: string;
  /** For `unknown`: when we will know more ("by 14:30"). */
  checkingUntil?: string;
  reference: string;
  /** ISO time it is expected to arrive. */
  expectedBy?: string;
  /** What happens next, in plain words, for this movement's own state (never a pending line on a returned one). */
  next?: string;
  /** A failed movement whose money is back in the balance: shown as "Returned to your balance", in a neutral tone. */
  returned?: boolean;
}

/** One line of a review. `null` means the value is not set: the confirm button becomes the refusal. */
export interface ReviewLine {
  label: string;
  value: Money | string | null;
  /** Shown under the line ("Mid-market rate plus 0.5%"). */
  note?: string;
}

export interface ReviewData {
  lines: readonly ReviewLine[];
  total: ReviewLine;
  recipientGets?: ReviewLine;
  arrival?: ReviewLine;
  /** The button names the outcome ("Send £250.00 to Aisha Khan"), never "Yes" or "Confirm". */
  confirmLabel: string;
  editLabel?: string;
  /** Shown instead of the button when a line is null. */
  missing: Refusal;
  /**
   * Legal moments shown between the last line and the buttons, each in its own bordered slot. Defaults to the
   * scam warning (`scam-stop`), which every outgoing confirm carries; pass `[]` only where no money leaves.
   */
  legal?: readonly LegalMomentId[];
}

/**
 * Regions a ready room can't fill right now, by region name, with what each says instead ("Price unavailable",
 * "Refresh prices to trade"). The region keeps its place and shows those words, never its last figures.
 */
export type RegionHolds = Readonly<Record<string, string>>;

/** A notice above the room: an account hold, a platform pause or an incident. Most serious first. */
export interface Notice {
  id: string;
  /** An incident is drawn as `unreachable` with its own words (FG26/5 4.37: proactive status, no silence). */
  refusal: Refusal;
}

/** The state a room is in. Stale and partial are modifiers on ready. */
export type RoomState =
  | {
      kind: 'ready';
      /** Data older than it should be: an "as of" strip, figures marked stale, and `regions` held until a refresh. */
      stale?: { asOf: string; onRefresh?: () => void; regions?: RegionHolds };
      /** Part of the data is missing: the refusal names what, and `regions` blank the parts that depend on it. */
      partial?: { missing: Refusal; regions?: RegionHolds };
    }
  /** Still reading. `note` says why it is taking longer ("Reconnecting…"); the frame shows it above the skeletons. */
  | { kind: 'loading'; note?: string }
  | { kind: 'empty'; title: string; body?: string; action?: { label: string; href: string } }
  | { kind: 'refused'; refusal: Refusal }
  | { kind: 'gated'; gate: GateReason; refusal: Refusal }
  | { kind: 'money-status'; movement: Movement }
  | { kind: 'confirm'; review: ReviewData; onConfirm?: () => void; onEdit?: () => void }
  | { kind: 'receipt'; movement: Movement };

export type RoomStateKind = RoomState['kind'];

/** A legal moment a room carries; the registry decides its words for the market in force. */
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

/** The market in force. `unset` until the owner decides which market launches (an open owner decision). */
export type Market = Jurisdiction;

/** Props every template takes. */
export interface RoomProps {
  /** The room's name, as the navigation copy has it. */
  title: string;
  /** The title's language when it is not the room's (an answer's own title, written in the language it was published in). */
  titleLang?: string;
  /** The title heading, for a room that moves focus to it when what it shows changes (an answer opened, a read failed). */
  titleRef?: React.Ref<HTMLHeadingElement>;
  description?: React.ReactNode;
  /** At most one room action in the title row. */
  roomAction?: React.ReactNode;
  /** The title row's own marks (`data-testid`), where a room's tests find its heading and the line under it. */
  headingMarks?: Readonly<Record<`data-${string}`, string | undefined>>;
  /** The room's own bar, a `RoomBar`: drawn first, above the title, and staying under the app's top bar as the page scrolls. */
  bar?: React.ReactNode;
  /**
   * The section's tab bar, a `Tabs` of the section's rooms (Bank, Trade, Algo dev, P2P): every template draws it in the
   * same place, under the title row, so it never moves between a section's rooms.
   */
  section?: React.ReactNode;
  state: RoomState;
  mode?: Mode;
  /** Legal moments this room carries (the rules that apply to its moments). */
  legal?: readonly LegalMomentId[];
  market?: Market;
  /** Opens the risk summary from the band's fixed link. */
  onRiskSummary?: () => void;
  notices?: readonly Notice[];
  inFlight?: readonly Movement[];
  /** Locale for dates and money; B4's formatter takes over once it lands. */
  locale?: string;
  /** The clock for "updated N min ago"; screenshots freeze it. */
  now?: Date;
  /** IANA zone for times; the browser's own when not given. */
  timeZone?: string;
  /** Live values a fixed legal text states ({percent} in the CFD warning); blank refuses. */
  legalValues?: Readonly<Record<string, string | undefined>>;
}

export type { TemplateId };
