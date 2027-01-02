/**
 * ONE LINE: the contract and the one place that decides who speaks.
 *
 * Every moment (`start`, `before`, `open`, `day`, `loss`, `win`, `leave`, `sold`, `held`) is a pure function `(facts: Facts) => Line | null`.
 * `pick(facts, speakers, silence)` runs them and returns at most one `Line`, strictly ordered:
 *   forced close near -> unprotected trade -> day's limit -> safe money -> win -> what a stop sold or a limit held back.
 * Ignored three times, a line goes quiet — except when a forced close is near.
 *
 * Pure data types live in `../../plug/lines.ts` and pure arbitration helpers in `../../base/one-line.ts` so `ui/` and
 * `base/command/` can share the exact same contract without importing `live/`.
 */
export type { Dec, Draft, Time } from '../../plug.ts';
export type { Facts, Line, LineFigure, LinePress, Lines, Moment, MoneyMove, Open, Silence, Speaker, Urgency } from '../../plug/lines.ts';
export {
  EMPTY_SILENCE,
  ONE_LINE_STORAGE_KEY,
  ONE_LINE_SWITCH,
  SILENCE_AFTER,
  TEST_MONEY_MARKER_SELECTOR,
  URGENCY_ORDER,
  chooseLine,
  clearSilence,
  compareLines,
  deskSlotOf,
  isDayLimitOffer,
  isDraft,
  isMoneyMove,
  isOpen,
  isSilenced,
  isTestMoneyPage,
  isUrgentNotice,
  isValidLine,
  oneLineOn,
  recordDismiss,
  recordIgnore,
  urgencyOf,
  type SwitchEnv,
} from '../../base/one-line.ts';
export { suggestDayLimit } from '../../base/day-limit.ts';
export { day } from './day.ts';
export { leave } from './leave.ts';
export { createLines, type KeptValue, type LinesDeps } from './live.ts';
export { createHeldBack, type HeldBack } from './held-back.ts';
export { createLoanLine } from './loan.ts';
export { createSoldLine, createStopSold } from './sold.ts';
export { SPEAKERS, lineId, pick } from './speakers.ts';
export {
  EMPTY_NOTICE_MEMORY,
  OFF_SCREEN_SERVER_GAPS,
  deliverBrowserNotice,
  noticesAllowed,
  planUrgentNotice,
  type NoticeEligibility,
  type NoticeMemory,
  type NoticePlan,
  type UrgentNoticePayload,
} from './urgent-notice.ts';
