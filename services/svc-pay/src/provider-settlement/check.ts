import { DECIMALS, MoneyError, formatAmount, parseAmount, type Amount, type Rounding } from '@intafaced/ledger-client';
import { ProviderSettlementError } from './errors.js';
import type { ProviderSettlementFile, ProviderSettlementLine } from './file.js';

export interface ProviderFeeRule {
  readonly method: string;
  readonly currency: string;
  readonly percentBps: number;
  readonly fixed: string;
}

export interface ProviderRounding {
  readonly decimals: number;
  readonly mode: Rounding;
}

export interface ProviderReserveTerms {
  readonly rollingReserveBps: number;
  readonly holdDays: number;
}

export interface ProviderContractVersion {
  readonly providerId: string;
  readonly version: string;
  readonly effectiveFrom: string;
  readonly feeSchedule: readonly ProviderFeeRule[] | null;
  readonly reserve: ProviderReserveTerms | null;
  readonly rounding: ProviderRounding | null;
}

interface BreakBase {
  readonly key: string;
}

interface LineBreakBase extends BreakBase {
  readonly lineId: string;
  readonly paymentRef: string;
}

interface ReportedOverExpected {
  readonly expected: string;
  readonly reported: string;
  readonly difference: string;
}

export type ProviderSettlementBreak =
  | (LineBreakBase & ReportedOverExpected & { readonly code: 'fee_mismatch' | 'reserve_mismatch'; readonly contractVersion: string })
  | (LineBreakBase & {
      readonly code: 'fee_unscheduled';
      readonly contractVersion: string;
      readonly method: string;
      readonly currency: string;
      readonly reported: string;
    })
  | (LineBreakBase & {
      readonly code: 'reserve_released_early';
      readonly contractVersion: string;
      readonly heldOn: string;
      readonly releasableOn: string;
      readonly valueDate: string;
    })
  | (LineBreakBase & ReportedOverExpected & { readonly code: 'net_mismatch' })
  | (LineBreakBase & { readonly code: 'no_contract_in_force'; readonly valueDate: string })
  | (LineBreakBase & { readonly code: 'duplicate_charge'; readonly firstLineId: string })
  | (LineBreakBase & { readonly code: 'unchecked_line'; readonly kind: string; readonly net: string })
  | (BreakBase & ReportedOverExpected & { readonly code: 'payout_mismatch' });

export type ProviderSettlementBreakCode = ProviderSettlementBreak['code'];

export interface ProviderSettlementCheck {
  readonly providerId: string;
  readonly fileId: string;
  readonly currency: string;
  readonly lines: number;
  readonly linesChecked: number;
  readonly contractVersions: readonly string[];
  readonly totals: {
    readonly linesNet: string;
    readonly payout: string;
    readonly feeOverContract: string;
    readonly reserveOverContract: string;
  };
  readonly breaks: readonly ProviderSettlementBreak[];
  readonly clean: boolean;
}

const contractInvalid = (why: string) =>
  new ProviderSettlementError('pay.provider_contract_invalid', `pay.provider_contract_invalid: ${why}`);
const fileInvalid = (why: string) => new ProviderSettlementError('pay.settlement_file_invalid', `pay.settlement_file_invalid: ${why}`);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const DAY_MS = 86_400_000;

function dayOf(value: unknown, onBad: (why: string) => ProviderSettlementError): number {
  if (typeof value !== 'string' || !DATE_RE.test(value)) throw onBad(`"${String(value)}" is not a YYYY-MM-DD date`);
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw onBad(`"${value}" is not a calendar date`);
  return ms / DAY_MS;
}

const dateOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

function amountOf(value: unknown, what: string, onBad: (why: string) => ProviderSettlementError): Amount {
  if (typeof value !== 'string') throw onBad(`${what} must be a decimal string`);
  try {
    return parseAmount(value);
  } catch (err) {
    if (err instanceof MoneyError) throw onBad(`${what}: ${err.message}`);
    throw err;
  }
}

const isBlank = (s: unknown) => typeof s !== 'string' || s.trim() === '';

function keyPart(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw fileInvalid(`${what} is blank`);
  if (value.includes(':')) throw fileInvalid(`${what} "${value}" contains ":"`);
  return value;
}

