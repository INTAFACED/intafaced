export function syntheticPayoutAddress(merchantId: string): string {
  return `0x00000000${merchantId.replaceAll('-', '')}`;
}
