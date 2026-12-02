import { EmbeddedWalletRefusedError, type EmbeddedWalletStore } from './embedded.js';

/**
 * THE MONTHLY CEILING ON PAID SIGNATURES. The owner's wallet provider charges for every signature, and the browser signs
 * there directly, so the one place INTAFACED can hold a ceiling is where each signature is prepared: svc-trade asks
 * `embeddedWallet.spend` before it prepares anything the person's own wallet signs, and the venue Connect challenge asks
 * here too. A wallet at the owner's provider spends one of this calendar month's (UTC) signatures, once per business key;
 * past the ceiling nothing is prepared. A wallet at the TEST provider, or any wallet that is not the person's embedded
 * one, costs nothing and is not counted.
 */

export const PAID_SIGNATURES_SPENT = 'wallet.paid_signatures_spent' as const;
export const PAID_SIGNATURE_CEILING_UNSET = 'wallet.paid_signature_ceiling_unset' as const;

/** The calendar month (UTC) a signature is counted in, `YYYY-MM`. */
export const monthOf = (at: Date): string => at.toISOString().slice(0, 7);

/** The first moment of the month after `month`, UTC. */
function nextMonthStart(month: string): Date {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  start.setUTCMonth(start.getUTCMonth() + 1);
  return start;
}

export interface PaidSignatureTake {
  /** True when this key was counted now; false when it was already counted, or refused. */
  readonly counted: boolean;
  readonly refused: boolean;
  /** Which limit refused this take (`ceiling` = shared monthly cap, `person` = this person's monthly share). */
  readonly refusedBy?: 'ceiling' | 'person';
  /** This month's shared count after the call. */
  readonly count: number;
}

export function perPersonPaidSignatureCeiling(ceiling: number): number {
  if (ceiling <= 1) return ceiling;
  return Math.min(ceiling - 1, Math.max(1, Math.floor(ceiling / 10)));
}

export interface PaidSignatureStore {
  /**
   * Counts `key` in `month` unless it is already counted there, refusing when the month already holds `ceiling` or
   * when `userId` has already reached `perPersonCeiling`. Two calls at once never both take the last place.
   */
  take(
    input: { key: string; userId: string; month: string; at: Date },
    ceiling: number,
    perPersonCeiling?: number,
  ): Promise<PaidSignatureTake>;
  /** How many signatures `month` holds. */
  count(month: string): Promise<number>;
}

export class MemoryPaidSignatureStore implements PaidSignatureStore {
  readonly rows = new Map<string, { userId: string; month: string; at: Date }>();
  async take(
    input: { key: string; userId: string; month: string; at: Date },
    ceiling: number,
    perPersonCeiling: number = perPersonPaidSignatureCeiling(ceiling),
  ) {
    const count = await this.count(input.month);
    if (this.rows.get(input.key)?.month === input.month) return { counted: false, refused: false, count };
    if (count >= ceiling) return { counted: false, refused: true, refusedBy: 'ceiling' as const, count };
    const personCount = [...this.rows.values()].filter((r) => r.month === input.month && r.userId === input.userId).length;
    if (personCount >= perPersonCeiling) return { counted: false, refused: true, refusedBy: 'person' as const, count };
    this.rows.set(input.key, { userId: input.userId, month: input.month, at: input.at });
    return { counted: true, refused: false, count: count + 1 };
  }
  async count(month: string) {
    return [...this.rows.values()].filter((r) => r.month === month).length;
  }
}

/** The line each counted or refused signature writes to the log, which the beta's status reads. */
export interface PaidSignaturesLine {
  readonly msg: 'protocol.paid_signatures';
  readonly month: string;
  readonly count: number;
  readonly ceiling: number;
  readonly at: string;
}

export interface PaidSignatureDeps {
  store: Pick<EmbeddedWalletStore, 'find'>;
  paid: PaidSignatureStore;
  /** The month's ceiling, read once at boot; null while the setting is blank. */
  ceiling: () => number | null;
  log?: (line: PaidSignaturesLine) => void;
}

/** The business key a signature is counted under: the person and what they sign. */
export const paidSignatureKey = (userId: string, key: string) => `paid-signature:${userId}:${key}`;

/**
 * Spends one of this month's paid signatures for `address`, when it is the person's own wallet at the owner's provider.
 * Answers whether it was counted. Refuses `wallet.paid_signatures_spent` past the ceiling and
 * `wallet.paid_signature_ceiling_unset` while the ceiling is blank; then nothing may be prepared.
 */
export async function spendPaidSignature(
  deps: PaidSignatureDeps,
  input: { userId: string; address: string; key: string; now: Date },
): Promise<{ counted: boolean }> {
  const wallet = await deps.store.find(input.userId);
  if (!wallet || wallet.test || wallet.address.toLowerCase() !== input.address.toLowerCase()) return { counted: false };
  const ceiling = deps.ceiling();
  if (ceiling === null)
    throw new EmbeddedWalletRefusedError(
      PAID_SIGNATURE_CEILING_UNSET,
      'No monthly limit is set for signatures at your wallet provider, so nothing was prepared and nothing will be signed.',
    );
  const month = monthOf(input.now);
  const personCeiling = perPersonPaidSignatureCeiling(ceiling);
  const took = await deps.paid.take(
    { key: paidSignatureKey(input.userId, input.key), userId: input.userId, month, at: input.now },
    ceiling,
    personCeiling,
  );
  deps.log?.({ msg: 'protocol.paid_signatures', month, count: took.count, ceiling, at: input.now.toISOString() });
  if (took.refused) {
    const reopen = nextMonthStart(month).toISOString().slice(0, 10);
    const message =
      took.refusedBy === 'person'
        ? `Your monthly share of ${personCeiling} signatures at the beta's wallet provider is used up, so nothing was prepared and nothing will be signed. Signing opens again on ${reopen} (UTC).`
        : `This month's ${ceiling} signatures at the beta's wallet provider are used up, so nothing was prepared and nothing will be signed. Signing opens again on ${reopen} (UTC).`;
    throw new EmbeddedWalletRefusedError(PAID_SIGNATURES_SPENT, message);
  }
  return { counted: took.counted };
}

/**
 * `PROTOCOL_PAID_SIGNATURES_PER_MONTH`, read once at boot: a whole number of at least 1, or blank (unset: a wallet at
 * the owner's provider gets nothing prepared). Anything else refuses to boot.
 */
export function paidSignatureCeilingFromSetting(raw: string | undefined): number | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  if (!/^[1-9]\d{0,6}$/.test(value))
    throw new Error('PROTOCOL_PAID_SIGNATURES_PER_MONTH must be a whole number of at least 1. Refusing to boot.');
  return Number(value);
}
