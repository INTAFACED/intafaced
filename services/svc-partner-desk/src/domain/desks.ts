import { randomBytes } from 'node:crypto';
import type {
  ApprovalRequest,
  ApprovalResult,
  DeskView,
  InviteView,
  MembershipView,
  Recipient,
  VersionedTerms,
} from '@intafaced/partner-desk-contract';
import { tidyName } from '@intafaced/partner-desk-contract';
import { BETA_TESTNET_CHAIN_IDS } from '@intafaced/config';
import {
  HL_SIGNATURE_CHAIN_ID,
  HL_TESTNET_CHAIN,
  USER_SIGNED_TYPES,
  recoverTypedDataSigner,
  userSignedTypedData,
  type UserSignedTypedData,
} from '@intafaced/venue-hyperliquid';
import { instant, isUniqueViolation, nextNonce, type Context, type Tx } from '../context.js';
import { Refusal, nothingSent, oldAttempt } from '../errors.js';
import { Once } from '../once.js';
import { onBehalfOf } from '../venue/client.js';
import { signedBody } from './order-bytes.js';
import { maximumToShow, readMaximum } from './approval.js';
import { closeOfToday, earnedFor, madeUpIn, membersFor } from './for-leader.js';
import { mustNotKeepFailing } from './orders.js';
import { VENUE_CAP_TENTHS_BP, checkedRecipients, mayGiveOut, feePercent, splitOf, termsOf } from './split.js';
import { SEEN_BEFORE } from './settle.js';
import { pretendsToBeUs, seen } from './pretends.js';
import { insertSplit, leaderPart, leaderShares, startOrRead, type LeaderShares } from './early.js';
import { takeReadings } from './statement.js';
import { sure } from '@intafaced/feature-kit';

export function ownerSettings(ctx: Context): { builder: string; feeTenthsBp: number; shares: LeaderShares } {
  const { PARTNER_DESK_BUILDER_ADDRESS: builder, PARTNER_DESK_APP_FEE_TENTHS_BP: fee } = ctx.env;
  if (builder === undefined) throw new Refusal('owner.builder_unset', "INTAFACED's builder address is not set yet.");
  if (fee === undefined) throw new Refusal('owner.app_fee_unset', 'The app fee is not set yet.');
  if (fee > VENUE_CAP_TENTHS_BP) throw new Refusal('fee.above_venue_cap', `Hyperliquid allows at most ${feePercent(VENUE_CAP_TENTHS_BP)}.`);
  return { builder: builder.toLowerCase(), feeTenthsBp: fee, shares: leaderShares(ctx.env) };
}

/** External: Hyperliquid, "Place an order": a sub-builder "must be an existing user". One wrong address would refuse the whole group's orders. */
async function checkOnVenue(ctx: Context, leader: string, recipients: readonly Recipient[]): Promise<void> {
  mustNotKeepFailing(ctx, leader);
  // One after the other: the first one that fails ends it, and the ones that passed are remembered.
  for (const { address } of recipients)
    // The leader's own wallet signed in here and has an account there, see `mustHaveAccount`. Asking again would use up half of what a
    // new leader may ask in their first minute.
    if (address !== leader && !(await ctx.venue.isUser(address))) {
      ctx.venue.failures.failed(leader);
      throw new Refusal(
        'split.recipient_not_on_venue',
        `Hyperliquid can only pay an address that has an account there already, and ${address} has none yet. Send a small amount to it there first, or use the address of your own wallet.`,
      );
    }
}

/** Asking the venue costs all desks a part of one shared limit. A wallet that is nobody there has no use for it. */
async function mustHaveAccount(ctx: Context, account: string): Promise<void> {
  if (!(await ctx.venue.hasAccount(account)))
    throw new Refusal('account.not_on_venue', 'Your wallet has no account at Hyperliquid yet. Make a deposit there first, then try again.');
}

async function startReadings(ctx: Context, recipients: readonly string[]): Promise<void> {
  if ((await takeReadings(ctx, recipients)).length > 0)
    throw new Refusal('venue.unavailable', 'The exchange didn’t answer just now, so nothing was saved. Try again in a few seconds.');
}

/**
 * A name that another leader goes by, or that reads like it: a member would take one for the other. First come, first served, and two at the same moment
 * wait for each other.
 */