const isBps = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 10_000;
const ROUNDING_MODES: readonly Rounding[] = ['floor', 'ceil', 'half-up'];

function roundedQuotient(numerator: bigint, denominator: bigint, { decimals, mode }: ProviderRounding): Amount {
  const unit = 10n ** BigInt(DECIMALS - decimals);
  const d = denominator * unit;
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  let q = n / d;
  const r = n % d;
  if (r !== 0n) {
    if (mode === 'ceil' && !negative) q += 1n;
    else if (mode === 'floor' && negative) q += 1n;
    else if (mode === 'half-up' && r * 2n >= d) q += 1n;
  }
  return (negative ? -q : q) * unit;
}

export function contractFee(
  gross: Amount,
  rule: { readonly percentBps: number; readonly fixed: Amount },
  rounding: ProviderRounding,
): Amount {
  return roundedQuotient(gross * BigInt(rule.percentBps) + rule.fixed * 10_000n, 10_000n, rounding);
}

function contractReserve(gross: Amount, rollingReserveBps: number, rounding: ProviderRounding): Amount {
  return roundedQuotient(gross * BigInt(rollingReserveBps), 10_000n, rounding);
}

interface ReadyRule {
  readonly percentBps: number;
  readonly fixed: Amount;
}

interface ReadyVersion {
  readonly version: string;
  readonly fromDay: number;
  readonly rules: ReadonlyMap<string, ReadyRule>;
  readonly reserve: ProviderReserveTerms;
  readonly rounding: ProviderRounding;
}

const ruleKey = (method: string, currency: string) => `${method}\u0000${currency}`;

function readyRules(v: ProviderContractVersion, schedule: readonly ProviderFeeRule[]): Map<string, ReadyRule> {
  const rules = new Map<string, ReadyRule>();
  for (const r of schedule) {
    if (isBlank(r.method) || isBlank(r.currency)) throw contractInvalid(`version ${v.version}: a fee rule has no method or currency`);
    if (!isBps(r.percentBps)) throw contractInvalid(`version ${v.version}: the fee rate must be whole basis points, 0 to 10000`);
    const fixed = amountOf(r.fixed, `version ${v.version} fixed fee`, contractInvalid);
    if (fixed < 0n) throw contractInvalid(`version ${v.version}: a fixed fee is below zero`);
    const k = ruleKey(r.method, r.currency);
    if (rules.has(k)) throw contractInvalid(`version ${v.version}: two fee rules for ${r.method} in ${r.currency}`);
    rules.set(k, { percentBps: r.percentBps, fixed });
  }
  return rules;
}

function readyVersion(providerId: string, v: ProviderContractVersion): ReadyVersion {
  if (isBlank(v.version)) throw contractInvalid('a version has no name');
  if (v.providerId !== providerId) {
    throw new ProviderSettlementError(
      'pay.provider_contract_mismatch',
      `pay.provider_contract_mismatch: version ${v.version} is for ${v.providerId}, the file is from ${providerId}`,
    );
  }
  const fromDay = dayOf(v.effectiveFrom, (why) => contractInvalid(`version ${v.version}: ${why}`));
  if (!v.feeSchedule || v.feeSchedule.length === 0) {
    throw new ProviderSettlementError('pay.provider_fee_schedule_unset', `pay.provider_fee_schedule_unset: version ${v.version}`);
  }
  if (!v.reserve) {
    throw new ProviderSettlementError('pay.provider_reserve_terms_unset', `pay.provider_reserve_terms_unset: version ${v.version}`);
  }
  if (!v.rounding) throw new ProviderSettlementError('pay.provider_rounding_unset', `pay.provider_rounding_unset: version ${v.version}`);
  const { decimals, mode } = v.rounding;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > DECIMALS || !ROUNDING_MODES.includes(mode)) {
    throw contractInvalid(`version ${v.version}: rounding must be 0 to ${DECIMALS} places, floor, ceil or half-up`);
  }
  const { rollingReserveBps, holdDays } = v.reserve;
  if (!isBps(rollingReserveBps)) throw contractInvalid(`version ${v.version}: the reserve rate must be whole basis points, 0 to 10000`);
  if (!Number.isInteger(holdDays) || holdDays < 0)
    throw contractInvalid(`version ${v.version}: the reserve hold must be a whole number of days`);
  return {
    version: v.version,
    fromDay,
    rules: readyRules(v, v.feeSchedule),
    reserve: { rollingReserveBps, holdDays },
    rounding: { decimals, mode },
  };
}

