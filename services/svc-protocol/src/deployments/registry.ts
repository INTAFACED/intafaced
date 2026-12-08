/**
 * Deployment registry (S-A13) — tracked artefact: addresses + chain + sourceHash.
 * Explorer verification URLs are optional until Nitro funds a public chain.
 */
import { z } from 'zod';

const Address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const DeploymentEntrySchema = z.object({
  name: z.string().min(1),
  address: Address,
  sourceHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  suite: z.string().min(1),
  explorerUrl: z.string().url().optional(),
  verified: z.boolean().default(false),
});

export const DeploymentRegistrySchema = z.object({
  chainId: z.number().int().positive(),
  chainName: z.string().min(1),
  rpcNote: z.string().optional(),
  deployedAt: z.string().datetime().optional(),
  contracts: z.array(DeploymentEntrySchema).min(1),
});

export type DeploymentRegistry = z.infer<typeof DeploymentRegistrySchema>;

export function parseDeploymentRegistry(json: unknown): DeploymentRegistry {
  return DeploymentRegistrySchema.parse(json);
}

/** Example artefact path shipped for schema + CI parse check. */
/** Live P0 artefact must be Base Sepolia, never Arc/anvil/mainnet. */
export function assertSepoliaRegistry(reg: DeploymentRegistry): void {
  if (reg.chainId !== 84532) {
    throw new Error(`base-sepolia registry chainId must be 84532, got ${reg.chainId}`);
  }
  if (reg.chainName !== 'base-sepolia') {
    throw new Error(`chainName must be base-sepolia, got ${reg.chainName}`);
  }
  const blob = JSON.stringify(reg);
  if (/"audited"\s*:\s*true/i.test(blob)) {
    throw new Error('registry must not claim audited:true');
  }
}
