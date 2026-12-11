import type { BlueprintProfile, BirthData } from '@intafaced/contracts';

export type EngineCapability = 'profile' | 'reprofile' | 'stream';

export interface EngineHealth {
  readonly healthy: boolean;
  readonly latencyMs: number;
  readonly lastUpdate: Date;
  readonly reason?: string;
}

export interface BlueprintRequest {
  readonly requestId: string;
  readonly locale: string;
  readonly responses: ReadonlyArray<{ readonly key: string; readonly value: string }>;
  readonly birthData?: BirthData;
}

export interface EngineProfileResult {
  readonly engineVersion: string;
  readonly profile: BlueprintProfile;
  readonly latencyMs: number;
}

export interface NeuralEngineClient {
  readonly id: string;
  readonly capabilities: readonly EngineCapability[];

  health(): EngineHealth;

  profile(request: BlueprintRequest): Promise<EngineProfileResult>;
}

export function isUsable(engine: NeuralEngineClient, now: Date = new Date(), maxStalenessMs = 60_000): boolean {
  const health = engine.health();
  if (!health.healthy) return false;
  return now.getTime() - health.lastUpdate.getTime() <= maxStalenessMs;
}

export class EngineUnavailableError extends Error {
  readonly code = 'blueprint.engine_unavailable' as const;

  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'EngineUnavailableError';
  }
}

export class EngineProtocolError extends Error {
  readonly code = 'blueprint.engine_protocol' as const;

  constructor(
    message: string,
    readonly issues: readonly string[] = [],
  ) {
    super(message);
    this.name = 'EngineProtocolError';
  }
}
