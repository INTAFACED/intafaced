import type { VenueDepositRoute } from '../../protocol';
import { parseAmount } from '../../../shared/money';

type DoorStatus = { enabled: boolean; available?: boolean; deposit?: VenueDepositRoute | null };
type Read = { ok: true; data: DoorStatus } | { ok: false };

export function routeOf(status: DoorStatus | null | undefined): VenueDepositRoute | null {
  return status && status.enabled && status.available ? (status.deposit ?? null) : null;
}

export async function depositRoute(polled: VenueDepositRoute | null, readNow: () => Promise<Read>): Promise<VenueDepositRoute | null> {
  const now = await readNow().catch((): Read => ({ ok: false }));
  return now.ok ? routeOf(now.data) : polled;
}

export function underMinimum(amount: string, route: Pick<VenueDepositRoute, 'minimum'> | null): string | null {
  const minimum = route?.minimum;
  return minimum && parseAmount(amount) < parseAmount(minimum) ? minimum : null;
}

type HeldSpace = {
  kind: string;
  assetId: string;
  balance: string;
  heldAt: { label: string; figure: { state: 'known' | 'stale' } } | null;
};

export type PartnerFree = { partner: string; free: string | null; others: string[] };

export function partnerFreeOf(spaces: readonly HeldSpace[] | null | undefined, asset: string): PartnerFree | null {
  const held = (spaces ?? []).filter((s) => s.heldAt);
  if (held.length === 0) return null;
  const others = [...new Set(held.filter((s) => s.kind === 'primary' && s.assetId !== asset).map((s) => s.assetId))];
  const main = held.find((s) => s.kind === 'primary' && s.assetId === asset);
  if (!main) return { partner: held[0]!.heldAt!.label, free: null, others };
  if (main.heldAt!.figure.state !== 'known') return null;
  return { partner: main.heldAt!.label, free: main.balance, others };
}

export function moveInRefusal(
  asked: string,
  partner: { free: string | null; others?: readonly string[] } | null,
): 'other_asset' | 'unreported' | 'above' | null {
  if (partner === null) return null;
  if (partner.free === null) return (partner.others ?? []).length > 0 ? 'other_asset' : 'unreported';
  return parseAmount(asked) > parseAmount(partner.free) ? 'above' : null;
}
