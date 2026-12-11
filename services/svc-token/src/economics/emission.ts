import { type Amount, ZERO, min, parseAmount, sub } from '@intafaced/ledger-client';

export interface EmissionParams {
  readonly initialEpochReward: Amount;
  readonly halvingIntervalEpochs: number;
  readonly maxSupply: Amount;
}

export const DEFAULT_EMISSION_PARAMS: EmissionParams = {
  initialEpochReward: parseAmount('136000'),
  halvingIntervalEpochs: 1460,
  maxSupply: parseAmount('400000000'),
};

function halvingsUntilZero(reward: Amount): number {
  return reward <= ZERO ? 0 : reward.toString(2).length;
}

function assertEpoch(epoch: number, label: string): void {
  if (!Number.isInteger(epoch) || epoch < 0) throw new RangeError(`${label} must be a non-negative integer epoch index, got ${epoch}`);
}

function assertParams(params: EmissionParams): void {
  if (!Number.isInteger(params.halvingIntervalEpochs) || params.halvingIntervalEpochs < 1) {
    throw new RangeError(`halvingIntervalEpochs must be a positive integer, got ${params.halvingIntervalEpochs}`);
  }
  if (params.initialEpochReward < ZERO) throw new RangeError('initialEpochReward must not be negative');
  if (params.maxSupply < ZERO) throw new RangeError('maxSupply must not be negative');
}

function eraOf(epoch: number, params: EmissionParams): number {
  return Math.floor(epoch / params.halvingIntervalEpochs);
}

export function epochReward(epoch: number, params: EmissionParams = DEFAULT_EMISSION_PARAMS): Amount {
  assertEpoch(epoch, 'epoch');
  assertParams(params);

  const era = eraOf(epoch, params);
  if (era >= halvingsUntilZero(params.initialEpochReward)) return ZERO;
  return params.initialEpochReward >> BigInt(era);
}

export function cumulativeEmission(throughEpoch: number, params: EmissionParams = DEFAULT_EMISSION_PARAMS): Amount {
  assertEpoch(throughEpoch, 'throughEpoch');
  assertParams(params);

  const interval = params.halvingIntervalEpochs;
  const eras = halvingsUntilZero(params.initialEpochReward);
  let total = ZERO;

  for (let era = 0; era < eras; era++) {
    const eraStart = era * interval;
    if (eraStart > throughEpoch) break;

    const eraEnd = Math.min(eraStart + interval - 1, throughEpoch);
    total += (params.initialEpochReward >> BigInt(era)) * BigInt(eraEnd - eraStart + 1);
    if (total >= params.maxSupply) return params.maxSupply;
  }

  return min(total, params.maxSupply);
}

export function remainingSupply(throughEpoch: number, params: EmissionParams = DEFAULT_EMISSION_PARAMS): Amount {
  return sub(params.maxSupply, cumulativeEmission(throughEpoch, params));
}

export function isExhausted(throughEpoch: number, params: EmissionParams = DEFAULT_EMISSION_PARAMS): boolean {
  return remainingSupply(throughEpoch, params) === ZERO || epochReward(throughEpoch + 1, params) === ZERO;
}

export function epochsUntilHalving(epoch: number, params: EmissionParams = DEFAULT_EMISSION_PARAMS): number {
  assertEpoch(epoch, 'epoch');
  assertParams(params);
  return params.halvingIntervalEpochs - (epoch % params.halvingIntervalEpochs);
}
