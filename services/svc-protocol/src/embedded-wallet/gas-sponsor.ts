import { GAS_SPONSOR_UNSET } from '@intafaced/contracts/protocol-embedded-wallet';

export type GasSponsorSetting = { readonly set: false; readonly code: typeof GAS_SPONSOR_UNSET };

export function gasSponsorFromSetting(raw: string | undefined): GasSponsorSetting {
  const value = raw?.trim() ?? '';
  if (value)
    throw new Error(
      `PROTOCOL_GAS_SPONSOR="${value}" names a gas sponsor, but this build pays no one's network fee: no sponsor is wired. Leave it blank. Refusing to boot.`,
    );
  return { set: false, code: GAS_SPONSOR_UNSET };
}