async function nobodyElses(tx: Tx, leader: string, names: readonly string[]): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtext('partner_desk.names'))`;
  const others = await tx<{ name: string; led_by: string | null }[]>`
    SELECT name, led_by FROM partner_desk.desks WHERE leader <> ${leader} AND status = 'active'`;
  // '@harbour' is the handle of Harbour. Inside a name the sign stands for an a.
  const read = (name: string) => seen(name.trim().replace(/^@/, ''));
  const taken = new Set(others.flatMap(({ name, led_by }) => [name, led_by ?? '']).map(read));
  if (names.map(read).some((one) => one !== '' && taken.has(one)))
    throw new Refusal(
      'desk.name_someone_elses',
      'Another group or leader goes by this name already, and members would take one for the other. Choose another one.',
    );
}

export async function createDesk(
  ctx: Context,
  leader: string,
  input: { name: string; ledBy?: string | undefined; recipients: readonly Recipient[] },
): Promise<DeskView> {
  const owner = ownerSettings(ctx);
  if ([input.name, input.ledBy ?? ''].some(pretendsToBeUs))
    throw new Refusal(
      'desk.name_not_yours',
      'Members would take this name for INTAFACED or Hyperliquid. Choose a name of your own, for example the one your members know you by.',
    );
  const recipients = checkedRecipients(input.recipients, {
    builder: owner.builder,
    leaderShareMax: sure(await leaderPart(ctx, leader)).share,
  });
  await mustHaveAccount(ctx, leader);
  await checkOnVenue(ctx, leader, recipients);
  const now = await ctx.venue.time();
  // The first reading comes before the first order can exist.
  await startReadings(
    ctx,
    recipients.map((r) => r.address),
  );
  const id = await ctx.sql
    .begin(async (tx) => {
      await nobodyElses(tx, leader, [input.name, ...(input.ledBy === undefined ? [] : [input.ledBy])]);
      mayGiveOut(recipients, await startOrRead(tx, { shares: owner.shares, leader, now }));
      const [desk] = await tx<{ id: string }[]>`
        INSERT INTO partner_desk.desks (leader, name, led_by, invite_code, created_ms)
        VALUES (${leader}, ${tidyName(input.name)}, ${input.ledBy === undefined ? null : tidyName(input.ledBy)}, ${randomBytes(12).toString('base64url')}, ${now}) RETURNING id`;
      await insertSplit(tx, {
        deskId: sure(desk).id,
        split: { version: 1, builder: owner.builder, feeTenthsBp: owner.feeTenthsBp, recipients },
        sinceMs: now,
      });
      return sure(desk).id;
    })
    .catch((error: unknown) => {
      if (isUniqueViolation(error, 'desks_leader_name_key'))
        throw new Refusal('desk.name_taken', 'You already have a group with this name. Choose another one.');
      throw error;
    });
  return deskView(ctx, leader, id);
}

export async function ownDesk(ctx: Context, leader: string, deskId: string) {
  const [desk] = await ctx.sql<
    { id: string; leader: string; name: string; led_by: string | null; status: string; invite_code: string; created_ms: string }[]
  >`
    SELECT id, leader, name, led_by, status, invite_code, created_ms FROM partner_desk.desks WHERE id = ${deskId}`;
  if (!desk) throw new Refusal('desk.not_found', 'There is no such group.');
  if (desk.leader !== leader) throw new Refusal('desk.not_yours', 'Only the leader sees this.');
  return desk;
}

export async function newSplit(
  ctx: Context,
  { leader, deskId, input }: { leader: string; deskId: string; input: { recipients: readonly Recipient[] } },
): Promise<DeskView> {
  await ownDesk(ctx, leader, deskId);
  const owner = ownerSettings(ctx);
  const recipients = checkedRecipients(input.recipients, {
    builder: owner.builder,
    leaderShareMax: sure(await leaderPart(ctx, leader)).share,
  });
  await checkOnVenue(ctx, leader, recipients);
  await startReadings(
    ctx,
    recipients.map((r) => r.address),
  );
  const now = await ctx.venue.time();
  await ctx.sql.begin(async (tx) => {
    mayGiveOut(recipients, await startOrRead(tx, { shares: owner.shares, leader, now }));
    await tx`SELECT 1 FROM partner_desk.desks WHERE id = ${deskId} FOR UPDATE`;
    // One of these addresses can be a member's. That is not said here, or a leader could try out whose wallet is in the desk. The member is
    // told: from now on no order of theirs goes out, see `checkMoneyPath`.
    const [last] = await tx<{ version: number }[]>`SELECT max(version) AS version FROM partner_desk.desk_splits WHERE desk_id = ${deskId}`;
    await insertSplit(tx, {
      deskId,
      split: { version: sure(last).version + 1, builder: owner.builder, feeTenthsBp: owner.feeTenthsBp, recipients },
      sinceMs: now,
    });
    // What Hyperliquid holds for another fee account says nothing about this one.
    await tx`UPDATE partner_desk.members SET venue_max_tenths_bp = NULL, venue_max_read_ms = NULL WHERE desk_id = ${deskId}
             AND (SELECT builder FROM partner_desk.desk_splits WHERE desk_id = ${deskId} AND version = ${sure(last).version}) <> ${owner.builder}`;
  });
  return deskView(ctx, leader, deskId);
}

export async function deskView(ctx: Context, leader: string, deskId: string): Promise<DeskView> {
  const desk = await ownDesk(ctx, leader, deskId);
  const split = await splitOf(ctx.sql, deskId);
  const { now } = await ctx.venue.clock();
  return {
    id: desk.id,
    name: desk.name,
    leader: desk.leader,
    ledBy: desk.led_by,
    status: desk.status,
    inviteCode: desk.invite_code,
    openedAt: instant(Number(desk.created_ms)),
    split: {
      version: split.version,
      feeTenthsBp: split.feeTenthsBp,
      recipients: [...split.recipients],
      createdAt: instant(split.createdAt),
    },
    terms: termsOf(split),
    ...(await membersFor(ctx, desk)),
    earned: await earnedFor(ctx, desk, now),
    howToClaim:
      'Hyperliquid holds the money under each payout address. Open app.hyperliquid-testnet.xyz/referrals with that wallet and press Claim Rewards. INTAFACED never holds it.',
    leaderPart: await leaderPart(ctx, leader),
    closeToday: await closeOfToday(ctx, desk.id, now),
    madeUp: await madeUpIn(ctx, desk.id),
  };
}

export async function readInvite(ctx: Context, code: string): Promise<InviteView> {
  const [desk] = await ctx.sql<{ id: string; name: string; leader: string; led_by: string | null }[]>`
    SELECT id, name, leader, led_by FROM partner_desk.desks WHERE invite_code = ${code} AND status = 'active'`;
  if (!desk)
    throw new Refusal('invite.not_found', 'This link leads to no group. Ask whoever sent it for the whole link, and open that one.');
  const split = await splitOf(ctx.sql, desk.id);
  return { deskId: desk.id, name: desk.name, leader: desk.leader, ledBy: desk.led_by, splitVersion: split.version, terms: termsOf(split) };
}

/** The desk an account trades in, on the terms it accepted, and what still waits for it. */
export async function membershipOf(ctx: Context, account: string) {
  const [m] = await ctx.sql<
    {
      desk_id: string;
      accepted_version: number;
      agreed_max_tenths_bp: number;
      venue_max_tenths_bp: number | null;
      read: string | null;
      name: string;
      leader: string;
      led_by: string | null;
    }[]
  >`
    SELECT m.desk_id, m.accepted_version, m.agreed_max_tenths_bp, m.venue_max_tenths_bp, m.venue_max_read_ms AS read, d.name, d.leader, d.led_by
    FROM partner_desk.members m JOIN partner_desk.desks d ON d.id = m.desk_id WHERE m.account = ${account} AND m.left_at IS NULL`;
  if (!m) return { memberOf: null, termsToAccept: null, approvalNeeded: false, approvalHeld: null, needsDeposit: false };
  const accepted = await splitOf(ctx.sql, m.desk_id, m.accepted_version);
  // The maximum can be changed at the venue without us. So the page says when it was read.
  const known = { most: m.venue_max_tenths_bp, readMs: m.read === null ? null : Number(m.read) };
  // The dear question is not asked about a wallet that is nobody at the exchange: it holds no approval.
  // While it can't be asked, that is no answer: the member still sees their desk, and can leave it.
  const needsDeposit = known.readMs === null && !(await ctx.venue.hasAccount(account).catch(() => true));
  const held = needsDeposit
    ? known
    : await maximumToShow(ctx, { account, builder: accepted.builder, known, agreed: m.agreed_max_tenths_bp });
  const current = await splitOf(ctx.sql, m.desk_id);
  const memberOf: InviteView = {
    deskId: m.desk_id,
    name: m.name,
    leader: m.leader,
    ledBy: m.led_by,
    splitVersion: accepted.version,
    terms: termsOf(accepted, m.agreed_max_tenths_bp),
  };
  const termsToAccept: VersionedTerms | null =
    current.version === accepted.version
      ? null
      : { version: current.version, terms: termsOf(current, Math.max(current.feeTenthsBp, m.agreed_max_tenths_bp)) };
  const approvalHeld =
    held.most === null || held.readMs === null ? null : { maximumFeePercent: feePercent(held.most), readAt: instant(held.readMs) };
  // The page names one maximum. Anything else at the venue, lower or higher, has to be signed right first.
  return { memberOf, termsToAccept, approvalNeeded: held.most !== m.agreed_max_tenths_bp, approvalHeld, needsDeposit };
}

/** The wallet names the network it is on when it signs. Only a public test network may be named. */
function walletChain(id: number | undefined): string {
  if (id === undefined) return HL_SIGNATURE_CHAIN_ID;
  if (!BETA_TESTNET_CHAIN_IDS.has(id))
    throw new Refusal(
      'wallet.not_a_test_network',
      `Your wallet is on a network that is not a test network (${id}). Switch it to Arbitrum Sepolia and try again.`,
    );
  return `0x${id.toString(16)}`;
}

interface ApprovalRow {
  id: string;
  member_id: string;
  desk_id: string;
  account: string;
  kind: 'approve' | 'withdraw';
  builder: string;
  max_tenths_bp: number;
  nonce: string;
  wallet_chain: string;
  state: string;
  /** The signed bytes, stored before they leave. Null: nothing was ever sent. */
  body: string | null;
  /** How often somebody was told that nothing of it was sent: see `submitOrder`. */
  told_unsent: number;
}

function approvalAction(row: ApprovalRow): { typed: UserSignedTypedData; actionJson: string } {
  const fields = {
    hyperliquidChain: HL_TESTNET_CHAIN,
    maxFeeRate: feePercent(row.max_tenths_bp),
    builder: row.builder,
  };
  const typed = userSignedTypedData(
    'HyperliquidTransaction:ApproveBuilderFee',
    USER_SIGNED_TYPES['HyperliquidTransaction:ApproveBuilderFee'],
    { ...fields, nonce: BigInt(row.nonce) },
    row.wallet_chain,
  );
  return {
    typed,
    actionJson: JSON.stringify({ type: 'approveBuilderFee', signatureChainId: row.wallet_chain, ...fields, nonce: Number(row.nonce) }),
  };
}

function approvalView(row: ApprovalRow): ApprovalRequest {
  const { typed } = approvalAction(row);
  return {
    approvalId: row.id,
    deskId: row.desk_id,
    kind: row.kind,
    maximumFeePercent: feePercent(row.max_tenths_bp),
    builder: row.builder,
    typedData: {
      domain: typed.domain,
      types: Object.fromEntries(Object.entries(typed.types).map(([name, fields]) => [name, fields.map((f) => ({ ...f }))])),
      primaryType: typed.primaryType,
      message: Object.fromEntries(Object.entries(typed.message).map(([k, v]) => [k, String(v)])),
    },
    attempt: row.told_unsent,
  };
}

/** One approval per account waits for a signature. A new one replaces it, so an old one can never be sent later through us. */
async function newApproval(
  tx: Tx,
  venueNow: number,
  input: {
    memberId: string;
    deskId: string;
    account: string;
    kind: 'approve' | 'withdraw';
    builder: string;
    maxTenthsBp: number;
    walletChain: string;
  },
): Promise<ApprovalRow> {
  const nonce = await nextNonce(tx, input.account, venueNow);
  await tx`UPDATE partner_desk.fee_approvals SET state = 'replaced' WHERE account = ${input.account} AND state IN ('prepared', 'sent')`;
  const [row] = await tx<ApprovalRow[]>`
    INSERT INTO partner_desk.fee_approvals (member_id, desk_id, account, kind, builder, max_tenths_bp, nonce, wallet_chain)
    VALUES (${input.memberId}, ${input.deskId}, ${input.account}, ${input.kind}, ${input.builder}, ${input.maxTenthsBp}, ${nonce.toString()}, ${input.walletChain})
    RETURNING *`;
  return sure(row);
}

export async function join(
  ctx: Context,
  {
    account,
    deskId,
    input,
  }: {
    account: string;
    deskId: string;
    input: {
      inviteCode: string;
      splitVersion: number;
      walletChainId?: number | undefined;
      trade?: string | undefined;
      madeUp?: number | undefined;
    };
  },
): Promise<MembershipView> {
  if (input.madeUp !== undefined && ctx.env.PARTNER_DESK_PRACTICE !== 'on')
    throw new Refusal('request.invalid', 'Made-up people only join where the money isn’t real.');
  const chain = walletChain(input.walletChainId);
  const invite = await readInvite(ctx, input.inviteCode);
  if (invite.deskId !== deskId) throw new Refusal('invite.not_found', 'This invite link is for another group.');
  // Somebody new has no money at the exchange yet. They are in all the same, so their leader sees that they came. The fee approval, which
  // the exchange takes only from an account, comes after the deposit: see `acceptSplit`.
  const isThere = await ctx.venue.hasAccount(account);
  const now = await ctx.venue.time();
  return onceIn(
    ctx.sql.begin(async (tx) => {
      const { memberId, split } = await enter(tx, {
        account,
        deskId,
        version: input.splitVersion,
        most: (fee) => fee,
        cameBy: input.trade ?? null,
        madeUp: input.madeUp ?? null,
      });
      const approval = isThere
        ? await newApproval(tx, now, {
            memberId,
            deskId,
            account,
            kind: 'approve',
            builder: split.builder,
            maxTenthsBp: split.feeTenthsBp,
            walletChain: chain,
          })
        : null;
      return { deskId, account, splitVersion: split.version, terms: termsOf(split), approval: approval && approvalView(approval) };
    }),
  );
}

/** Two joins of one wallet at the same moment: the database lets one in. */
export const onceIn = <T>(joining: Promise<T>): Promise<T> =>
  joining.catch((error: unknown) => {
    if (isUniqueViolation(error, 'members_one_active_desk'))
      throw new Refusal('member.already_in_a_desk', 'You joined a group a moment ago. Reload the page.');
    if (isUniqueViolation(error, 'members_one_made_up_set'))
      throw new Refusal('member.place_taken', 'This made-up person is in the group already. Each of them joins once.');
    throw error;
  });

/** Makes somebody a member on the terms they read, or keeps them one. Both ways in go through here: this page, and INTAFACED's app. */
export async function enter(
  tx: Tx,
  {
    account,
    deskId,
    version,
    most,
    cameBy,
    madeUp = null,
  }: {
    account: string;
    deskId: string;
    version: number;
    most: (feeTenthsBp: number) => number;
    cameBy: string | null;
    madeUp?: number | null;
  },
): Promise<{ memberId: string; split: Awaited<ReturnType<typeof splitOf>> }> {
  const [desk] = await tx<{ leader: string }[]>`SELECT leader FROM partner_desk.desks WHERE id = ${deskId} FOR SHARE`;
  const split = await splitOf(tx, deskId);
  if (sure(desk).leader === account || split.recipients.some((r) => r.address === account) || split.builder === account)
    throw new Refusal('member.earns_from_desk', 'This wallet is paid by the group, so it can’t trade in it. Use another wallet to trade.');
  if (split.version !== version)
    throw new Refusal('invite.terms_changed', 'The terms changed after you opened the invitation. Read the new ones, then join.');
  const [active] = await tx<{ id: string; desk_id: string }[]>`
    SELECT id, desk_id FROM partner_desk.members WHERE account = ${account} AND left_at IS NULL FOR UPDATE`;
  if (active && active.desk_id !== deskId)
    throw new Refusal('member.already_in_a_desk', 'This wallet is already in another group. Leave that one first.');
  const agreed = most(split.feeTenthsBp);
  if (active) {
    await tx`UPDATE partner_desk.members SET agreed_max_tenths_bp = ${agreed}, accepted_version = ${split.version} WHERE id = ${active.id}`;
    return { memberId: active.id, split };
  }
  const [row] = await tx<{ id: string }[]>`
    INSERT INTO partner_desk.members (desk_id, account, agreed_max_tenths_bp, accepted_version, came_by, made_up)
    VALUES (${deskId}, ${account}, ${agreed}, ${split.version}, ${cameBy}, ${madeUp}) RETURNING id`;
  return { memberId: sure(row).id, split };
}

async function builderOf(ctx: Context, deskId: string): Promise<string> {
  const [row] = await ctx.sql<{ builder: string }[]>`
    SELECT builder FROM partner_desk.desk_splits WHERE desk_id = ${deskId} ORDER BY version DESC LIMIT 1`;
  if (!row) throw new Refusal('member.not_in_a_desk', 'This wallet isn’t in this group. Join it first.');
  return row.builder;
}

/**
 * A member says yes to a changed split. No order carries the new split before that. The wallet signs again unless
 * Hyperliquid already holds exactly the maximum that is shown to the member: less would refuse the orders, and more is
 * not what the member agreed to.
 */
export async function acceptSplit(
  ctx: Context,
  { account, deskId, input }: { account: string; deskId: string; input: { splitVersion: number; walletChainId?: number | undefined } },
): Promise<MembershipView> {
  const chain = walletChain(input.walletChainId);
  await mustHaveAccount(ctx, account);
  const [before] = await ctx.sql<{ agreed: number }[]>`
    SELECT agreed_max_tenths_bp AS agreed FROM partner_desk.members WHERE account = ${account} AND desk_id = ${deskId} AND left_at IS NULL`;
  const { most: held, readMs } = await readMaximum(ctx, {
    account,
    builder: await builderOf(ctx, deskId),
    good: (most) => most === before?.agreed,
  });
  const now = await ctx.venue.time();
  return ctx.sql.begin(async (tx) => {
    await tx`SELECT 1 FROM partner_desk.desks WHERE id = ${deskId} FOR SHARE`;
    const [member] = await tx<{ id: string; agreed_max_tenths_bp: number }[]>`
      SELECT id, agreed_max_tenths_bp FROM partner_desk.members WHERE account = ${account} AND desk_id = ${deskId} AND left_at IS NULL FOR UPDATE`;
    if (!member) throw new Refusal('member.not_in_a_desk', 'This wallet isn’t in this group. Join it first.');
    const split = await splitOf(tx, deskId);
    if (split.version !== input.splitVersion)
      throw new Refusal('invite.terms_changed', 'The terms changed again. Read the new ones, then accept.');
    const most = Math.max(split.feeTenthsBp, member.agreed_max_tenths_bp);
    await tx`UPDATE partner_desk.members SET accepted_version = ${split.version}, agreed_max_tenths_bp = ${most}, venue_max_tenths_bp = ${held}, venue_max_read_ms = ${readMs}
             WHERE id = ${member.id}`;
    let approval: ApprovalRequest | null = null;
    if (held !== most)
      approval = approvalView(
        await newApproval(tx, now, {
          memberId: member.id,
          deskId,
          account,
          kind: 'approve',
          builder: split.builder,
          maxTenthsBp: most,
          walletChain: chain,
        }),
      );
    else await tx`UPDATE partner_desk.fee_approvals SET state = 'replaced' WHERE account = ${account} AND state IN ('prepared', 'sent')`;
    return { deskId, account, splitVersion: split.version, terms: termsOf(split, most), approval };
  });
}

/**
 * Whose permission there is to end: the newest address the member's wallet signed for and has not taken back since. INTAFACED's address can
 * change between two terms, so it need not be the one in the newest terms, nor in those the member said yes to. Null: they never signed.
 */
async function signedFor(tx: Tx, account: string): Promise<string | null> {
  const [row] = await tx<{ builder: string }[]>`
    SELECT a.builder FROM partner_desk.fee_approvals a
    WHERE a.account = ${account} AND a.kind = 'approve' AND a.body IS NOT NULL AND a.state <> 'rejected'
      AND NOT EXISTS (SELECT 1 FROM partner_desk.fee_approvals w WHERE w.account = a.account AND w.builder = a.builder
                      AND w.kind = 'withdraw' AND w.state = 'confirmed' AND w.nonce > a.nonce)
    ORDER BY a.nonce DESC LIMIT 1`;
  return row?.builder ?? null;
}

/** Leaving counts at once here. The zero-fee approval ends the fee at the venue as well, and can be asked for again until it is done. */
export async function leave(
  ctx: Context,
  { account, deskId, input }: { account: string; deskId: string; input: { walletChainId?: number | undefined } },
) {
  const chain = walletChain(input.walletChainId);
  // Leaving works also when the venue cannot be asked: then our clock carries on from its last answer.
  const { now } = await ctx.venue.clock();
  return ctx.sql.begin(async (tx) => {
    const [member] = await tx<{ id: string; accepted_version: number }[]>`
      SELECT id, accepted_version FROM partner_desk.members WHERE account = ${account} AND desk_id = ${deskId} ORDER BY joined_at DESC LIMIT 1 FOR UPDATE`;
    const [elsewhere] =
      await tx`SELECT 1 FROM partner_desk.members WHERE account = ${account} AND desk_id <> ${deskId} AND left_at IS NULL`;
    if (!member || elsewhere) throw new Refusal('member.not_in_a_desk', 'This wallet isn’t in this group. Join it first.');
    const [left] = await tx<{ left_at: Date }[]>`
      UPDATE partner_desk.members SET left_at = coalesce(left_at, now()) WHERE id = ${member.id} RETURNING left_at`;
    const leftAt = instant(sure(left).left_at);
    // Who left before they had money at the exchange has allowed nothing there, and it would refuse the end of nothing.
    const [allowed] = await tx`
      SELECT 1 FROM partner_desk.fee_approvals WHERE account = ${account}
      UNION ALL SELECT 1 FROM partner_desk.members WHERE account = ${account} AND venue_max_read_ms IS NOT NULL LIMIT 1`;
    if (!allowed) return { deskId, leftAt, approval: null };
    const builder = (await signedFor(tx, account)) ?? (await splitOf(tx, deskId, member.accepted_version)).builder;
    const approval = await newApproval(tx, now, {
      memberId: member.id,
      deskId,
      account,
      kind: 'withdraw',
      builder,
      maxTenthsBp: 0,
      walletChain: chain,
    });
    return { deskId, leftAt, approval: approvalView(approval) };
  });
}

/**
 * The venue shows that this permission is ended. If the wallet signed for another address of INTAFACED before, that one is still allowed: its end
 * is prepared in the same step, so the page asks for it as well, also after a reload. The rows are locked in the order in which `leave` does it.
 */
async function endedOne(ctx: Context, row: ApprovalRow): Promise<void> {
  await ctx.sql.begin(async (tx) => {
    await tx`SELECT 1 FROM partner_desk.members WHERE id = ${row.member_id} FOR UPDATE`;
    await tx`SELECT 1 FROM partner_desk.accounts WHERE account = ${row.account} FOR UPDATE`;
    // Nothing is to be ended for somebody who joined again meanwhile: that replaced this one.
    const ended = await tx`
      UPDATE partner_desk.fee_approvals SET state = 'confirmed', detail = NULL WHERE id = ${row.id} AND state = 'sent' RETURNING 1`;
    const builder = ended.length === 0 ? null : await signedFor(tx, row.account);
    if (builder === null) return;
    await newApproval(tx, ctx.venue.about() ?? 0, {
      memberId: row.member_id,
      deskId: row.desk_id,
      account: row.account,
      kind: 'withdraw',
      builder,
      maxTenthsBp: 0,
      walletChain: row.wallet_chain,
    });
  });
}

export async function submitApproval(
  ctx: Context,
  { account, deskId, input }: { account: string; deskId: string; input: { approvalId: string; signature: string; attempt: number } },
): Promise<ApprovalResult> {
  const read = async (): Promise<ApprovalRow | undefined> =>
    (
      await ctx.sql<ApprovalRow[]>`
        SELECT * FROM partner_desk.fee_approvals WHERE id = ${input.approvalId} AND account = ${account} AND desk_id = ${deskId}`
    )[0];
  return approving.run(input.approvalId, `${account} ${input.signature} ${input.attempt}`, async () => {
    const row = await read();
    try {
      // Ending a fee has a room that nothing else can use up.
      return await (row?.kind === 'withdraw'
        ? onBehalfOf({ lane: 'leaving', account }, () => sendApproval(ctx, { account, row, input }))
        : sendApproval(ctx, { account, row, input }));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      // The signed bytes are stored before they leave. Without them nothing did, and an attempt that is under way now will not either.
      // Every request says which attempt it is, as with an order: see `submitOrder`.
      const [told] = await ctx.sql<{ told_unsent: number }[]>`
        UPDATE partner_desk.fee_approvals SET told_unsent = told_unsent + 1
        WHERE id = ${input.approvalId} AND account = ${account} AND desk_id = ${deskId} AND body IS NULL AND told_unsent = ${input.attempt} RETURNING told_unsent`;
      if (told) throw nothingSent(error, told.told_unsent);
      const now = await read();
      if (now && now.body === null) throw oldAttempt('approval.attempt_old', now.told_unsent);
      if (now?.state === 'sent' && error.code !== 'approval.signature_wrong')
        throw new Refusal(
          error.code,
          `${error.message} This approval was sent before, and it is not known yet whether Hyperliquid took it. Send the same one again in a minute.`,
        );
      throw error;
    }
  });
}
const approving = new Once<ApprovalResult>();

async function sendApproval(
  ctx: Context,
  { account, row, input }: { account: string; row: ApprovalRow | undefined; input: { signature: string; attempt: number } },
): Promise<ApprovalResult> {
  if (!row || row.state === 'replaced')
    throw new Refusal('approval.not_found', 'This approval was replaced by a newer one. Reload the page.');
  if (row.state === 'confirmed') {
    const held = await ctx.venue.approvedMax(account, { builder: row.builder }).catch(() => null);
    return {
      approvalId: row.id,
      state: 'confirmed',
      detail:
        held === null
          ? 'Hyperliquid took this approval before. What it holds for you now could not be read just now, so this is what you signed.'
          : null,
      heldMaximumFeePercent: feePercent(held ?? row.max_tenths_bp),
    };
  }
  if (row.state === 'rejected') throw new Refusal('approval.not_found', 'Hyperliquid refused this approval. Ask for a new one.');
  if (row.body === null && row.told_unsent !== input.attempt) throw oldAttempt('approval.attempt_old', row.told_unsent);
  const { typed, actionJson } = approvalAction(row);
  if ((await recoverTypedDataSigner(typed, input.signature)) !== account)
    throw new Refusal('approval.signature_wrong', 'This must be signed by your main wallet, the one you signed in with.');
  const body = signedBody(actionJson, { nonce: BigInt(row.nonce), expiresAfter: null, signature: input.signature });
  const withRoom = await ctx.venue.roomToSendAndAsk('maxBuilderFee');
  return withRoom(() => sendSigned(ctx, { account, row, input, body }));
}

async function sendSigned(
  ctx: Context,
  { account, row, input, body }: { account: string; row: ApprovalRow; input: { attempt: number }; body: string },
): Promise<ApprovalResult> {
  const stored = await ctx.sql<
    { sent_ms: string }[]
  >`UPDATE partner_desk.fee_approvals SET state = 'sent', body = ${body}, sent_ms = coalesce(sent_ms, ${ctx.venue.about()}::bigint) WHERE id = ${row.id} AND state IN ('prepared', 'sent') AND (body IS NOT NULL OR told_unsent = ${input.attempt}) RETURNING sent_ms`;
  if (stored.length === 0) throw new Refusal('approval.not_found', 'This approval was replaced by a newer one. Reload the page.');
  const answer = await ctx.venue.send(body);
  // We sent it before, and the venue took it or refused it then. As with an order, that says nothing about how the first copy ended.
  const seenBefore = answer.kind === 'error' && SEEN_BEFORE.test(answer.text);
  // The venue's own record decides, not its reply: a lost reply and a repeated send both end up here. Another maximum than
  // the one that was signed, higher or lower, means this approval has not taken effect.
  const held = await ctx.venue
    .approvedMax(account, {
      builder: row.builder,
      good: answer.kind === 'error' && !seenBefore ? undefined : (most) => most === row.max_tenths_bp,
      orLast: true,
    })
    .catch(() => null);
  if (held === null) {
    await ctx.sql`UPDATE partner_desk.members SET venue_max_read_ms = NULL WHERE id = (SELECT member_id FROM partner_desk.fee_approvals WHERE id = ${row.id})`;
    throw new Refusal('venue.unavailable', 'What Hyperliquid holds for you could not be read just now.');
  }
  const heldMaximumFeePercent = feePercent(held);
  await ctx.sql`UPDATE partner_desk.members SET venue_max_tenths_bp = ${held}, venue_max_read_ms = ${ctx.venue.about()} WHERE id = (SELECT member_id FROM partner_desk.fee_approvals WHERE id = ${row.id})`;
  if (held === row.max_tenths_bp) {
    if (row.kind === 'withdraw') await endedOne(ctx, row);
    else await ctx.sql`UPDATE partner_desk.fee_approvals SET state = 'confirmed', detail = NULL WHERE id = ${row.id} AND state = 'sent'`;
    return { approvalId: row.id, state: 'confirmed', detail: null, heldMaximumFeePercent };
  }
  // Answers can still be from before it. Only later one that does not show it says that it did not take effect.
  if (seenBefore && (ctx.venue.about() ?? 0) < Number(sure(stored[0]).sent_ms) + ctx.env.VENUE_LAG_MS)
    return {
      approvalId: row.id,
      state: 'unknown',
      detail: `Hyperliquid has seen this approval before, and it is not known yet whether it counts: what it says about you can be some minutes old. Send the same one again in ${Math.ceil(ctx.env.VENUE_LAG_MS / 60_000)} minutes.`,
      heldMaximumFeePercent,
    };
  const why =
    answer.kind === 'error' ? answer.text : answer.kind === 'unknown' ? answer.why : 'it accepted the approval but does not show it yet';
  const detail = `Hyperliquid still holds a maximum of ${heldMaximumFeePercent} for you, not ${feePercent(row.max_tenths_bp)} (${why}).`;
  if (answer.kind === 'error') {
    await ctx.sql`UPDATE partner_desk.fee_approvals SET state = 'rejected', detail = ${detail} WHERE id = ${row.id} AND state = 'sent'`;
    return { approvalId: row.id, state: 'rejected', detail, heldMaximumFeePercent };
  }
  return { approvalId: row.id, state: 'unknown', detail, heldMaximumFeePercent };
}

/** The approval that still waits for this account's signature, if any. One that ends the fee waits until it is done, also after a refusal. */
export async function waitingApproval(ctx: Context, account: string): Promise<ApprovalRequest | null> {
  const [row] = await ctx.sql<ApprovalRow[]>`SELECT * FROM partner_desk.fee_approvals WHERE account = ${account}
    AND (state IN ('prepared', 'sent') OR (state = 'rejected' AND kind = 'withdraw'
         AND nonce = (SELECT max(nonce) FROM partner_desk.fee_approvals WHERE account = ${account})))`;
  return row ? approvalView(row) : null;
}
