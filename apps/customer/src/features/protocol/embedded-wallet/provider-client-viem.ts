import {
  getAddress,
  hashMessage,
  hashTypedData,
  isAddress,
  keccak256,
  parseSignature,
  parseTransaction,
  recoverMessageAddress as viemRecoverMessageAddress,
  recoverTransactionAddress,
  recoverTypedDataAddress as viemRecoverTypedDataAddress,
  serializeTransaction,
  stringToHex,
} from 'viem';

export {
  getAddress,
  hashMessage,
  hashTypedData,
  isAddress,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  stringToHex,
};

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
