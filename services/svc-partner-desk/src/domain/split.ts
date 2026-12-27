import { formatAmount, parseAmount, type Amount } from '@intafaced/money-math';
import type { Recipient, Terms } from '@intafaced/partner-desk-contract';
import { bpsToPercentString, tenthsToBps } from '@intafaced/venue-hyperliquid';
import { instant, type Tx } from '../context.js';
import { Refusal } from '../errors.js';
import { sure } from '@intafaced/feature-kit';
import { isNobodys } from './pretends.js';

/** What a member reads before they join, and in the terms they say yes to. It has to hold everything that `for-leader.ts` tells a leader. */
export const WHAT_LEADERS_SEE =
  'Your leader sees a number instead of you, how far you are and about what you bring in: not who you are, and not which trades. Trades on Hyperliquid are public, so in a small group, or one that is mostly your leader’s own accounts, they could still work out which are yours.';

/** External: Hyperliquid, "Place an order": a builder fee has up to 5 sub-builders, with shares in units of 0.001% of the fee. */
export const MAX_RECIPIENTS = 5;
export const WHOLE = 100_000;
/** External: Hyperliquid, "Builder codes": at most 0.1% on perps, in tenths of a basis point. */
export const VENUE_CAP_TENTHS_BP = 100;

export interface Split {
  readonly version: number;
  readonly builder: string;
  readonly feeTenthsBp: number;
  readonly recipients: readonly Recipient[];
  /** When an early leader's time ends, and what the parts add up to from then on. Null: nothing will change by itself. */
  readonly ends?: { readonly at: number; readonly share: number } | null;
}

export async function splitOf(tx: Tx, deskId: string, version?: number): Promise<Split & { createdAt: Date }> {
  const [s] = await tx<{ version: number; builder: string; fee_tenths_bp: number; created_at: Date }[]>`
    SELECT version, builder, fee_tenths_bp, created_at FROM partner_desk.desk_splits
    WHERE desk_id = ${deskId} ${version === undefined ? tx`` : tx`AND version = ${version}`} ORDER BY version DESC LIMIT 1`;
  const [early] = await tx<{ until_ms: string; later_share: number }[]>`
    SELECT e.until_ms, e.later_share FROM partner_desk.early_leaders e JOIN partner_desk.desks d ON d.leader = e.leader
    WHERE d.id = ${deskId} AND e.ended_ms IS NULL`;
  const recipients = await tx<Recipient[]>`
    SELECT address, share FROM partner_desk.desk_split_recipients WHERE desk_id = ${deskId} AND version = ${sure(s).version} ORDER BY position`;
  return {
    version: sure(s).version,
    builder: sure(s).builder,
    feeTenthsBp: sure(s).fee_tenths_bp,
    recipients: recipients.map((r) => ({ address: r.address, share: r.share })),
    ends:
      early && recipients.reduce((sum, r) => sum + r.share, 0) > early.later_share
        ? { at: Number(early.until_ms), share: early.later_share }
        : null,
    createdAt: sure(s).created_at,
  };
}

export function checkedRecipients(recipients: readonly Recipient[], limits: { builder: string; leaderShareMax: number }): Recipient[] {
  const list = recipients.map((r) => ({ address: r.address.toLowerCase(), share: r.share }));
  if (list.length === 0) throw new Refusal('split.no_recipient', 'A group pays at least one address.');
  if (list.length > MAX_RECIPIENTS) throw new Refusal('split.too_many_recipients', `A group pays at most ${MAX_RECIPIENTS} addresses.`);
  if (new Set(list.map((r) => r.address)).size !== list.length) throw new Refusal('split.repeated_address', 'An address is named twice.');
  if (list.some((r) => !Number.isSafeInteger(r.share) || r.share <= 0))
    throw new Refusal('split.share_not_positive', 'Every share must be a whole number above zero.');
  const total = list.reduce((sum, r) => sum + r.share, 0);
  if (total > WHOLE) throw new Refusal('split.shares_above_whole', 'The shares add up to more than 100% of the fee.');
  mayGiveOut(list, limits.leaderShareMax);
  if (list.some((r) => r.address === limits.builder))
    throw new Refusal('split.recipient_is_intafaced', "INTAFACED's own address already keeps the rest and cannot be named.");
  const nobody = list.find((r) => isNobodys(r.address));
  if (nobody)
    throw new Refusal(
      'split.recipient_is_nobody',
      `Nobody has the key of ${nobody.address}, so what is paid to it would be lost. Use an address of a wallet of yours.`,
    );
  return list;
}

