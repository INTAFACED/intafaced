// The only file in the Pay screen that knows where the shared pieces come from: the data layer in ../../data, and the
// existing personal-pay client (its mutation guard is the safety layer; UI-SPEC principle 6). The screen draws only from
// the Volt kit (@intafaced/ui/lit), imported where it is drawn.

export { createActivityFeed, fmtAmount, refusalCopy, withDeviceHandles } from '../../../data';
export type { ActivityFeed, ActivityItem, Loadable } from '../../../data';
export { dec, str } from '../../../data/decimal';
export { classifyFailure } from '../../../data/poll';
export { formatAmount, parseAmount } from '../../../shared/money';
export { fractionDigits } from '../../../data/decimal';
export {
  fetchMe,
  fetchMyPayQr,
  fetchPayeeCard,
  fetchSavedRecipients,
  PAY_QR_KEY_UNSET,
  resolveHandle,
  resolvePayQr,
  cleanHandle,
  type MeOutcome,
  type PayQrOutcome,
  type PayQrResolveOutcome,
  type ResolveOutcome,
  type SavedRecipientsOutcome,
} from '../../../data/identity';
export {
  addReceiveContact,
  contactKind,
  fetchReceiveContacts,
  removeReceiveContact,
  resolveContact,
  verifyReceiveContact,
  type ReceiveChannel,
  type ReceiveContact,
  type ReceiveContactCode,
  type ReceiveContactList,
} from '../../../data/receive-contacts';
export {
  answerWaitingPayment,
  fetchReceiveRule,
  fetchWaitingPayments,
  setReceiveRule,
  type ReceivedHold,
  type ReceiveRule,
  type StrangerRule,
} from '../../../data/received-holds';
export {
  changeHandle,
  fetchHandleSettings,
  setHandleDiscoverable,
  type HandleChangeCode,
  type HandleSettings,
} from '../../../data/handle-settings';

export { useSession } from '../../session';
export { createPersonalPayApi, type PersonalPayApi } from '../pay-api';
export { sendInput } from '../schemas';
export { pendingKey as bankPendingKey, pendingOutcomes } from '../../money';
export { AccountDetailsByCurrency } from '../../money';
export type { ApiClient, ApiResult } from '../../../shared/api';
export { navigate } from '../../../app/location';
export { isHiddenPath } from '../../../app/feature-registry';

export {
  addRequest,
  applyPrefill,
  cleanAmount,
  cleanNote,
  contactLabel,
  contactsFrom,
  NOTE_MAX,
  parseRequestLink,
  parseRequestSearch,
  readRequests,
  readSent,
  receiptText,
  recordSent,
  removeRequest,
  requestPath,
  type Contact,
  type PaymentRequest,
  type RequestEntry,
  type SentEntry,
} from '../personal/personal-model';

export { PersonalRoom } from '../personal/rooms/PersonalRoom';
export { personalRoomFor, requestRoomHref } from '../personal/rooms/rooms';
export { confirmWithStepUp, type StepUpMethod } from '../../account';
// The confirmation request for exactly one send to a person: the fields svc-bank hashes for `transfers.toUser`.
export { personSendStepUp } from '../../money';
