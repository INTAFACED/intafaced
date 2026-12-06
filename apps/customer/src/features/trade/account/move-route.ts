import type { VenueDepositRoute } from '../../protocol';
import { parseAmount } from '../../../shared/money';

/** The venue door's status as the move reads it: its deposit route only when the door is on and the venue is up. */
type DoorStatus = { enabled: boolean; available?: boolean; deposit?: VenueDepositRoute | null };
type Read = { ok: true; data: DoorStatus } | { ok: false };

/** The deposit route a status publishes; null when the door is off, the venue is down or it names none. */
export function routeOf(status: DoorStatus | null | undefined): VenueDepositRoute | null {
  return status && status.enabled && status.available ? (status.deposit ?? null) : null;
}

/**
 * The route the wallet's deposit is sent to, read from the venue when the deposit starts (J-derivatives-25 #2): the
 * room's polled status can be older than the move (read before the venue was up, and read again only every 30 s), and
 * a move whose partner leg is already sent is never refused on that old read. A fresh read that fails falls back to the
 * polled route; a fresh read that names no route refuses, as the venue says.
 */
export async function depositRoute(polled: VenueDepositRoute | null, readNow: () => Promise<Read>): Promise<VenueDepositRoute | null> {
  const now = await readNow().catch((): Read => ({ ok: false }));
  return now.ok ? routeOf(now.data) : polled;
}

/** A spending space as the move reads it: the partner's own figure for the account, when the partner holds it. */
type HeldSpace = {
  kind: string;
  assetId: string;
  balance: string;
  heldAt: { label: string; figure: { state: 'known' | 'stale' } } | null;
};

/** What the partner reports for the move's asset: its free figure, and the other assets it holds main accounts in. */
export type PartnerFree = { partner: string; free: string | null; others: string[] };

/**
 * The partner's free figure for the move's asset (J-derivatives-25 #3), from the spending group's own read: `free` is the
 * partner's balance of the person's main account in that asset, null when the partner holds their money and reports no
 * account in it; `others` names the assets of the person's other main accounts at the partner, so a refusal can say
 * which asset the money is in (#14284). Null as a whole when the read is not in, the partner holds none of their money,
 * or its figure is stale: then the bank's own check at the send decides.
 */
export function partnerFreeOf(spaces: readonly HeldSpace[] | null | undefined, asset: string): PartnerFree | null {
  const held = (spaces ?? []).filter((s) => s.heldAt);
  if (held.length === 0) return null;
  const others = [...new Set(held.filter((s) => s.kind === 'primary' && s.assetId !== asset).map((s) => s.assetId))];
  const main = held.find((s) => s.kind === 'primary' && s.assetId === asset);
  if (!main) return { partner: held[0]!.heldAt!.label, free: null, others };
  if (main.heldAt!.figure.state !== 'known') return null;
  return { partner: main.heldAt!.label, free: main.balance, others };
}

/**
 * Why a move in can't start from what the partner reports, or null when it can: `other_asset` when the partner reports no
 * account in the asset and holds the person's money in another one (#14284), `unreported` when it reports no account in
 * the asset and names no other, `above` when the amount is more than its free figure. Read at Review, before the second
 * factor or the wallet is asked, so nothing is signed or sent.
 */
export function moveInRefusal(
  asked: string,
  partner: { free: string | null; others?: readonly string[] } | null,
): 'other_asset' | 'unreported' | 'above' | null {
  if (partner === null) return null;
  if (partner.free === null) return (partner.others ?? []).length > 0 ? 'other_asset' : 'unreported';
  return parseAmount(asked) > parseAmount(partner.free) ? 'above' : null;
}