/** The same parts, made smaller together until they add up to `most`. What rounding leaves over goes to the largest one. */
export function shrunk(recipients: readonly Recipient[], most: number): Recipient[] {
  const total = recipients.reduce((sum, r) => sum + r.share, 0);
  if (total <= most) return [...recipients];
  const list = recipients.map((r) => ({ address: r.address, share: Math.max(1, Math.floor((r.share * most) / total)) }));
  const largest = list.reduce((a, b) => (b.share > a.share ? b : a));
  largest.share += most - list.reduce((sum, r) => sum + r.share, 0);
  return list;
}

export function mayGiveOut(recipients: readonly Recipient[], most: number): void {
  if (recipients.reduce((sum, r) => sum + r.share, 0) > most)
    throw new Refusal('split.shares_above_leader_part', `The shares add up to more than the leader's part, ${sharePercent(most)}.`);
}

export interface FeeShare {
  readonly address: string;
  readonly role: 'recipient' | 'intafaced';
  readonly share: number;
  readonly amount: Amount;
}

/** Each recipient's part of one fill's app fee. The builder keeps what is left, so the parts always add up to the fee. */
export function sharesOf(fee: Amount, split: Pick<Split, 'builder' | 'recipients'>): FeeShare[] {
  let left = fee;
  let leftShare = WHOLE;
  const parts = split.recipients.map((r): FeeShare => {
    const amount = (fee * BigInt(r.share)) / BigInt(WHOLE);
    left -= amount;
    leftShare -= r.share;
    return { address: r.address, role: 'recipient', share: r.share, amount };
  });
  return [...parts, { address: split.builder, role: 'intafaced', share: leftShare, amount: left }];
}

export const sharePercent = (share: number): string => bpsToPercentString(parseAmount(String(share)) / 10n);
export const feePercent = (tenthsBp: number): string => bpsToPercentString(tenthsToBps(tenthsBp));

const THOUSAND = parseAmount('1000');
const perThousand = (tenthsBp: number): Amount => (THOUSAND * BigInt(tenthsBp)) / 100_000n;
/** Exact, and with cents: $0.10, and $0.175. */
const dollars = (amount: Amount): string => {
  const text = formatAmount(amount);
  return `$${text.includes('.') ? text.replace(/\.\d$/, (tenths) => `${tenths}0`) : `${text}.00`}`;
};

export function termsOf(split: Split, agreedMaxTenthsBp: number = split.feeTenthsBp): Terms {
  const fee = perThousand(split.feeTenthsBp);
  const parts = sharesOf(fee, split);
  const intafaced = sure(parts.at(-1));
  const recipients = parts.slice(0, -1).map((p) => ({
    address: p.address,
    share: p.share,
    sharePercent: sharePercent(p.share),
    perThousandDollars: formatAmount(p.amount),
  }));
  const groupPart = recipients.length === 1 ? 'the leader gets' : `the leader's ${recipients.length} addresses get`;
  const later = split.ends && shrunk(split.recipients, split.ends.share);
  const wholePart = sharePercent(split.recipients.reduce((sum, r) => sum + r.share, 0));
  return {
    feePercent: feePercent(split.feeTenthsBp),
    feePerThousandDollars: formatAmount(fee),
    maximumFeePercent: feePercent(agreedMaxTenthsBp),
    maximumPerThousandDollars: formatAmount(perThousand(agreedMaxTenthsBp)),
    recipients,
    intafacedPerThousandDollars: formatAmount(intafaced.amount),
    change:
      split.ends && later
        ? {
            on: instant(split.ends.at),
            recipients: later.map((r) => ({ address: r.address, share: r.share, sharePercent: sharePercent(r.share) })),
          }
        : null,
    words: [
      `You pay an app fee of ${feePercent(split.feeTenthsBp)}: ${dollars(fee)} for every $1,000 you trade. Hyperliquid's own trading fee comes on top.`,
      `You approve at most ${feePercent(agreedMaxTenthsBp)}. Hyperliquid refuses anything above that, and only your own main wallet can raise it.`,
      `Of that ${dollars(fee)}, ${groupPart} ${dollars(fee - intafaced.amount)} and INTAFACED keeps ${dollars(intafaced.amount)}. Hyperliquid pays them directly.`,
      ...(split.ends
        ? [
            `On ${instant(split.ends.at).slice(0, 10)} the leader's part goes down from ${wholePart} to ${sharePercent(split.ends.share)} of the app fee, by itself. What you pay stays the same, and you will not be asked again.`,
          ]
        : []),
      WHAT_LEADERS_SEE,
      'You can leave at any time. Leaving gives you a zero-fee approval to sign, which ends the fee at Hyperliquid too.',
    ],
  };
}