function readContract(providerId: string, versions: readonly ProviderContractVersion[] | null | undefined): ReadyVersion[] {
  if (!versions || versions.length === 0) throw new ProviderSettlementError('pay.provider_contract_unset');
  const ready = versions.map((v) => readyVersion(providerId, v)).sort((a, b) => a.fromDay - b.fromDay);
  ready.slice(1).forEach((cur, i) => {
    const prev = ready[i];
    if (prev && prev.fromDay === cur.fromDay) throw contractInvalid(`versions ${prev.version} and ${cur.version} start the same day`);
  });
  return ready;
}

function inForce(versions: readonly ReadyVersion[], day: number): ReadyVersion | null {
  let found: ReadyVersion | null = null;
  for (const v of versions) if (v.fromDay <= day) found = v;
  return found;
}

interface ParsedLine {
  readonly line: ProviderSettlementLine;
  readonly gross: Amount;
  readonly fee: Amount;
  readonly reserveHeld: Amount;
  readonly net: Amount;
  readonly valueDay: number;
  readonly releasedReserveHeldDay: number | null;
}

const CHECKED_KINDS = new Set(['charge', 'reserve_release']);

function parseLine(
  file: { readonly currency: string; readonly seen: Set<string> },
  line: ProviderSettlementLine,
  index: number,
): ParsedLine {
  const at = `line ${index + 1}`;
  const onBad = (why: string) => fileInvalid(`${at}: ${why}`);
  const lineId = keyPart(line.lineId, `${at}: the line id`);
  if (file.seen.has(lineId)) throw onBad(`line id ${lineId} appears twice`);
  file.seen.add(lineId);
  if (isBlank(line.kind)) throw onBad('the kind is blank');
  if (line.currency !== file.currency) throw onBad(`currency ${String(line.currency)} in a ${file.currency} file`);
  const gross = amountOf(line.gross, 'gross', onBad);
  const fee = amountOf(line.fee, 'fee', onBad);
  const reserveHeld = amountOf(line.reserveHeld, 'reserve held', onBad);
  const net = amountOf(line.net, 'net', onBad);
  const valueDay = dayOf(line.valueDate, onBad);
  if (CHECKED_KINDS.has(line.kind)) {
    if (isBlank(line.paymentRef)) throw onBad('the payment reference is blank');
    if (gross <= 0n) throw onBad(`a ${line.kind} must have a gross above zero`);
  }
  if (line.kind === 'charge' && isBlank(line.method)) throw onBad('a charge has no method');
  let releasedReserveHeldDay: number | null = null;
  if (line.kind === 'reserve_release') {
    if (isBlank(line.heldOn)) throw onBad('a reserve release must say when it was held');
    releasedReserveHeldDay = dayOf(line.heldOn, onBad);
  }
  return { line, gross, fee, reserveHeld, net, valueDay, releasedReserveHeldDay };
}

