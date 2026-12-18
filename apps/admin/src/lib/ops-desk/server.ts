import 'server-only';
import { replyAccepted, type ProcedureRecord } from '@intafaced/contracts/procedure';
import { CONTRACT_PROCEDURES } from '@intafaced/contracts/procedure-registry';
import { P2P_DISPUTES_CONTRACT_RULING, P2P_DISPUTES_GET } from '@intafaced/contracts/p2p-disputes-procedures';
import { failureRefusal, founderCall, founderRecordCall, type FounderCallContext, type FounderCallResult, partFrom } from '@/lib/desk';
import type { DisputeFile } from './dispute-ruling';
import {
  BANK_CUSTOMER_BALANCES,
  BANK_CUSTOMER_ENTRIES,
  BANK_CUSTOMER_ENTRIES_CHECK,
  DESKS,
  PAY_TRANSFER_DETAIL,
  allReads,
  narrowDesk,
  readSpecFor,
} from './catalog';
import { inputFor, readData } from './model';
import type { DeskView, OpsDeskId, ReadData, ReadOutcome, ReadSpec } from './types';

const SERVICE: Readonly<Record<ReadSpec['module'], string>> = {
  identity: 'svc-identity',
  trade: 'svc-trade',
  pay: 'svc-pay',
  support: 'svc-support',
  notify: 'svc-notify',
  bank: 'svc-bank',
  p2p: 'svc-p2p',
  academy: 'svc-academy',
  market: 'svc-market',
  agents: 'svc-agents',
  quant: 'svc-quant',
  mining: 'svc-mining-pool',
  token: 'svc-token',
  protocol: 'svc-protocol',
  indexer: 'svc-indexer',
  dex: 'svc-dex',
  campaigns: 'svc-campaigns',
};

function outcomeOf(spec: ReadSpec, result: FounderCallResult<ReadData>, asOf: string): ReadOutcome {
  return {
    id: spec.id,
    asOf,
    part: partFrom(result, (d) => d, {
      service: SERVICE[spec.module],
      forbiddenMessage: spec.forbiddenText,
      refusedMessage: (code) => (code !== null && spec.refusals && Object.hasOwn(spec.refusals, code) ? spec.refusals[code]! : null),
    }),
  };
}

const RECORDS: ReadonlyMap<string, ProcedureRecord> = new Map(CONTRACT_PROCEDURES.map((r) => [r.name, r]));

function onRecord(recordName: string, raw: unknown): boolean {
  const record = RECORDS.get(recordName);
  if (record === undefined) return false;
  const parsed = record.output.safeParse(raw);
  return parsed.success && replyAccepted(record, parsed.data);
}

async function loadGroup(ctx: FounderCallContext, specs: readonly ReadSpec[], now: Date): Promise<ReadOutcome[]> {
  const first = specs[0]!;
  const answer = await founderCall(ctx, first.module, first.procedure, 'GET', inputFor(first, now), (raw) => ({ raw }), {
    sendEmptyInput: first.sendEmptyInput === true,
  });
  const asOf = new Date().toISOString();
  return specs.map((spec) => {
    if (answer.kind !== 'ok') return outcomeOf(spec, answer, asOf);
    const data = spec.recordName === undefined || onRecord(spec.recordName, answer.data.raw) ? readData(spec, answer.data.raw) : null;
    return outcomeOf(
      spec,
      data === null ? { kind: 'invalid', requestId: answer.requestId } : { kind: 'ok', data, requestId: answer.requestId },
      asOf,
    );
  });
}

export async function loadRead(ctx: FounderCallContext, spec: ReadSpec): Promise<ReadOutcome> {
  return (await loadGroup(ctx, [spec], new Date()))[0]!;
}

export async function loadTransferDetail(ctx: FounderCallContext, id: string): Promise<ReadOutcome> {
  return loadRead(ctx, { ...PAY_TRANSFER_DETAIL, input: { id } });
}

/** The deal is read from the chain first, so the case shows what is true now and not what the order last heard. */
export async function loadDisputeFile(ctx: FounderCallContext, tradeId: string): Promise<DisputeFile> {
  const ruling = await founderRecordCall(ctx, P2P_DISPUTES_CONTRACT_RULING, { tradeId });
  if (ruling.kind !== 'ok') return failureRefusal('svc-p2p', 'p2p', ruling);
  const dispute = await founderRecordCall(ctx, P2P_DISPUTES_GET, { tradeId });
  if (dispute.kind !== 'ok') return failureRefusal('svc-p2p', 'p2p', dispute);
  return { ok: true, dispute: dispute.data, contract: ruling.data.contract };
}

export async function loadCustomerBalances(ctx: FounderCallContext, userId: string): Promise<ReadOutcome> {
  return loadRead(ctx, { ...BANK_CUSTOMER_BALANCES, input: { userId } });
}

export async function loadCustomerEntries(
  ctx: FounderCallContext,
  userId: string,
  assetId: string,
  cursor: string | null,
): Promise<{ readonly entries: ReadOutcome; readonly check: ReadOutcome }> {
  const input = { userId, assetId, ...(cursor === null ? {} : { cursor }) };
  const [entries, check] = await loadGroup(
    ctx,
    [
      { ...BANK_CUSTOMER_ENTRIES, input },
      { ...BANK_CUSTOMER_ENTRIES_CHECK, input },
    ],
    new Date(),
  );
  return { entries: entries!, check: check! };
}

export async function loadPage(ctx: FounderCallContext, deskId: OpsDeskId, readId: string, cursor: string): Promise<ReadOutcome | null> {
  const spec = readSpecFor(deskId, readId);
  if (spec === undefined || spec.cursorKey === undefined) return null;
  return loadRead(ctx, { ...spec, input: { ...spec.input, cursor } });
}

export async function loadReads(
  ctx: FounderCallContext,
  specs: readonly ReadSpec[],
  now: Date = new Date(),
): Promise<Record<string, ReadOutcome>> {
  const groups = new Map<string, ReadSpec[]>();
  for (const spec of specs) {
    const key = JSON.stringify([spec.module, spec.procedure, inputFor(spec, now) ?? null, spec.sendEmptyInput === true]);
    groups.set(key, [...(groups.get(key) ?? []), spec]);
  }
  const outcomes = (await Promise.all([...groups.values()].map((group) => loadGroup(ctx, group, now)))).flat();
  return Object.fromEntries(outcomes.map((o) => [o.id, o]));
}

export async function loadDesk(
  ctx: FounderCallContext,
  deskId: OpsDeskId,
  now: Date = new Date(),
  sections?: readonly string[],
  filter: Readonly<Record<string, string | string[] | undefined>> = {},
): Promise<DeskView> {
  const desk = DESKS[deskId];
  const reads = allReads(narrowDesk(sections ? { ...desk, sections: desk.sections.filter((s) => sections.includes(s.id)) } : desk, filter));
  return { deskId, asOf: now.toISOString(), reads: await loadReads(ctx, reads, now) };
}
