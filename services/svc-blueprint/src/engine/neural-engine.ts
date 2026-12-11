import type { BlueprintProfile, BirthData } from '@intafaced/contracts';

/**
 * NeuralEngineClient — the §7.1 adapter interface.
 *
 * Doctrine §0.4: "Adapters, not integrations. All external rails sit behind
 * internal interfaces… the platform never depends on them to function."
 *
 * The onboarding intelligence is an external deployment reached over an HTTP
 * contract at `BLUEPRINT_ENGINE_URL`. Its internals are not in this repo and
 * are not ours. **This interface is the part we own**, and it is deliberately
 * the narrowest thing that can produce a Blueprint: give it a session, get back
 * a profile and the version that produced it. Nothing else about the engine is
 * visible to this service, which is what makes it swappable and what makes the
 * deterministic mock a legitimate stand-in for every test below the wire.
 *
 * Shape mirrors `LiquiditySource` in packages/venue-adapter (§5.2) on purpose:
 * an id, declared capabilities, a synchronous `health()` for routing decisions,
 * and async work. An engineer who has read one adapter has read both.
 *
 * ── Branding (Doctrine §0.7)
 * User-facing copy — and, in this service, code, comments, tests and fixtures —
 * says only *Identity Blueprint*, *Sovereign Intelligence*, *Neural Engine*.
 * `tooling/ci/brand-scan.mjs` enforces it repo-wide and this package asserts it
 * on itself in `brand.test.ts` (§7.2's copy-scan, run from the inside).
 */

export type EngineCapability =
  | 'profile'
  | 'reprofile'
  | 'stream';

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