export function checkProviderSettlement(
  file: ProviderSettlementFile,
  contract: readonly ProviderContractVersion[] | null | undefined,
): ProviderSettlementCheck {
  const providerId = keyPart(file.providerId, 'the provider id');
  const fileId = keyPart(file.fileId, 'the file id');
  if (isBlank(file.currency)) throw fileInvalid('the file currency is blank');
  const versions = readContract(providerId, contract);
  const payout = amountOf(file.payoutTotal, 'the payout total', fileInvalid);
  if (!Array.isArray(file.lines) || file.lines.length === 0) throw new ProviderSettlementError('pay.settlement_file_empty');

  const seen = new Set<string>();
  const parsed = file.lines.map((line, i) => parseLine({ currency: file.currency, seen }, line, i));

  const breaks: ProviderSettlementBreak[] = [];
  const used = new Set<string>();
  const firstCharge = new Map<string, string>();
  let linesNet = 0n;
  let feeOver = 0n;
  let reserveOver = 0n;
  let linesChecked = 0;
  const keyOf = (lineId: string, code: ProviderSettlementBreakCode) => `provider-settlement:${providerId}:${fileId}:${lineId}:${code}`;
  const amounts = (expected: Amount, reported: Amount): ReportedOverExpected => ({
    expected: formatAmount(expected),
    reported: formatAmount(reported),
    difference: formatAmount(reported - expected),
  });

  for (const p of parsed) {
    const { line } = p;
    const base = { lineId: line.lineId, paymentRef: line.paymentRef };
    linesNet += p.net;

    if (!CHECKED_KINDS.has(line.kind)) {
      breaks.push({
        ...base,
        key: keyOf(line.lineId, 'unchecked_line'),
        code: 'unchecked_line',
        kind: line.kind,
        net: formatAmount(p.net),
      });
      continue;
    }
    linesChecked++;

    const ownNet = p.gross - p.fee - p.reserveHeld;
    if (ownNet !== p.net)
      breaks.push({ ...base, key: keyOf(line.lineId, 'net_mismatch'), code: 'net_mismatch', ...amounts(ownNet, p.net) });

    if (line.kind === 'charge') {
      const first = firstCharge.get(line.paymentRef);
      if (first === undefined) firstCharge.set(line.paymentRef, line.lineId);
      else breaks.push({ ...base, key: keyOf(line.lineId, 'duplicate_charge'), code: 'duplicate_charge', firstLineId: first });
    }

    const governingDay = p.releasedReserveHeldDay ?? p.valueDay;
    const v = inForce(versions, governingDay);
    if (!v) {
      breaks.push({ ...base, key: keyOf(line.lineId, 'no_contract_in_force'), code: 'no_contract_in_force', valueDate: line.valueDate });
      continue;
    }
    used.add(v.version);

    const rule = line.kind === 'charge' ? v.rules.get(ruleKey(line.method, line.currency)) : undefined;
    const expectedFee = rule ? contractFee(p.gross, rule, v.rounding) : 0n;
    const scheduled = rule !== undefined || line.kind === 'reserve_release';
    if (rule && expectedFee !== p.fee) {
      feeOver += p.fee - expectedFee;
      breaks.push({
        ...base,
        key: keyOf(line.lineId, 'fee_mismatch'),
        code: 'fee_mismatch',
        contractVersion: v.version,
        ...amounts(expectedFee, p.fee),
      });
    } else if (!scheduled || (!rule && p.fee !== 0n)) {
      breaks.push({
        ...base,
        key: keyOf(line.lineId, 'fee_unscheduled'),
        code: 'fee_unscheduled',
        contractVersion: v.version,
        method: line.method,
        currency: line.currency,
        reported: formatAmount(p.fee),
      });
    }

    const expectedReserve = line.kind === 'charge' ? contractReserve(p.gross, v.reserve.rollingReserveBps, v.rounding) : 0n;
    if (expectedReserve !== p.reserveHeld) {
      reserveOver += p.reserveHeld - expectedReserve;
      breaks.push({
        ...base,
        key: keyOf(line.lineId, 'reserve_mismatch'),
        code: 'reserve_mismatch',
        contractVersion: v.version,
        ...amounts(expectedReserve, p.reserveHeld),
      });
    }

    if (p.releasedReserveHeldDay !== null && p.valueDay < p.releasedReserveHeldDay + v.reserve.holdDays) {
      breaks.push({
        ...base,
        key: keyOf(line.lineId, 'reserve_released_early'),
        code: 'reserve_released_early',
        contractVersion: v.version,
        heldOn: dateOf(p.releasedReserveHeldDay),
        releasableOn: dateOf(p.releasedReserveHeldDay + v.reserve.holdDays),
        valueDate: line.valueDate,
      });
    }
  }

  if (linesNet !== payout) {
    breaks.push({
      key: `provider-settlement:${providerId}:${fileId}:payout:payout_mismatch`,
      code: 'payout_mismatch',
      ...amounts(linesNet, payout),
    });
  }

  return {
    providerId,
    fileId,
    currency: file.currency,
    lines: parsed.length,
    linesChecked,
    contractVersions: versions.filter((v) => used.has(v.version)).map((v) => v.version),
    totals: {
      linesNet: formatAmount(linesNet),
      payout: formatAmount(payout),
      feeOverContract: formatAmount(feeOver),
      reserveOverContract: formatAmount(reserveOver),
    },
    breaks,
    clean: breaks.length === 0,
  };
}
