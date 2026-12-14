import { responseSchema } from './renderer-response.js';
import type { CardRaster } from '@intafaced/contracts';
import type { CardRasterizeRequest, CardRenderer } from './card-renderer.js';

export interface HttpCardRendererOptions {
  readonly baseUrl: string;
  readonly timeoutMs?: number;
  readonly apiKey?: string;
  readonly fetchImpl?: typeof fetch;
}

export class HttpCardRenderer implements CardRenderer {
  readonly id = 'card-renderer-http';

  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: HttpCardRendererOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async rasterize(request: CardRasterizeRequest): Promise<CardRaster> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/v1/render`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}),
        },
        body: JSON.stringify({
          svg: request.svg,
          format: 'png',
          width: request.width,
          height: request.height,
          key: `blueprint/${request.blueprintId}/${request.size}.png`,
        }),
      });
    } catch (err) {
      return {
        status: 'unavailable',
        code: 'blueprint.card_renderer_unreachable',
        reason: controller.signal.aborted
          ? `Card renderer timed out after ${this.timeoutMs}ms`
          : `Card renderer is unreachable: ${describe(err)}`,
      };
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      return {
        status: 'unavailable',
        code: 'blueprint.card_renderer_unreachable',
        reason: `Card renderer returned ${response.status}`,
      };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return {
        status: 'unavailable',
        code: 'blueprint.card_renderer_protocol',
        reason: 'Card renderer returned a body that is not JSON',
      };
    }

    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) {
      return {
        status: 'unavailable',
        code: 'blueprint.card_renderer_protocol',
        reason: `Card renderer response did not match the contract: ${parsed.error.issues.map((i) => i.path.join('.') || '(root)').join(', ')}`,
      };
    }

    return { status: 'rendered', url: parsed.data.url, contentType: 'image/png', bytes: parsed.data.bytes };
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown error';
}
