import { parseFlagEnv } from '@intafaced/config';

export const KYC_VAULT_UNWIRED = 'kyc_doc.unwired' as const;
export const KYC_VAULT_UNPROBED = 'kyc_doc.unprobed' as const;
export const LEDGER_PAYOUT_UNWIRED = 'affiliate.payout.ledger_unwired' as const;
export const LEDGER_PAYOUT_UNPROBED = 'affiliate.payout.ledger_unprobed' as const;

function materialPresent(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export type IdentityPlaneHonesty<Unwired extends string, Unprobed extends string> =
  { readonly status: 'absent'; readonly code: Unwired } | { readonly status: 'configured'; readonly code: Unprobed };

export type KycVaultHonesty = IdentityPlaneHonesty<typeof KYC_VAULT_UNWIRED, typeof KYC_VAULT_UNPROBED>;
export type LedgerPayoutHonesty = IdentityPlaneHonesty<typeof LEDGER_PAYOUT_UNWIRED, typeof LEDGER_PAYOUT_UNPROBED>;

export function kycVaultHonesty(keyMaterial: string | undefined | null): KycVaultHonesty {
  if (!materialPresent(keyMaterial)) return { status: 'absent', code: KYC_VAULT_UNWIRED };
  return { status: 'configured', code: KYC_VAULT_UNPROBED };
}

export function ledgerPayoutHonesty(ledgerUrl: string | undefined | null): LedgerPayoutHonesty {
  if (!materialPresent(ledgerUrl)) return { status: 'absent', code: LEDGER_PAYOUT_UNWIRED };
  return { status: 'configured', code: LEDGER_PAYOUT_UNPROBED };
}

export type IdentityLaunchDrop = '0' | 'I' | 'II' | 'III' | 'IV' | 'V';

export function flagEnvPin(raw: string | undefined | null): boolean | null {
  const pin = parseFlagEnv(raw);
  return pin === undefined ? null : pin;
}

export type IdentityReadyHonesty = {
  readonly ready: true;
  readonly kycVault: KycVaultHonesty;
  readonly ledgerPayout: LedgerPayoutHonesty;
  readonly registrationOpen: boolean | null;
  readonly waitlistEnabled: boolean | null;
  readonly referralQueue: boolean | null;
  readonly launchDrop: IdentityLaunchDrop;
};

export function identityReadyHonesty(input: {
  readonly kycDocKey: string | undefined | null;
  readonly ledgerUrl: string | undefined | null;
  readonly registrationOpen: boolean | null | undefined;
  readonly waitlistEnabled: string | undefined | null;
  readonly referralQueue: string | undefined | null;
  readonly launchDrop: IdentityLaunchDrop;
}): IdentityReadyHonesty {
  return {
    ready: true,
    kycVault: kycVaultHonesty(input.kycDocKey),
    ledgerPayout: ledgerPayoutHonesty(input.ledgerUrl),
    registrationOpen: input.registrationOpen ?? null,
    waitlistEnabled: flagEnvPin(input.waitlistEnabled),
    referralQueue: flagEnvPin(input.referralQueue),
    launchDrop: input.launchDrop,
  };
}
