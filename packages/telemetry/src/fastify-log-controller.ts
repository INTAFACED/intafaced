export interface FastifyLogControllerLike {
  incomingRequest(request: never, reply: never): void;
  requestCompleted(error: Error | null | undefined, request: never, reply: never): void;
  routeNotFound(request: never, reply: never): void;
}

export type FastifyLogControllerCtor<Controller extends FastifyLogControllerLike> = new (options?: {
  readonly disableRequestLogging?: boolean;
}) => Controller;

function replyStatusCode(reply: unknown): number | undefined {
  if (typeof reply !== 'object' || reply === null || !('statusCode' in reply)) return undefined;
  return typeof reply.statusCode === 'number' ? reply.statusCode : undefined;
}

function shouldSuppressCompleted(args: readonly unknown[]): boolean {
  const error = args[0];
  const status = replyStatusCode(args[2]);
  return !error && status !== undefined && status < 500;
}

/**
 * Creates a Fastify `LogController` instance that silences routine `<500`
 * access logs (`incoming request`, `request completed`, `Route ... not found`)
 * while keeping `disableRequestLogging: false` so Fastify's `defaultErrorLog`
 * (uncaught 5xx), 5xx/errored `requestCompleted`, `streamError`,
 * `writeHeadError`, and `serializerError` keep logging.
 */
export function quietFastifyLogController<Controller extends FastifyLogControllerLike>(
  LogControllerCtor: FastifyLogControllerCtor<Controller>,
): Controller {
  const controller = new LogControllerCtor({ disableRequestLogging: false });
  const baseRequestCompleted = controller.requestCompleted;
  Object.defineProperties(controller, {
    incomingRequest: {
      value: () => undefined,
      writable: true,
      configurable: true,
    },
    requestCompleted: {
      value: (...args: Parameters<Controller['requestCompleted']>) => {
        if (shouldSuppressCompleted(args)) return;
        Reflect.apply(baseRequestCompleted, controller, args);
      },
      writable: true,
      configurable: true,
    },
    routeNotFound: {
      value: () => undefined,
      writable: true,
      configurable: true,
    },
  });
  return controller;
}
