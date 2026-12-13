import { z } from 'zod';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address');

export const CONTRACT_INTERFACE_UNKNOWN = 'protocol.contract_interface_unknown';
export const CONTRACT_FUNCTION_UNKNOWN = 'protocol.contract_function_unknown';
export const CONTRACT_ARGUMENT_INVALID = 'protocol.contract_argument_invalid';
export const CONTRACT_CALL_REVERTED = 'protocol.contract_call_reverted';
export const CONTRACT_READ_GAS_EXCEEDED = 'protocol.contract_read_gas_exceeded';
export const CONTRACT_ANSWER_UNREADABLE = 'protocol.contract_answer_unreadable';

export const CONTRACT_SOURCE_STATUSES = ['exact', 'similar', 'unverified'] as const;
export type ContractSourceStatus = (typeof CONTRACT_SOURCE_STATUSES)[number];

export const CONTRACT_UNVERIFIED_REASONS = ['no_code', 'no_matching_source'] as const;
export type ContractUnverifiedReason = (typeof CONTRACT_UNVERIFIED_REASONS)[number];

export const contractSourceSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('exact'),
      name: z.string(),
      sourceName: z.string(),
      compiler: z.string(),
      sourceHash: z.string(),
    })
    .strict(),
  z
    .object({
      status: z.literal('similar'),
      name: z.string(),
      sourceName: z.string(),
      compiler: z.string(),
      sourceHash: z.string(),
    })
    .strict(),
  z.object({ status: z.literal('unverified'), reason: z.enum(CONTRACT_UNVERIFIED_REASONS) }).strict(),
]);
export type ContractSource = z.infer<typeof contractSourceSchema>;

export const ABI_TUPLE_DEPTH = 8;

export interface AbiParam {
  name: string;
  type: string;
  components?: AbiParam[] | undefined;
}

const inlineSchema1 = z.object({ name: z.string(), type: z.string() }).strict();

const abiParamAt = (depth: number): z.ZodType<AbiParam> =>
  (depth === 0
    ? inlineSchema1
    : z.object({ name: z.string(), type: z.string(), components: z.array(abiParamAt(depth - 1)).optional() }).strict()
  ).meta({ id: `ProtocolAbiParamDepth${depth}` });

const abiParam = abiParamAt(ABI_TUPLE_DEPTH);

export const contractFunctionSchema = z
  .object({
    name: z.string(),
    signature: z.string(),
    stateMutability: z.enum(['pure', 'view', 'nonpayable', 'payable']),
    inputs: z.array(abiParam),
    outputs: z.array(abiParam),
  })
  .strict();
export type ContractFunction = z.infer<typeof contractFunctionSchema>;

export const PROXY_STANDARDS = ['eip1167', 'eip1967'] as const;

export const protocolContractInspectInputSchema = z.object({ address }).strict();
export const protocolContractInspectOutputSchema = z
  .object({
    address: z.string(),
    chainId: z.number().int(),
    blockNumber: z.string(),
    source: contractSourceSchema,
    proxy: z
      .object({
        standard: z.enum(PROXY_STANDARDS),
        implementation: z.string(),
        source: contractSourceSchema,
      })
      .strict()
      .nullable(),
    interface: z
      .object({
        from: z.enum(['contract', 'implementation']),
        name: z.string(),
        read: z.array(contractFunctionSchema),
        write: z.array(contractFunctionSchema),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ProtocolContractInspect = z.infer<typeof protocolContractInspectOutputSchema>;

const args = z.array(z.string().max(4096)).max(32);

export const protocolContractReadInputSchema = z.object({ address, signature: z.string().min(3).max(512), args }).strict();
export const protocolContractReadOutputSchema = z
  .object({
    blockNumber: z.string(),
    outputs: z.array(z.object({ name: z.string(), type: z.string(), value: z.string() }).strict()),
  })
  .strict();
export type ProtocolContractRead = z.infer<typeof protocolContractReadOutputSchema>;

export const protocolContractBuildWriteInputSchema = z
  .object({
    address,
    signature: z.string().min(3).max(512),
    args,
    value: z
      .string()
      .regex(/^\d{1,78}$/)
      .optional(),
  })
  .strict();
export const protocolContractBuildWriteOutputSchema = z
  .object({
    chainId: z.number().int(),
    to: z.string(),
    data: z.string(),
    value: z.string(),
  })
  .strict();
export type ProtocolContractWriteCall = z.infer<typeof protocolContractBuildWriteOutputSchema>;
