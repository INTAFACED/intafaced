import { z } from 'zod';
import { customerStepUpPayloadHash } from './customer-step-up.js';

export const ASSET_REGISTRY_PROCEDURES = {
  list: 'assets.list',
  get: 'assets.get',
  applyEdit: 'assets.applyEdit',
} as const;
export const ASSET_DEFAULT_NETWORK_NOT_LISTED = 'ledger.asset_default_network_not_listed' as const;

export const REGISTRY_ASSET_KINDS = ['crypto', 'fiat', 'native', 'commodity'] as const;
export const registryAssetKindSchema = z.enum(REGISTRY_ASSET_KINDS);
export type RegistryAssetKind = z.infer<typeof registryAssetKindSchema>;

export const ASSET_ACTIONS = ['deposit', 'withdraw', 'trade', 'transfer'] as const;
export const assetActionSchema = z.enum(ASSET_ACTIONS);
export type AssetAction = z.infer<typeof assetActionSchema>;

export const ASSET_STATES = ['active', 'halted', 'retired'] as const;
export const assetStateSchema = z.enum(ASSET_STATES);
export type AssetState = z.infer<typeof assetStateSchema>;

export const MAX_ASSET_PRECISION = 18;

export const registryAssetIdSchema = z.string().regex(/^[A-Z0-9]{1,16}$/, 'asset ids are 1-16 upper-case letters or digits');
export const registryNetworkIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, 'network ids are 1-32 lower-case letters, digits, - or _');

export const assetPrecisionSchema = z.number().int().min(0).max(MAX_ASSET_PRECISION);

export const assetNetworkLinkSchema = z
  .object({
    label: z.string().min(1).max(64),
    url: z
      .string()
      .max(512)
      .regex(/^https:\/\/[^\s/?#]+\.[^\s/?#]+(?:[/?#]\S*)?$/, 'links are https addresses'),
  })
  .strict();
export type AssetNetworkLink = z.infer<typeof assetNetworkLinkSchema>;

export const assetNetworkSchema = z
  .object({
    networkId: registryNetworkIdSchema,
    label: z.string().min(1).max(64),
    contract: z.string().trim().min(1).max(128).optional(),
    links: z.array(assetNetworkLinkSchema).max(8).optional(),
  })
  .strict();
export type AssetNetwork = z.infer<typeof assetNetworkSchema>;

const assetBodyShape = {
  id: registryAssetIdSchema,
  kind: registryAssetKindSchema,
  precision: assetPrecisionSchema,
  networks: z.array(assetNetworkSchema).max(64),
  defaultNetworkId: registryNetworkIdSchema.nullable(),
  allowedActions: z.array(assetActionSchema).max(ASSET_ACTIONS.length),
  state: assetStateSchema,
};

type AssetBody = {
  networks: AssetNetwork[];
  defaultNetworkId: string | null;
  allowedActions: AssetAction[];
};

function checkBody(body: AssetBody, ctx: z.RefinementCtx): void {
  const ids = body.networks.map((n) => n.networkId);
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['networks'], message: 'network ids must be unique' });
  }
  if (body.defaultNetworkId !== null && !ids.includes(body.defaultNetworkId)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['defaultNetworkId'], message: ASSET_DEFAULT_NETWORK_NOT_LISTED });
  }
  if (new Set(body.allowedActions).size !== body.allowedActions.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['allowedActions'], message: 'actions must be unique' });
  }
}

export const registryAssetSchema = z
  .object({
    ...assetBodyShape,
    revision: z.number().int().nonnegative().safe(),
    updatedAt: z.string().datetime(),
  })
  .strict()
  .superRefine(checkBody);
export type RegistryAsset = z.infer<typeof registryAssetSchema>;

export const assetsListInputSchema = z
  .object({
    state: assetStateSchema.optional(),
    action: assetActionSchema.optional(),
  })
  .strict();
export type AssetsListInput = z.infer<typeof assetsListInputSchema>;

export const assetsListOutputSchema = z.object({ assets: z.array(registryAssetSchema).max(2000) }).strict();
export type AssetsListOutput = z.infer<typeof assetsListOutputSchema>;

export const assetsGetInputSchema = z.object({ assetId: registryAssetIdSchema }).strict();
export type AssetsGetInput = z.infer<typeof assetsGetInputSchema>;

export const assetEditInputSchema = z
  .object({ ...assetBodyShape, reason: z.string().trim().min(1).max(500) })
  .strict()
  .superRefine(checkBody);
export type AssetEditInput = z.infer<typeof assetEditInputSchema>;

export const ASSET_EDIT_ACTION_TYPE = 'ledger.asset_edit' as const;
export const ASSET_EDIT_TARGET_SERVICE = 'svc-ledger' as const;

export const assetApplyEditInputSchema = z
  .object({
    approvalId: z.string().min(1).max(128),
    operationId: z.string().min(1).max(128),
    edit: assetEditInputSchema,
  })
  .strict();
export type AssetApplyEditInput = z.infer<typeof assetApplyEditInputSchema>;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function assetEditPayloadHash(edit: AssetEditInput): string {
  const canonical: Record<string, unknown> = {
    ...edit,
    networks: [...edit.networks].sort((a, b) => (a.networkId < b.networkId ? -1 : a.networkId > b.networkId ? 1 : 0)),
    allowedActions: [...edit.allowedActions].sort(),
  };
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(canonical)) {
    if (value === undefined) continue;
    fields[key] = typeof value === 'string' ? value : canonicalJson(value);
  }
  return customerStepUpPayloadHash(ASSET_EDIT_ACTION_TYPE, fields);
}

export function assetAllows(asset: Pick<RegistryAsset, 'state' | 'allowedActions'>, action: AssetAction): boolean {
  return asset.state === 'active' && asset.allowedActions.includes(action);
}
