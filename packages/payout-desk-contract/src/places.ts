/**
 * Where our contract is for each dollar it pays out, on every chain: its address follows from its code alone (`svc-payout-desk` `src/chain/place.ts`, whose
 * test holds these). The app lets a wallet sign for no other one, also when our own service names it. Both in small letters.
 */
export const DESK_PLACES: Readonly<Record<string, string>> = {
  /** The dollars of the app's own practice chain. */
  '0x000000000000000000000000000000000000d011': '0x205bc900d90740b48c8bd42ff941bed4682c6f09',
};
/** Base Sepolia. Before a desk pays anywhere else, that chain has to stand here. */
export const DESK_CHAIN = 84532;
