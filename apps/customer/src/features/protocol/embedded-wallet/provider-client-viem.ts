import {
  getAddress,
  hashMessage,
  hashTypedData,
  isAddress,
  parseSignature,
  recoverMessageAddress as viemRecoverMessageAddress,
  recoverTypedDataAddress as viemRecoverTypedDataAddress,
} from 'viem';

export { getAddress, hashMessage, hashTypedData, isAddress };

/**
 * `viem`'s `recoverPublicKey` dynamically imports `@noble/curves/secp256k1` only when called.
 * Calling `parseSignature` (which statically imports the same `@noble/curves/secp256k1` module
 * inside `viem`) bundles the curve dependency into this lazy chunk so it is fetched and evaluated
 * before the passkey prompt and never triggers a post-sign network request.
 */
export const recoverMessageAddress: typeof viemRecoverMessageAddress = (params) => {
  if (typeof params.signature === 'string') parseSignature(params.signature);
  return viemRecoverMessageAddress(params);
};

export const recoverTypedDataAddress: typeof viemRecoverTypedDataAddress = (params) => {
  if (typeof params.signature === 'string') parseSignature(params.signature);
  return viemRecoverTypedDataAddress(params);
};
