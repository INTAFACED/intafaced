import { LogController, type FastifyReply, type FastifyRequest } from 'fastify';

export const DEFAULT_EDGE_REQUEST_LOGGING = false;

const QUIET_PROBE_PATHS = new Set(['/health', '/ready', '/metrics']);

export function isQuietProbePath(url: string): boolean {
  const query = url.indexOf('?');
  const pathname = query === -1 ? url : url.slice(0, query);
  return QUIET_PROBE_PATHS.has(pathname);
}

export class EdgeLogController extends LogController {
  readonly #quietAll: boolean;

  constructor(options: { readonly requestLogging?: boolean } = {}) {
    super({ disableRequestLogging: false });
    this.#quietAll = !(options.requestLogging ?? DEFAULT_EDGE_REQUEST_LOGGING);
  }

  override incomingRequest(request: FastifyRequest, reply: FastifyReply): void {
    if (this.#quietAll || isQuietProbePath(request.url)) return;
    super.incomingRequest(request, reply);
  }

  override requestCompleted(error: Error | null | undefined, request: FastifyRequest, reply: FastifyReply): void {
    if (!error && reply.statusCode < 500 && (this.#quietAll || isQuietProbePath(request.url))) return;
    super.requestCompleted(error, request, reply);
  }

  override routeNotFound(request: FastifyRequest, reply: FastifyReply): void {
    if (this.#quietAll) return;
    super.routeNotFound(request, reply);
  }
}
