import type { Amount } from '@intafaced/ledger-client';
import type { AdlRanking } from './adl-pairing.js';
import { memoryAdlDisclosureStore, type AdlDisclosureStore } from './adl-disclosure.js';
import {
  memoryAdlDisclosureEventStore,
  runAdlLastResort,
  type AdlBankruptPosition,
  type AdlCandidate,
  type AdlDisclosureEventStore,
  type AdlLastResortOutcome,
  type AdlOwnerPolicy,
  type AdlReducePort,
} from './adl-last-resort.js';

export interface LiquidationAdlDeps {
  policy: AdlOwnerPolicy | null;
  ranking?: AdlRanking | null;
  candidates?: readonly AdlCandidate[] | ((bankrupt: AdlBankruptPosition) => Promise<readonly AdlCandidate[]>);
  replayPlanned?: (positionId: string) => Promise<boolean>;
  disclosureAcks?: AdlDisclosureStore;
  events?: AdlDisclosureEventStore;
  reducer?: AdlReducePort;
  newEventId?: () => string;
}

function refuseReducer(): AdlReducePort {
  return {
    async reduce() {
      throw new Error('ADL reducer must not run when owner policy is unset — no socialized-loss default');
    },
  };
}

export async function runLastResortAdlAfterInsuranceUnderfunded(input: {
  adl: LiquidationAdlDeps | undefined;
  bankrupt: AdlBankruptPosition;
  at: Date;
}): Promise<AdlLastResortOutcome> {
  const policy = input.adl?.ranking ? (input.adl.policy ?? null) : null;
  const candidates =
    policy == null || input.adl?.candidates == null
      ? []
      : typeof input.adl.candidates === 'function'
        ? await input.adl.candidates(input.bankrupt)
        : input.adl.candidates;

  return runAdlLastResort({
    policy,
    bankrupt: input.bankrupt,
    candidates,
    disclosureAcks: input.adl?.disclosureAcks ?? memoryAdlDisclosureStore(),
    events: input.adl?.events ?? memoryAdlDisclosureEventStore(),
    reducer: input.adl?.reducer ?? refuseReducer(),
    at: input.at,
    newEventId:
      input.adl?.newEventId ??
      (() => {
        throw new Error('ADL event id must not mint when owner policy is unset');
      }),
  });
}

export interface ParkedUnderfundedItem {
  positionId: string;
  outcome: 'skipped_insurance_underfunded';
  reason: string;
  summary: string;
}

export async function parkUnderfundedWithAdl(input: {
  adl: LiquidationAdlDeps | undefined;
  row: { positionId: string; userId: string; marketId: string; side: 'long' | 'short'; size?: Amount };
  fromInsurance: Amount;
  insuranceReason: string;
  at: Date;
}): Promise<ParkedUnderfundedItem> {
  const adl = await runLastResortAdlAfterInsuranceUnderfunded({
    adl: input.adl,
    bankrupt: {
      positionId: input.row.positionId,
      userId: input.row.userId,
      marketId: input.row.marketId,
      side: input.row.side,
      uncoveredShortfall: input.fromInsurance,
      ...(input.row.size !== undefined ? { size: input.row.size } : {}),
    },
    at: input.at,
  });
  return {
    positionId: input.row.positionId,
    outcome: 'skipped_insurance_underfunded',
    reason: adl.code,
    summary: `${input.insuranceReason}; last-resort ADL: ${adl.action === 'refused' ? adl.reason : adl.code}`,
  };
}
