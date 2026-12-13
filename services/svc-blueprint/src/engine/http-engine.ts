import { blueprintProfileSchema } from '@intafaced/contracts/blueprint';
import { z } from 'zod';
import {
  EngineProtocolError,
  EngineUnavailableError,
  type BlueprintRequest,
  type EngineCapability,
  type EngineHealth,
  type EngineProfileResult,
  type NeuralEngineClient,
} from './neural-engine.js';

const engineResponseSchema = z.object({
  engineVersion: z.string().min(1),
  profile: blueprintProfileSchema,
});

export interface HttpNeuralEngineOptions {
  readonly baseUrl: string;
  readonly timeoutMs?: number;
  readonly apiKey?: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
}

export class HttpNeuralEngineClient implements NeuralEngineClient {
  readonly id = 'neural-engine';
  readonly capabilities: readonly EngineCapability[] = ['profile'];

  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  private lastHealth: EngineHealth;

  constructor(private readonly options: HttpNeuralEngineOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.lastHealth = {
      healthy: false,
      latencyMs: 0,
      lastUpdate: new Date(0),
      reason: 'no call made yet',
    };
  }

  health(): EngineHealth {
    return this.lastHealth;
  }

  async profile(request: BlueprintRequest): Promise<EngineProfileResult> {
    const startedAt = this.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/v1/profile`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-request-id': request.requestId,
          ...(this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}),
        },
        body: JSON.stringify({
          locale: request.locale,
          responses: request.responses,
          ...(request.birthData ? { birthData: request.birthData } : {}),
        }),
      });
    } catch (err) {
      this.markUnhealthy(startedAt, controller.signal.aborted ? 'timeout' : 'transport error');
      throw new EngineUnavailableError(
        controller.signal.aborted ? `Neural Engine timed out after ${this.timeoutMs}ms` : 'Neural Engine is unreachable',
        err,
      );
    } finally {
      clearTimeout(timer);
    }

    const latencyMs = this.now() - startedAt;

    if (!response.ok) {
      this.markUnhealthy(startedAt, `http ${response.status}`);
      throw new EngineUnavailableError(`Neural Engine returned ${response.status}`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (err) {
      this.lastHealth = { healthy: true, latencyMs, lastUpdate: new Date(this.now()) };
      throw new EngineProtocolError('Neural Engine returned a body that is not JSON', [String(err)]);
    }

    const parsed = engineResponseSchema.safeParse(body);
    if (!parsed.success) {
      this.lastHealth = { healthy: true, latencyMs, lastUpdate: new Date(this.now()) };
      throw new EngineProtocolError(
        'Neural Engine returned a profile this service cannot store',
        parsed.error.issues.map((i) => i.path.join('.') || '(root)'),
      );
    }

    this.lastHealth = { healthy: true, latencyMs, lastUpdate: new Date(this.now()) };

    return { engineVersion: parsed.data.engineVersion, profile: parsed.data.profile, latencyMs };
  }

  private markUnhealthy(startedAt: number, reason: string): void {
    this.lastHealth = { healthy: false, latencyMs: this.now() - startedAt, lastUpdate: new Date(this.now()), reason };
  }
}
