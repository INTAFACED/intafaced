import { createHash } from 'node:crypto';
import { SAME_PERSON_ACTION_TYPES, type SamePersonActionType } from './action-approval.js';
import {
  ANTI_PHISHING_STEP_UP_PURPOSE,
  ANTI_PHISHING_STEP_UP_SCOPE,
  SECURITY_LOCK_UNLOCK_STEP_UP_PURPOSE,
  SECURITY_LOCK_UNLOCK_STEP_UP_SCOPE,
} from './identity.js';
import { RECOVERY_KEY_STEP_UP_PURPOSE, RECOVERY_KEY_STEP_UP_SCOPE } from './identity-recovery.js';
import { DEVICE_KEY_STEP_UP_PURPOSE, DEVICE_KEY_STEP_UP_SCOPE } from './device-signature.js';
import { AGENT_LIMIT_FIELDS, NO_LIMIT, OWN_AGENT_LIMIT_FIELDS } from './agent-limits-step-up.js';

export const CUSTOMER_STEP_UP_CHALLENGE_TTL_SECONDS = 120;

const AMOUNT_RE = /^\d+(\.\d{1,18})?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isoInstant = (value: string) =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value;

const sendNote = (value: string) =>
  value !== '' && value === value.trim() && [...value].length <= 140 && !/[\u0000-\u001F\u007F]/.test(value);
const sendReference = (value: string) => value !== '' && value === value.trim() && value.length <= 64 && /^[\x20-\x7E]+$/.test(value);

export type CustomerStepUpDoor = {
  readonly scope: SamePersonActionType;
  readonly purpose: string;
  readonly clientFields: readonly string[];
  readonly optionalFields?: Readonly<Record<string, (value: string) => boolean>>;
  readonly amountField?: string;
  readonly targetField?: string;
  readonly targetRequired: boolean;
  readonly emptyOk: readonly string[];
  readonly decimalFields: readonly string[];
  readonly fixed: Readonly<Record<string, string>>;
  readonly shapes?: Readonly<Record<string, (value: string) => boolean>>;
};

