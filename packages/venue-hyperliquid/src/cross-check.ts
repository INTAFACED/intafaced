import { canonicalize, createL1ActionHash, signUserSignedAction } from '@nktkas/hyperliquid/signing';
import {
  ApproveAgentTypes,
  ApproveBuilderFeeTypes,
  ClaimRewardsRequest,
  CreateSubAccountRequest,
  SendAssetTypes,
  SendToEvmWithDataTypes,
  SpotSendTypes,
  SetReferrerRequest,
  SubAccountTransferRequest,
  UpdateIsolatedMarginRequest,
  UsdClassTransferTypes,
  UsdSendTypes,
  UserSetAbstractionTypes,
  Withdraw3Types,
} from '@nktkas/hyperliquid/api/exchange';
import type { Hex } from 'viem';
import type { HlTypedData, L1TypedData, UserSignedTypedData } from './signing.js';

export class SigningCrossCheckError extends Error {
  readonly code = 'signing_cross_check_failed' as const;
  constructor(detail: string) {
    super(`refused: the two signing builds disagree (${detail}); nothing was signed or sent`);
    this.name = 'SigningCrossCheckError';
  }
}

const LIBRARY_TYPES: Readonly<Record<string, Record<string, readonly { name: string; type: string }[]>>> = {
  'HyperliquidTransaction:Withdraw': Withdraw3Types,
  'HyperliquidTransaction:SendToEvmWithData': SendToEvmWithDataTypes,
  'HyperliquidTransaction:UsdSend': UsdSendTypes,
  'HyperliquidTransaction:SpotSend': SpotSendTypes,
  'HyperliquidTransaction:SendAsset': SendAssetTypes,
  'HyperliquidTransaction:UsdClassTransfer': UsdClassTransferTypes,
  'HyperliquidTransaction:ApproveAgent': ApproveAgentTypes,
  'HyperliquidTransaction:ApproveBuilderFee': ApproveBuilderFeeTypes,
  'HyperliquidTransaction:UserSetAbstraction': UserSetAbstractionTypes,
};

const L1_ACTION_SCHEMAS: Readonly<Record<string, Parameters<typeof canonicalize>[0]>> = {
  updateIsolatedMargin: UpdateIsolatedMarginRequest.entries.action,
  setReferrer: SetReferrerRequest.entries.action,
  claimRewards: ClaimRewardsRequest.entries.action,
  createSubAccount: CreateSubAccountRequest.entries.action,
  subAccountTransfer: SubAccountTransferRequest.entries.action,
};

function libraryRebuilt(action: Record<string, unknown>): Record<string, unknown> {
  const type = String(action.type);
  const schema = L1_ACTION_SCHEMAS[type];
  if (!schema) return action;
  let rebuilt: Record<string, unknown>;
  try {
    rebuilt = canonicalize(schema, action);
  } catch (error) {
    throw new SigningCrossCheckError(`${type} fields: ${error instanceof Error ? error.message : String(error)}`);
  }
  if ('ntli' in rebuilt && !Number.isSafeInteger(rebuilt.ntli)) throw new SigningCrossCheckError(`${type} ntli is not a whole number`);
  if ('usd' in rebuilt && !Number.isSafeInteger(action.usd)) throw new SigningCrossCheckError(`${type} usd is not a whole number`);
  return rebuilt;
}

const PLACEHOLDER_SIGNATURE = `0x${'11'.repeat(64)}1b` as const;

export interface CrossCheckInput {
  readonly action: Record<string, unknown>;
  readonly vaultAddress: string | null;
  readonly nonce: string;
  readonly expiresAfter?: number;
  readonly typedData: HlTypedData;
}

export async function assertSigningAgrees(built: CrossCheckInput): Promise<void> {
  if (built.typedData.primaryType === 'Agent') {
    const ours = (built.typedData as L1TypedData).message.connectionId.toLowerCase();
    const theirs = createL1ActionHash({
      action: libraryRebuilt(built.action),
      nonce: Number(built.nonce),
      ...(built.vaultAddress ? { vaultAddress: built.vaultAddress as Hex } : {}),
      ...(built.expiresAfter === undefined ? {} : { expiresAfter: built.expiresAfter }),
    }).toLowerCase();
    if (ours !== theirs) throw new SigningCrossCheckError(`L1 action hash ${ours} against ${theirs}`);
    return;
  }

  const user = built.typedData as UserSignedTypedData;
  const libraryTypes = LIBRARY_TYPES[user.primaryType];
  if (!libraryTypes) throw new SigningCrossCheckError(`no library type for ${user.primaryType}`);
  const ourFields = JSON.stringify(user.types[user.primaryType]);
  const theirFields = JSON.stringify(libraryTypes[user.primaryType]);
  if (ourFields !== theirFields) throw new SigningCrossCheckError(`${user.primaryType} fields ${ourFields} against ${theirFields}`);

  // External: viem's own typed-data hasher refuses a type name with a colon.
  type Captured = { domain: unknown; types: Record<string, unknown>; primaryType: string; message: Record<string, unknown> };
  const box: { captured: Captured | null } = { captured: null };
  await signUserSignedAction({
    wallet: {
      address: '0x0000000000000000000000000000000000000001',
      signTypedData: async (params: unknown) => {
        box.captured = params as Captured;
        return PLACEHOLDER_SIGNATURE;
      },
    },
    action: built.action as { signatureChainId: `0x${string}` },
    types: libraryTypes,
  });
  const got = box.captured;
  if (!got) throw new SigningCrossCheckError(`the library built no typed data for ${user.primaryType}`);
  const plain = (v: unknown) =>
    JSON.stringify(v, (_k, x) =>
      typeof x === 'bigint' || typeof x === 'number' ? String(x) : typeof x === 'string' ? x.toLowerCase() : x,
    );
  if (got.primaryType !== user.primaryType) throw new SigningCrossCheckError(`primary type ${user.primaryType} against ${got.primaryType}`);
  if (plain(got.domain) !== plain(user.domain)) throw new SigningCrossCheckError(`${user.primaryType} domain differs`);
  if (plain(got.types[user.primaryType]) !== plain(user.types[user.primaryType]))
    throw new SigningCrossCheckError(`${user.primaryType} signed fields differ`);
  for (const field of user.types[user.primaryType] ?? []) {
    if (plain(got.message[field.name]) !== plain(user.message[field.name])) {
      throw new SigningCrossCheckError(`${user.primaryType} field ${field.name} differs`);
    }
  }
}
