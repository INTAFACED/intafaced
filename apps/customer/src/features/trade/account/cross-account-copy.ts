import { defineCopy } from '../../../shared/i18n';

// The venue account's cross collateral and cross positions (J-derivatives-25 #7 #8). English source; curly apostrophes on
// purpose. Every figure is the venue's own.
export const crossAccountCopy = defineCopy('trade.cross-account', {
  collateralOpen: 'Collateral',
  collateralClose: 'Hide collateral',
  collateralTitle: 'Collateral',
  collateralSource: 'What {venue} counts as this account’s collateral, at its own haircuts',
  collateralNone: '{venue} counts nothing in this account as collateral.',
  collateralUnpublished: '{venue} doesn’t publish what it counts as collateral, or its haircuts.',
  hAsset: 'Asset',
  hAmount: 'Amount',
  hValue: 'Value ({asset})',
  hHaircut: 'Haircut',
  hCredit: 'Credit value ({asset})',
  buyingPower: 'Buying power: {amount} {asset}, from {venue}',
  buyingPowerNone: '{venue} doesn’t report this account’s buying power.',
  positionsTitle: 'Cross positions',
  positionsLine:
    'Each one draws on this account’s one equity: {venue} locks no margin to any one position apart from the account, and gives none a liquidation price of its own. It judges the account, at the one margin ratio and liquidation level above.',
  hMarket: 'Market',
  hSide: 'Side',
  hSize: 'Size',
  hEntry: 'Entry',
  hMark: 'Mark',
  hResult: 'Unrealised',
  hMargin: 'Margin',
  long: 'Long',
  short: 'Short',
  hLiquidation: 'Liquidation',
  sharedMargin: '{amount} {asset}, used from the account’s equity',
  accountLevel: 'At the account’s level',
});
