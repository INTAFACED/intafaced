import { encodeAbiParameters, parseAbiParameters, type Address, type Hex } from 'viem';
import { TOKENS } from '../../src/chain/network.js';
import { REAL } from './real-code.js';

/** CoW's own contract for stops, by which other apps make theirs. This desk makes none by it and reads none back. */
export const COW_STOP = REAL.stopOrder.address.toLowerCase() as Address;
export const COW_STOP_INPUT = parseAbiParameters(
  '(address sellToken, address buyToken, uint256 sellAmount, uint256 buyAmount, bytes32 appData, address receiver, bool isSellOrder, bool isPartiallyFillable, uint32 validTo, address sellTokenPriceOracle, address buyTokenPriceOracle, int256 strike, uint256 maxTimeSinceLastOracleUpdate)',
);
export interface CowStop {
  readonly receiver: Address;
  readonly sellAmount: bigint;
  readonly buyAmount: bigint;
  readonly validTo: number;
  readonly strike: bigint;
  readonly appData: Hex;
  readonly isSellOrder?: boolean;
  readonly isPartiallyFillable?: boolean;
  readonly sellTokenPriceOracle?: Address;
}
/** One that sells WETH for USDC. */
export const cowStop = (terms: CowStop): Hex =>
  encodeAbiParameters(COW_STOP_INPUT, [
    {
      sellToken: TOKENS[1]!.address,
      buyToken: TOKENS[0]!.address,
      isSellOrder: true,
      isPartiallyFillable: false,
      sellTokenPriceOracle: TOKENS[1]!.feed,
      buyTokenPriceOracle: TOKENS[0]!.feed,
      maxTimeSinceLastOracleUpdate: 90_000n,
      ...terms,
    },
  ]);
