import type { Context } from '@intafaced/contracts';
import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { PROTOCOL_ESCROW_BUILD, PROTOCOL_ESCROW_DEAL, PROTOCOL_ESCROW_STATUS } from '@intafaced/contracts/protocol-chain-procedures';
import type { ProtocolEscrowBuild, ProtocolEscrowStatus as EscrowStatusReply } from '@intafaced/contracts/protocol-escrow';
import { z } from 'zod';
import { P2pError, type ContractDealRead } from './p2p-service.js';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const tokensSchema = z.record(z.string().min(1), z.object({ address, decimals: z.number().int().min(0).max(18) }).strict());

export type ContractEscrowTokens = z.infer<typeof tokensSchema>;

export function parseContractEscrowTokens(raw: string | undefined): ContractEscrowTokens | null {
  if (raw === undefined || raw.trim() === '') return null;
  const parsed = tokensSchema.safeParse(JSON.parse(raw));
  if (!parsed.success)
    throw new Error(`P2P_CONTRACT_ESCROW_TOKENS is not {"ASSET": {"address": "0x…", "decimals": n}}: ${parsed.error.message}`);
  return parsed.data;
}

export type ProtocolEscrowStatus = EscrowStatusReply;

export interface ProtocolEscrowReader {
  status(ctx: Pick<Context, 'forwardedPrincipal'>): Promise<ProtocolEscrowStatus>;
  deal(ctx: Pick<Context, 'forwardedPrincipal'>, dealId: string): Promise<ContractDealRead>;
  ruling(ctx: Pick<Context, 'forwardedPrincipal'>, input: { dealId: string; releaseToBuyer: boolean }): Promise<ProtocolEscrowBuild>;
}

export interface ContractEscrowSetting {
  tokens: ContractEscrowTokens | null;
  reader: ProtocolEscrowReader | null;
}

const unavailable = (why: string) => new P2pError(`The contract escrow is not available: ${why}`, 'p2p.contract_escrow_unavailable');

async function getJson(fetcher: typeof fetch, target: string, headers: Record<string, string>, timeoutMs: number) {
  const response = await fetcher(target, { method: 'GET', redirect: 'error', headers, signal: AbortSignal.timeout(timeoutMs) });
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message = (body as { error?: { message?: string } } | null)?.error?.message ?? `svc-protocol answered ${response.status}`;
    return { ok: false as const, message };
  }
  return { ok: true as const, body };
}

export function createProtocolEscrowReader(options: {
  protocolUrl: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): ProtocolEscrowReader {
  const base = options.protocolUrl.replace(/\/$/, '');
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const headersOf = (ctx: Pick<Context, 'forwardedPrincipal'>) => {
    const headers = forwardedPrincipalHeaders(ctx);
    if (Object.keys(headers).length === 0) throw unavailable('no edge-signed principal on this request to read the chain for');
    return headers;
  };
  return {
    async status(ctx) {
      let res;
      try {
        res = await getJson(fetcher, trpcRecordRequest(PROTOCOL_ESCROW_STATUS, base, undefined).url, headersOf(ctx), timeoutMs);
      } catch (err) {
        if (err instanceof P2pError) throw err;
        throw unavailable('svc-protocol could not be reached');
      }
      if (!res.ok) throw unavailable(res.message);
      const status = trpcRecordReply(PROTOCOL_ESCROW_STATUS, res.body);
      if (status === null) throw unavailable('svc-protocol answered a status that is not the published shape');
      return status;
    },
    async deal(ctx, dealId) {
      let target: string;
      try {
        target = trpcRecordRequest(PROTOCOL_ESCROW_DEAL, base, { dealId }).url;
      } catch {
        throw new P2pError(`Deal ${dealId} could not be read: it is not a deal id the escrow takes`, 'p2p.escrow_deal_mismatch');
      }
      let res;
      try {
        res = await getJson(fetcher, target, headersOf(ctx), timeoutMs);
      } catch (err) {
        if (err instanceof P2pError) throw err;
        throw unavailable('svc-protocol could not be reached; read the deal again');
      }
      if (!res.ok) throw new P2pError(`Deal ${dealId} could not be read: ${res.message}`, 'p2p.escrow_deal_mismatch');
      const deal = trpcRecordReply(PROTOCOL_ESCROW_DEAL, res.body);
      if (deal === null) throw unavailable('svc-protocol answered a deal that is not the published shape');
      return deal;
    },
    async ruling(ctx, input) {
      const target = trpcRecordRequest(PROTOCOL_ESCROW_BUILD, base, { action: 'rule', ...input }).url;
      let res;
      try {
        res = await getJson(fetcher, target, headersOf(ctx), timeoutMs);
      } catch (err) {
        if (err instanceof P2pError) throw err;
        throw unavailable('svc-protocol could not be reached');
      }
      if (!res.ok) throw unavailable(res.message);
      const call = trpcRecordReply(PROTOCOL_ESCROW_BUILD, res.body);
      if (call === null) throw unavailable('svc-protocol answered a call that is not the published shape');
      return call;
    },
  };
}

export interface ContractEscrowOffer {
  available: boolean;
  blocker: string | null;
  reason: string | null;
  network: { chainId: number; label: string; escrow: string; judge: string } | null;
  token: { address: string; decimals: number } | null;
  mainnet: { available: false; blocker: 'audit.external' };
  audited: false;
}

export async function contractTermsFor(
  setting: ContractEscrowSetting,
  ctx: Pick<Context, 'forwardedPrincipal'>,
  asset: string,
): Promise<{ chainId: number; token: string; decimals: number; label: string; escrow: string; judge: string }> {
  if (!setting.reader) throw unavailable('svc-protocol is not connected (PROTOCOL_URL is unset)');
  if (!setting.tokens) throw unavailable('the owner has not published which token carries each asset (P2P_CONTRACT_ESCROW_TOKENS)');
  const token = setting.tokens[asset];
  if (!token) throw unavailable(`no token on the escrow's chain carries ${asset}`);
  const status = await setting.reader.status(ctx);
  if (!status.testnet.deployed || !status.testnet.escrow)
    throw unavailable(
      `${status.testnet.blocker ?? 'protocol.escrow_not_deployed'}: the escrow contract is not deployed on ${status.testnet.label}`,
    );
  if (!status.testnet.judge)
    throw unavailable(
      `${status.testnet.blocker ?? 'protocol.escrow_judge_unset'}: no support judge can decide a dispute on ${status.testnet.label}`,
    );
  return {
    chainId: status.testnet.chainId,
    token: token.address,
    decimals: token.decimals,
    label: status.testnet.label,
    escrow: status.testnet.escrow,
    judge: status.testnet.judge,
  };
}

export async function contractEscrowOffer(
  setting: ContractEscrowSetting,
  ctx: Pick<Context, 'forwardedPrincipal'>,
  asset: string,
): Promise<ContractEscrowOffer> {
  const fixed = {
    mainnet: { available: false as const, blocker: 'audit.external' as const },
    audited: false as const,
  };
  try {
    const terms = await contractTermsFor(setting, ctx, asset);
    return {
      available: true,
      blocker: null,
      reason: null,
      network: { chainId: terms.chainId, label: terms.label, escrow: terms.escrow, judge: terms.judge },
      token: { address: terms.token, decimals: terms.decimals },
      ...fixed,
    };
  } catch (err) {
    if (!(err instanceof P2pError)) throw err;
    return { available: false, blocker: err.code, reason: err.message, network: null, token: null, ...fixed };
  }
}
