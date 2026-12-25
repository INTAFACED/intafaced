import { AddressReader } from '@intafaced/address-reader';
import type {
  ReplayAddressResult,
  ReplayFrom,
  ReplayRunRequest,
  ReplayRunResult,
  ReplayScenarioPublic,
  ReplayScenarioSummary,
} from '@intafaced/venue-contracts';
import type { RealHistory } from '../engine.js';
import type { ListedCoin } from '../market.js';
import { buildScenarioFromAddress, type ReplayAddressReads } from './from-address.js';
import { buildPublicScenario, runTwinFutures } from './run.js';
import { buildRecordedScenarios } from './scenarios.js';
import type { ReplayScenarioInternal } from './types.js';

export interface ReplayManagerDeps {
  readonly now: () => number;
  readonly listedCoins: () => readonly ListedCoin[];
  readonly reads: ReplayAddressReads | null;
  readonly history: RealHistory;
  readonly bookOf: (id: string) => string | null;
}

interface KeptScenario {
  readonly scope: string;
  readonly createdAt: number;
  readonly scenario: ReplayScenarioInternal;
  readonly publicView: ReplayScenarioPublic;
}

const KEPT_MS = 15 * 60_000;
const KEPT_MAX = 200;

/**
 * Manages built-in recorded scenarios and caller-scoped in-memory scenarios derived from public Hyperliquid addresses.
 * - Built-in scenarios are public and read-only.
 * - Address-derived scenarios are isolated by `scope` (owner wallet or visitor UUID), kept in memory only,
 *   never written to SQLite, and never logged.
 */
export class ReplayManager {
  private readonly builtIn = new Map<string, { readonly scenario: ReplayScenarioInternal; readonly publicView: ReplayScenarioPublic }>();
  private readonly scoped = new Map<string, KeptScenario>();
  private seq = 0;

  constructor(private readonly deps: ReplayManagerDeps) {
    for (const scenario of buildRecordedScenarios()) {
      this.builtIn.set(scenario.id, { scenario, publicView: buildPublicScenario(scenario) });
    }
  }

  list(): readonly ReplayScenarioSummary[] {
    return [...this.builtIn.values()].map(({ publicView: s }) => ({
      id: s.id,
      title: s.title,
      subtitle: s.subtitle,
      source: s.source,
      startMs: s.startMs,
      endMs: s.endMs,
      markets: s.markets.map((m) => m.symbol),
      startEquity: s.startEquity,
    }));
  }

  get(scope: string, scenarioId: string): ReplayScenarioPublic | null {
    const fixed = this.builtIn.get(scenarioId);
    if (fixed) return fixed.publicView;
    return this.resolveScoped(scope, scenarioId)?.publicView ?? null;
  }

  async fromAddress(scope: string, from: ReplayFrom): Promise<ReplayAddressResult> {
    if (!this.deps.reads) {
      return { ok: false, failure: 'no_answer', words: 'Reading public Hyperliquid addresses is not available on this exchange.' };
    }
    const isBook = 'book' in from;
    const rawAddress = isBook ? this.deps.bookOf(from.book) : AddressReader.address(from.address);
    if (rawAddress === null) {
      return {
        ok: false,
        failure: 'not_an_address',
        words: isBook
          ? 'That active trader is no longer available. Pick another or paste a public 0x address.'
          : 'Use a public 0x address (42 characters starting with 0x). Never paste a private key or recovery words.',
      };
    }

    this.prune();
    const id = `addr-${this.deps.now()}-${++this.seq}`;
    const built = await buildScenarioFromAddress({
      rawAddress,
      shown: !isBook,
      id,
      nowMs: this.deps.now(),
      listedCoins: this.deps.listedCoins(),
      reads: this.deps.reads,
      history: this.deps.history,
    });
    if (!built.ok) return built;

    const publicView = buildPublicScenario(built.scenario);
    this.scoped.set(this.keyOf(scope, id), { scope, createdAt: this.deps.now(), scenario: built.scenario, publicView });
    this.trim();
    return { ok: true, scenario: publicView };
  }

  async run(scope: string, request: ReplayRunRequest): Promise<ReplayRunResult | null> {
    const scenario = this.builtIn.get(request.scenarioId)?.scenario ?? this.resolveScoped(scope, request.scenarioId)?.scenario ?? null;
    if (!scenario) return null;
    return runTwinFutures(scenario, request.decisionB, request.decisionA ?? null);
  }

  private keyOf(scope: string, scenarioId: string): string {
    return `${scope}\u0000${scenarioId}`;
  }

  private resolveScoped(scope: string, scenarioId: string): KeptScenario | null {
    this.prune();
    const found = this.scoped.get(this.keyOf(scope, scenarioId));
    if (!found || found.scope !== scope) return null;
    return found;
  }

  private prune(): void {
    const cutoff = this.deps.now() - KEPT_MS;
    for (const [k, v] of this.scoped) {
      if (v.createdAt < cutoff) this.scoped.delete(k);
    }
  }

  private trim(): void {
    for (const k of this.scoped.keys()) {
      if (this.scoped.size <= KEPT_MAX) break;
      this.scoped.delete(k);
    }
  }
}
