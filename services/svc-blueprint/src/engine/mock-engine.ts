import type { BlueprintProfile, CrewRole, DecisionStyle, EnergyRhythm, LearningMode, RiskTemperament } from '@intafaced/contracts';
import { blueprintProfileSchema } from '@intafaced/contracts/blueprint';
import { digest, pick, windowAt } from '../deterministic.js';
import {
  EngineUnavailableError,
  type BlueprintRequest,
  type EngineCapability,
  type EngineHealth,
  type EngineProfileResult,
  type NeuralEngineClient,
} from './neural-engine.js';

const DECISION_STYLES: readonly DecisionStyle[] = ['analytical', 'intuitive', 'collaborative', 'decisive'];
const RISK_TEMPERAMENTS: readonly RiskTemperament[] = ['guarded', 'measured', 'assertive', 'bold'];
const ENERGY_RHYTHMS: readonly EnergyRhythm[] = ['dawn', 'steady', 'surge', 'nocturnal'];
const LEARNING_MODES: readonly LearningMode[] = ['visual', 'narrative', 'hands_on', 'systematic'];
const CREW_ROLES: readonly CrewRole[] = ['anchor', 'scout', 'builder', 'catalyst'];

const CURRICULUM_PATHS = ['foundations', 'markets', 'builder', 'sovereign'] as const;
const TONE_REGISTERS = ['direct', 'warm', 'socratic', 'terse'] as const;

export const MOCK_ENGINE_VERSION = 'mock-1.0.0';

export interface MockNeuralEngineOptions {
  readonly failWith?: 'unavailable';
  readonly latencyMs?: number;
  readonly version?: string;
  readonly salt?: string;
}

export class MockNeuralEngine implements NeuralEngineClient {
  readonly id = 'neural-engine-mock';
  readonly capabilities: readonly EngineCapability[] = ['profile', 'reprofile'];

  private readonly options: MockNeuralEngineOptions;
  private readonly startedAt: Date;

  constructor(options: MockNeuralEngineOptions = {}, startedAt: Date = new Date()) {
    this.options = options;
    this.startedAt = startedAt;
  }

  health(): EngineHealth {
    if (this.options.failWith) {
      return { healthy: false, latencyMs: 0, lastUpdate: this.startedAt, reason: 'engine stub is configured to fail' };
    }
    return { healthy: true, latencyMs: this.options.latencyMs ?? 12, lastUpdate: this.startedAt };
  }

  async profile(request: BlueprintRequest): Promise<EngineProfileResult> {
    if (this.options.failWith === 'unavailable') {
      throw new EngineUnavailableError('Neural Engine did not answer');
    }

    const profile = deriveProfile(request, this.options.salt ?? '');

    const parsed = blueprintProfileSchema.safeParse(profile);
    if (!parsed.success) throw new Error(`mock engine produced an invalid profile: ${parsed.error.message}`);

    return {
      engineVersion: this.options.version ?? MOCK_ENGINE_VERSION,
      profile: parsed.data,
      latencyMs: this.options.latencyMs ?? 12,
    };
  }
}

function canonical(request: BlueprintRequest, salt: string): string[] {
  const responses = [...request.responses]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
    .map((r) => `${r.key}=${r.value}`);

  const birth = request.birthData ? `${request.birthData.date}|${request.birthData.time ?? ''}|${request.birthData.place ?? ''}` : '';

  return [salt, request.locale, birth, ...responses];
}

export function deriveProfile(request: BlueprintRequest, salt = ''): BlueprintProfile {
  const seed = digest(...canonical(request, salt));

  const decisionStyle = pick(DECISION_STYLES, seed, 0);
  const riskTemperament = pick(RISK_TEMPERAMENTS, seed, 1);
  const energyRhythm = pick(ENERGY_RHYTHMS, seed, 2);
  const learningMode = pick(LEARNING_MODES, seed, 3);
  const crewRole = pick(CREW_ROLES, seed, 4);

  return {
    decisionStyle,
    riskTemperament,
    energyRhythm,
    learningMode,
    crewRole,
    curriculumPath: pick(CURRICULUM_PATHS, seed, 5),
    toneRegister: pick(TONE_REGISTERS, seed, 6),
    guardrails: deriveGuardrails(riskTemperament, decisionStyle, seed),
  };
}

function deriveGuardrails(risk: RiskTemperament, decision: DecisionStyle, seed: Buffer): BlueprintProfile['guardrails'] {
  const byRisk: Record<RiskTemperament, { maxLeverage: number; dailyLossPromptPct: number }> = {
    guarded: { maxLeverage: 1, dailyLossPromptPct: 2 },
    measured: { maxLeverage: 2, dailyLossPromptPct: 5 },
    assertive: { maxLeverage: 3, dailyLossPromptPct: 8 },
    bold: { maxLeverage: 5, dailyLossPromptPct: 12 },
  };

  const base = byRisk[risk];

  return {
    maxLeverage: base.maxLeverage,
    dailyLossPromptPct: base.dailyLossPromptPct,
    confirmBeforeMarketOrder: !(risk === 'guarded' && decision === 'analytical'),
    copyTradingVisible: (risk === 'assertive' || risk === 'bold') && windowAt(seed, 7) % 2 === 0,
  };
}
