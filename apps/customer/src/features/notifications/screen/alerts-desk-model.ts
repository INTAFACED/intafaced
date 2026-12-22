import type { AlertDeliveryFacts, DeliveryChoice } from './AlertDelivery';
import type { ActiveWords, AlertView, CancelWords, EvaluationNote, Refusal } from './alerts-model';
import type { AlertCondition, AlertEdit, AlertExtra, AlertIntent, AlertSource, PriceAlert } from './notify-api';
import type { AlertMarket, AlertsState, MarketsState } from './use-alerts';
import type { QuotaState } from './use-quota';
import type { TriggersState } from './use-triggers';
import type { BlockedReason } from './WatchlistAlert';

export type Notice =
  | { kind: 'saved'; found: boolean }
  | { kind: 'cancelled'; words: CancelWords }
  | { kind: 'active'; words: ActiveWords }
  | { kind: 'edited' }
  | { kind: 'watchlistSaved' }
  | { kind: 'deleted'; gone: boolean }
  | { kind: 'refused'; refusal: Refusal }
  | { kind: 'cancelUnsure' }
  | { kind: 'changeUnsure'; what: 'active' | 'edit' | 'delete' | 'watchlist' };

export type Unsure = {
  intent: AlertIntent;
  before: ReadonlySet<string>;
  phase: 'checking' | 'absent' | 'checkFailed';
};

export const REFUSAL = {
  signedOut: 'refusedSignedOut',
  notAllowed: 'refusedNotAllowed',
  notOn: 'refusedNotOn',
  priceMissing: 'refusedPriceMissing',
  badRequest: 'refusedBadRequest',
  textRejected: 'refusedTextRejected',
  expiryRejected: 'refusedExpiryRejected',
  tooManyConditions: 'refusedTooManyConditions',
  repeatOff: 'refusedRepeatOff',
  repeatRejected: 'refusedRepeatRejected',
  optionNotOn: 'refusedOptionNotOn',
  tooMany: 'refusedTooMany',
  accountChanged: 'refusedAccountChanged',
  unpublished: 'refusedUnpublished',
  notEditable: 'refusedNotEditable',
  quotaOff: 'refusedQuotaOff',
  quotaReached: 'refusedQuotaReached',
  notFound: 'refusedNotFound',
  logOff: 'refusedLogOff',
  webhookOff: 'refusedWebhookOff',
  webhookRejected: 'refusedWebhookRejected',
  other: 'refusedOther',
} as const satisfies Record<Refusal, string>;
export const CANCEL = {
  cancelled: 'cancelDone',
  alreadyFired: 'cancelAlreadyFired',
  alreadyCancelled: 'cancelAlreadyCancelled',
  notFound: 'cancelNotFound',
} as const satisfies Record<CancelWords, string>;
export const ACTIVE = {
  paused: 'pausedDone',
  resumed: 'resumedDone',
  expired: 'activeExpired',
  alreadyFired: 'activeFired',
  alreadyCancelled: 'activeCancelled',
} as const satisfies Record<ActiveWords, string>;
export const UNSURE = {
  active: ['activeUnsureTitle', 'activeUnsureBody'],
  edit: ['editUnsureTitle', 'editUnsureBody'],
  delete: ['deleteUnsureTitle', 'deleteUnsureBody'],
  watchlist: ['watchUnsureTitle', 'watchUnsureBody'],
} as const;
export const STATUS = {
  active: 'statusActive',
  fired: 'statusFired',
  cancelled: 'statusCancelled',
  expired: 'statusExpired',
  stopped: 'statusStopped',
} as const;
export const CONDITION_KEY = {
  greater_than: 'above',
  less_than: 'below',
  crossing_up: 'crossingUp',
  crossing_down: 'crossingDown',
  crossing: 'crossing',
} as const satisfies Record<AlertCondition, string>;
export const KIND = { funding: 'kindFunding', liquidation_proximity: 'kindLiquidation', whale: 'kindWhale' } as const;

export type ExtraDraft = { condition: AlertExtra['condition']; price: string };

export type AlertsDeskModel = {
  state: AlertsState;
  reload: () => void;
  marketsStatus: MarketsState['status'];
  tradable: readonly AlertMarket[];
  marketOf: (id: string) => AlertMarket | undefined;
  shown: readonly PriceAlert[];
  view: AlertView;
  setView: (view: AlertView) => void;
  busy: string | null;
  notice: Notice | null;
  unsure: Unsure | null;
  asking: string | null;
  askingDelete: string | null;
  editing: string | null;
  setAsking: (id: string | null) => void;
  setAskingDelete: (id: string | null) => void;
  setEditing: (id: string | null) => void;
  quota: QuotaState;
  quotaFull: boolean;
  triggers: TriggersState;
  reloadTriggers: () => void;
  futuresDesk: boolean;
  form: {
    marketId: string;
    setMarketId: (id: string) => void;
    alertKind: 'price' | 'indicator';
    setAlertKind: (kind: 'price' | 'indicator') => void;
    condition: AlertCondition;
    setCondition: (condition: AlertCondition) => void;
    source: AlertSource;
    setSource: (source: AlertSource) => void;
    repeat: boolean;
    setRepeat: (repeat: boolean) => void;
    price: string;
    setPrice: (price: string) => void;
    problem: 'empty' | 'invalid' | null;
    touched: boolean;
    extras: readonly ExtraDraft[];
    setExtras: (extras: ExtraDraft[]) => void;
    name: string;
    setName: (name: string) => void;
    message: string;
    setMessage: (message: string) => void;
    expires: string;
    setExpires: (expires: string) => void;
    delivery: DeliveryChoice;
    setDelivery: (choice: DeliveryChoice) => void;
    deliveryFacts: AlertDeliveryFacts;
    selected: AlertMarket | undefined;
    blockedReason: BlockedReason | null;
    locked: boolean;
    capNote: 'extraCapLoading' | 'extraCapFailed' | 'extraCapUnset' | null;
    atCap: boolean;
    maxConditions: number | null;
    capState: string;
  };
  review: { intent: AlertIntent; duplicate: boolean } | null;
  ack: boolean;
  setAck: (ack: boolean) => void;
  evaluation: { canFire: boolean; note: EvaluationNote } | null;
  act: {
    toReview: () => void;
    back: () => void;
    save: () => void;
    checkAgain: () => void;
    saveAgain: () => void;
    dismissUnsure: () => void;
    setActive: (alert: PriceAlert) => void;
    saveEdit: (alert: PriceAlert, edit: AlertEdit) => void;
    remove: (alert: PriceAlert) => void;
    cancel: (alert: PriceAlert) => void;
  };
};
