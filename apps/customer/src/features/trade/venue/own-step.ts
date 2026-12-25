/** External: The venue names a coin on its perpetuals side after that side (`USDC-PERP`); the money is the same as the coin without that ending. */
export const moneyUnit = (asset: string): string => asset.replace(/-PERP$/, '');