export const CUSTOMER_STEP_UP_DOORS: readonly CustomerStepUpDoor[] = [
  {
    scope: 'bank.step_up.transfers.toUser',
    purpose: 'transfers.toUser',
    clientFields: ['transferId', 'fromSpaceId', 'toUserId', 'assetId', 'amount'],
    optionalFields: { note: sendNote, reference: sendReference, requestId: (value) => UUID_RE.test(value) },
    amountField: 'amount',
    targetField: 'toUserId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.transfers.create',
    purpose: 'transfers.create',
    clientFields: ['transferId', 'fromSpaceId', 'toSpaceId', 'assetId', 'amount'],
    optionalFields: { note: sendNote, reference: sendReference },
    amountField: 'amount',
    targetField: 'toSpaceId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.transfers.scheduleToUser',
    purpose: 'transfers.scheduleToUser',
    clientFields: ['scheduleId', 'fromSpaceId', 'toUserId', 'assetId', 'amount', 'cadence', 'startsAt', 'endsAt'],
    amountField: 'amount',
    targetField: 'toUserId',
    targetRequired: true,
    emptyOk: ['endsAt'],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.transfers.schedule',
    purpose: 'transfers.schedule',
    clientFields: ['scheduleId', 'fromSpaceId', 'toSpaceId', 'assetId', 'amount', 'cadence', 'startsAt', 'endsAt'],
    amountField: 'amount',
    targetField: 'toSpaceId',
    targetRequired: true,
    emptyOk: ['endsAt'],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.business.runPayroll',
    purpose: 'business.runPayroll',
    clientFields: ['payrollId', 'accountId', 'fromSpaceId', 'assetId', 'lines'],
    targetField: 'accountId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.business.proposeTransfer',
    purpose: 'business.proposeTransfer',
    clientFields: ['clientId', 'accountId', 'fromSpaceId', 'toSpaceId', 'assetId', 'amount'],
    amountField: 'amount',
    targetField: 'toSpaceId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.business.approve',
    purpose: 'business.approve',
    clientFields: ['approvalId'],
    targetField: 'approvalId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.business.addMember',
    purpose: 'business.addMember',
    clientFields: ['accountId', 'userId', 'role'],
    targetField: 'userId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.business.removeMember',
    purpose: 'business.removeMember',
    clientFields: ['accountId', 'userId', 'requestId'],
    targetField: 'userId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessTeam.propose',
    purpose: 'businessTeam.propose',
    clientFields: ['accountId', 'paymentId', 'payee', 'paymentType', 'amount'],
    amountField: 'amount',
    targetField: 'payee',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessTeam.approve',
    purpose: 'businessTeam.approve',
    clientFields: ['paymentId'],
    targetField: 'paymentId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessTeam.invite',
    purpose: 'businessTeam.invite',
    clientFields: ['accountId', 'inviteId', 'email', 'role', 'roleId'],
    targetField: 'inviteId',
    targetRequired: true,
    emptyOk: ['email', 'role', 'roleId'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessTeam.acceptInvite',
    purpose: 'businessTeam.acceptInvite',
    clientFields: ['tokenHash'],
    targetField: 'tokenHash',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
    shapes: { tokenHash: (v: string) => /^[0-9a-f]{64}$/.test(v) },
  },
  {
    scope: 'bank.step_up.businessTeam.assignRole',
    purpose: 'businessTeam.assignRole',
    clientFields: ['accountId', 'userId', 'roleId'],
    targetField: 'userId',
    targetRequired: true,
    emptyOk: ['roleId'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessBills.pay',
    purpose: 'businessBills.pay',
    clientFields: ['billId', 'paymentId', 'scheduledFor'],
    targetField: 'paymentId',
    targetRequired: true,
    emptyOk: ['scheduledFor'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessPayouts.confirmRun',
    purpose: 'businessPayouts.confirmRun',
    clientFields: ['runId'],
    targetField: 'runId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessPayouts.approveRun',
    purpose: 'businessPayouts.approveRun',
    clientFields: ['runId'],
    targetField: 'runId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessPayouts.payBatch',
    purpose: 'businessPayouts.payBatch',
    clientFields: ['accountId', 'batchId'],
    targetField: 'batchId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessCards.approveAndPay',
    purpose: 'businessCards.approveAndPay',
    clientFields: ['claimId'],
    targetField: 'claimId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.businessBooks.exportStatement',
    purpose: 'businessBooks.exportStatement',
    clientFields: ['accountId', 'exportId', 'from', 'to'],
    targetField: 'accountId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
    shapes: { accountId: (v) => UUID_RE.test(v), exportId: (v) => UUID_RE.test(v), from: isoInstant, to: isoInstant },
  },
  {
    scope: 'bank.step_up.business.setMemberRole',
    purpose: 'business.setMemberRole',
    clientFields: ['accountId', 'userId', 'role', 'requestId'],
    targetField: 'userId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.unfreeze',
    purpose: 'cards.setStatus',
    clientFields: ['cardId', 'fromStatus', 'status'],
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: { status: 'active' },
  },
  {
    scope: 'bank.step_up.cards.issue',
    purpose: 'cards.issue',
    clientFields: ['cardId', 'assetId', 'settlementAssetId', 'cashbackBps', 'perAuthorizationLimit', 'cardType', 'shippingAddress'],
    amountField: 'perAuthorizationLimit',
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: ['settlementAssetId', 'cashbackBps', 'shippingAddress'],
    decimalFields: ['perAuthorizationLimit'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.setLimits',
    purpose: 'cards.setLimits',
    clientFields: ['cardId', 'commandId', 'perAuthorizationLimit', 'dailyLimit', 'monthlyLimit', 'cashLimit'],
    amountField: 'perAuthorizationLimit',
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: ['dailyLimit', 'monthlyLimit', 'cashLimit'],
    decimalFields: ['perAuthorizationLimit'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.reveal',
    purpose: 'cards.reveal',
    clientFields: ['cardId', 'revealId'],
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.pinReveal',
    purpose: 'cards.pinReveal',
    clientFields: ['cardId', 'revealId'],
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.pinSet',
    purpose: 'cards.pinSet',
    clientFields: ['cardId', 'commandId'],
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.activate',
    purpose: 'cards.activate',
    clientFields: ['cardId'],
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.order',
    purpose: 'cards.order',
    clientFields: [
      'cardId',
      'assetId',
      'perAuthorizationLimit',
      'cardType',
      'country',
      'termsVersion',
      'usesAllowed',
      'designId',
      'deliverySpeed',
      'shippingAddress',
    ],
    amountField: 'perAuthorizationLimit',
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: ['usesAllowed', 'designId', 'deliverySpeed', 'shippingAddress'],
    decimalFields: ['perAuthorizationLimit'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.cards.updateShipping',
    purpose: 'cards.updateShipping',
    clientFields: ['cardId', 'requestId', 'shippingAddress'],
    targetField: 'cardId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },

  {
    scope: 'bank.step_up.ownMoves.toWallet',
    purpose: 'ownMoves.toWallet',
    clientFields: ['moveId', 'assetId', 'amount', 'wallet'],
    optionalFields: { direction: (v) => v === 'in' || v === 'out' },
    amountField: 'amount',
    targetField: 'wallet',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
    shapes: { moveId: (v) => UUID_RE.test(v), wallet: (v) => /^0x[0-9a-f]{40}$/.test(v) },
  },
  {
    scope: 'bank.step_up.ramps.offramp',
    purpose: 'ramps.offramp',
    clientFields: ['offrampId', 'assetId', 'amount', 'kind', 'destinationRef', 'clientRef'],
    amountField: 'amount',
    targetField: 'destinationRef',
    targetRequired: false,
    emptyOk: ['destinationRef'],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.ramps.setWithdrawDestination',
    purpose: 'ramps.setWithdrawDestination',
    clientFields: ['kind', 'ref'],
    targetField: 'ref',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'p2p.step_up.trades.take',
    purpose: 'trades.take',
    clientFields: ['offerId', 'amount', 'method'],
    optionalFields: { quoteId: (value) => UUID_RE.test(value) },
    amountField: 'amount',
    targetField: 'offerId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'p2p.step_up.trades.confirmReceived',
    purpose: 'trades.confirmReceived',
    clientFields: ['tradeId'],
    targetField: 'tradeId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'p2p.step_up.instruments.change',
    purpose: 'instruments.change',
    clientFields: ['instrumentId', 'change', 'detailsDigest'],
    targetField: 'instrumentId',
    targetRequired: true,
    emptyOk: ['detailsDigest'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'trade.step_up.bots.grid.withdrawProfit',
    purpose: 'bots.grid.withdrawProfit',
    clientFields: ['botId', 'requestId', 'asset', 'amount'],
    amountField: 'amount',
    targetField: 'botId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'trade.step_up.copy.flatten',
    purpose: 'copy.flatten',
    clientFields: ['followId', 'requestId'],
    targetField: 'followId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'trade.step_up.venue.withdraw',
    purpose: 'venue.withdraw',
    clientFields: ['withdrawalKey', 'owner', 'subAccount', 'asset', 'amount', 'destination'],
    amountField: 'amount',
    targetField: 'withdrawalKey',
    targetRequired: true,
    emptyOk: ['subAccount'],
    decimalFields: ['amount'],
    fixed: {},
    shapes: {
      withdrawalKey: (value) => /^[a-z][a-z0-9-]*:.{1,160}$/.test(value),
      owner: (value) => /^0x[0-9a-f]{40}$/.test(value),
      destination: (value) => /^0x[0-9a-f]{40}$/.test(value),
    },
  },
  {
    scope: 'trade.step_up.venue.agentAccount',
    purpose: 'venue.agentAccount',
    clientFields: ['accountId', 'owner', 'asset', 'cap', 'fund'],
    amountField: 'fund',
    targetField: 'accountId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['cap', 'fund'],
    fixed: {},
    shapes: {
      accountId: (value) => UUID_RE.test(value),
      owner: (value) => /^0x[0-9a-f]{40}$/.test(value),
    },
  },
  {
    scope: 'trade.step_up.venue.agentConnect',
    purpose: 'venue.agentConnect',
    clientFields: ['keyId', 'accountId'],
    targetField: 'keyId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
    shapes: {
      keyId: (value) => UUID_RE.test(value),
      accountId: (value) => UUID_RE.test(value),
    },
  },
  {
    scope: 'trade.step_up.venue.agentLimits',
    purpose: 'venue.agentLimits',
    clientFields: ['accountId', ...AGENT_LIMIT_FIELDS],
    targetField: 'accountId',
    targetRequired: true,
    emptyOk: AGENT_LIMIT_FIELDS,
    decimalFields: AGENT_LIMIT_FIELDS,
    fixed: {},
    shapes: { accountId: (value) => UUID_RE.test(value) },
  },
  {
    scope: 'agents.step_up.own.limits',
    purpose: 'own.limits',
    clientFields: ['agentId', ...OWN_AGENT_LIMIT_FIELDS],
    targetField: 'agentId',
    targetRequired: true,
    emptyOk: OWN_AGENT_LIMIT_FIELDS,
    decimalFields: OWN_AGENT_LIMIT_FIELDS.filter((field) => field !== 'hardLimitTo'),
    fixed: {},
    shapes: {
      agentId: (value) => UUID_RE.test(value),
      hardLimitTo: (value) => value === NO_LIMIT || AMOUNT_RE.test(value),
    },
  },
  {
    scope: 'token.step_up.governance.setRole',
    purpose: 'governance.setRole',
    clientFields: ['userId', 'role', 'expectedRevision'],
    targetField: 'userId',
    targetRequired: true,
    emptyOk: ['role'],
    decimalFields: [],
    fixed: {},
    shapes: {
      userId: (value) => /^[A-Za-z0-9._:-]{1,128}$/.test(value),
      role: (value) => ['controller', 'admin', 'moderator', 'author'].includes(value),
      expectedRevision: (value) => /^(?:0|[1-9]\d{0,8})$/.test(value),
    },
  },
  {
    scope: 'pay.step_up.payoutDestination.set',
    purpose: 'payoutDestination.set',
    clientFields: ['merchantId', 'railId', 'kind', 'ref'],
    targetField: 'ref',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'pay.step_up.receivingWallet.save',
    purpose: 'receivingWallet.save',
    clientFields: ['merchantId', 'family', 'extendedPublicKey'],
    targetField: 'extendedPublicKey',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'bank.step_up.bills.pay',
    purpose: 'bills.pay',
    clientFields: ['idempotencyKey', 'billerId', 'reference', 'fromSpaceId', 'assetId', 'amount'],
    amountField: 'amount',
    targetField: 'billerId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.bills.recurring',
    purpose: 'bills.recurring',
    clientFields: ['idempotencyKey', 'billerId', 'reference', 'fromSpaceId', 'assetId', 'amount', 'cadence', 'startsAt', 'endsAt'],
    amountField: 'amount',
    targetField: 'billerId',
    targetRequired: true,
    emptyOk: ['endsAt'],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'bank.step_up.global.send',
    purpose: 'global.send',
    clientFields: [
      'idempotencyKey',
      'fromSpaceId',
      'assetId',
      'amount',
      'toCurrency',
      'recipientId',
      'country',
      'deliveryMethod',
      'compliance',
    ],
    optionalFields: { quoteId: (value) => UUID_RE.test(value) },
    amountField: 'amount',
    targetField: 'recipientId',
    targetRequired: true,
    emptyOk: ['compliance'],
    decimalFields: ['amount'],
    fixed: {},
  },
  {
    scope: 'identity.step_up.email_change',
    purpose: 'account.email.change',
    clientFields: ['newEmail'],
    targetField: 'newEmail',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.phone_change',
    purpose: 'account.phone.change',
    clientFields: ['newPhone'],
    targetField: 'newPhone',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.phone_remove',
    purpose: 'account.phone.remove',
    clientFields: ['phone'],
    targetField: 'phone',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.close_account',
    purpose: 'account.close',
    clientFields: ['intent', 'clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.passkey_add',
    purpose: 'account.passkey.add',
    clientFields: ['label', 'clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: ['label'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.passkey_remove',
    purpose: 'account.passkey.remove',
    clientFields: ['credentialId', 'clientRequestId'],
    targetField: 'credentialId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.passkey_rename',
    purpose: 'account.passkey.rename',
    clientFields: ['credentialId', 'label', 'clientRequestId'],
    targetField: 'credentialId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.passkey_purposes',
    purpose: 'account.passkey.purposes',
    clientFields: ['credentialId', 'purposes', 'clientRequestId'],
    targetField: 'credentialId',
    targetRequired: true,
    emptyOk: ['purposes'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.passkey_second_step',
    purpose: 'account.passkey.secondStep',
    clientFields: ['on', 'clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.totp_add',
    purpose: 'account.totp.add',
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.totp_replace',
    purpose: 'account.totp.replace',
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.totp_disable',
    purpose: 'account.totp.disable',
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.recovery_codes_regenerate',
    purpose: 'account.recoveryCodes.regenerate',
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.password_change_with_second_factor',
    purpose: 'account.password.change',
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.fund_password_set',
    purpose: 'account.fundPassword.set',
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.limits_loosen',
    purpose: 'account.limits.loosen',
    clientFields: ['limitKey', 'newValue', 'clientRequestId'],
    targetField: 'limitKey',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.self_freeze_lift',
    purpose: 'account.selfFreeze.lift',
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.trusted_device_remove',
    purpose: 'account.trustedDevice.remove',
    clientFields: ['deviceId', 'clientRequestId'],
    targetField: 'deviceId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.trusted_device_approve',
    purpose: 'account.trustedDevice.approve',
    clientFields: ['flowId'],
    targetField: 'flowId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.link_method',
    purpose: 'account.signinMethod.link',
    clientFields: ['method', 'clientRequestId'],
    targetField: 'method',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.unlink_method',
    purpose: 'account.signinMethod.unlink',
    clientFields: ['method', 'clientRequestId'],
    targetField: 'method',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: RECOVERY_KEY_STEP_UP_SCOPE,
    purpose: RECOVERY_KEY_STEP_UP_PURPOSE,
    clientFields: ['change', 'target', 'clientRequestId'],
    targetField: 'target',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: DEVICE_KEY_STEP_UP_SCOPE,
    purpose: DEVICE_KEY_STEP_UP_PURPOSE,
    clientFields: ['fingerprint', 'clientRequestId'],
    targetField: 'fingerprint',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
    shapes: { fingerprint: (value) => /^[0-9a-f]{64}$/.test(value) },
  },
  {
    scope: 'identity.step_up.sub_account_delete',
    purpose: 'account.subAccount.delete',
    clientFields: ['subAccountId', 'clientRequestId'],
    targetField: 'subAccountId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: 'identity.step_up.sub_account_edit',
    purpose: 'account.subAccount.edit',
    clientFields: ['subAccountId', 'label', 'purpose', 'clientRequestId'],
    targetField: 'subAccountId',
    targetRequired: true,
    emptyOk: ['purpose'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: ANTI_PHISHING_STEP_UP_SCOPE,
    purpose: ANTI_PHISHING_STEP_UP_PURPOSE,
    clientFields: ['code', 'clientRequestId'],
    targetRequired: false,
    emptyOk: ['code'],
    decimalFields: [],
    fixed: {},
  },
  {
    scope: SECURITY_LOCK_UNLOCK_STEP_UP_SCOPE,
    purpose: SECURITY_LOCK_UNLOCK_STEP_UP_PURPOSE,
    clientFields: ['clientRequestId'],
    targetField: 'clientRequestId',
    targetRequired: true,
    emptyOk: [],
    decimalFields: [],
    fixed: {},
  },
];

export function doorForScope(scope: string): CustomerStepUpDoor | undefined {
  return CUSTOMER_STEP_UP_DOORS.find((door) => door.scope === scope);
}

export function canonicalPayrollLines(lines: ReadonlyArray<{ toSpaceId: string; amount: string }>): string {
  return JSON.stringify(
    lines
      .map((line) => [line.toSpaceId, line.amount] as const)
      .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1)),
  );
}

export function customerStepUpPayloadHash(actionType: string, fields: Record<string, string>): string {
  const sortedCopy: Record<string, string> = {};
  for (const key of Object.keys(fields).sort()) {
    const value = fields[key];
    if (value !== undefined) sortedCopy[key] = value;
  }
  const payload = JSON.stringify({ actionType, fields: sortedCopy });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

export type CustomerStepUpBeginInput = {
  readonly scope: string;
  readonly purpose: string;
  readonly amount?: string;
  readonly target?: string;
  readonly fields: Readonly<Record<string, string>>;
};

export type CustomerStepUpBindFailure =
  'step_up.unknown_scope' | 'step_up.purpose' | 'step_up.amount' | 'step_up.target' | 'step_up.fields';

export type CustomerStepUpBinding =
  | {
      readonly ok: true;
      readonly scope: SamePersonActionType;
      readonly purpose: string;
      readonly amount: string | null;
      readonly target: string | null;
      readonly payloadHash: string;
    }
  | { readonly ok: false; readonly code: CustomerStepUpBindFailure };

function fieldShapeOk(door: CustomerStepUpDoor, key: string, value: string): boolean {
  if (value.length > 4000) return false;
  if (value.length === 0) return door.emptyOk.includes(key);
  if (door.decimalFields.includes(key) && !AMOUNT_RE.test(value)) return false;
  if (key === 'cashbackBps') {
    if (!/^(?:0|[1-9]\d{0,4})$/.test(value)) return false;
    if (Number(value) > 10_000) return false;
  }
  const fixed = door.fixed[key];
  if (fixed !== undefined && value !== fixed) return false;
  const shape = door.shapes?.[key];
  if (shape && !shape(value)) return false;
  return true;
}

export function bindCustomerStepUp(actor: string, input: CustomerStepUpBeginInput): CustomerStepUpBinding {
  if (!(SAME_PERSON_ACTION_TYPES as readonly string[]).includes(input.scope)) {
    return { ok: false, code: 'step_up.unknown_scope' };
  }
  const door = doorForScope(input.scope);
  if (!door) return { ok: false, code: 'step_up.unknown_scope' };
  if (input.purpose !== door.purpose) return { ok: false, code: 'step_up.purpose' };

  const keys = Object.keys(input.fields);
  const optional = door.optionalFields ?? {};
  const sentOptional = keys.filter((key) => Object.hasOwn(optional, key));
  if (
    keys.includes('actor') ||
    keys.length !== door.clientFields.length + sentOptional.length ||
    door.clientFields.some((key) => !keys.includes(key))
  ) {
    return { ok: false, code: 'step_up.fields' };
  }
  for (const key of door.clientFields) {
    const value = input.fields[key];
    if (value === undefined || !fieldShapeOk(door, key, value)) return { ok: false, code: 'step_up.fields' };
  }
  for (const key of sentOptional) if (!optional[key]!(input.fields[key]!)) return { ok: false, code: 'step_up.fields' };

  if (door.amountField) {
    const sent = input.fields[door.amountField];
    if (input.amount === undefined || input.amount !== sent) return { ok: false, code: 'step_up.amount' };
  } else if (input.amount !== undefined) {
    return { ok: false, code: 'step_up.amount' };
  }

  if (door.targetField) {
    const sent = input.fields[door.targetField] ?? '';
    if (door.targetRequired) {
      if (input.target === undefined || input.target !== sent) return { ok: false, code: 'step_up.target' };
    } else if ((input.target ?? '') !== sent) {
      return { ok: false, code: 'step_up.target' };
    }
  } else if (input.target !== undefined) {
    return { ok: false, code: 'step_up.target' };
  }

  const fields: Record<string, string> = { actor };
  for (const key of door.clientFields) fields[key] = input.fields[key]!;
  for (const key of sentOptional) fields[key] = input.fields[key]!;
  return {
    ok: true,
    scope: door.scope,
    purpose: door.purpose,
    amount: input.amount ?? null,
    target: input.target ?? null,
    payloadHash: customerStepUpPayloadHash(door.scope, fields),
  };
}
