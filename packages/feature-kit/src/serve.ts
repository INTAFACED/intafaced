import { REFUSAL_HTTP_STATUS, type ProcedureRecord } from '@intafaced/contracts/procedure';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';

/** A named "no". The written call says which HTTP status it is. */
export class Refusal extends Error {
  constructor(
    readonly code: `${string}.${string}`,
    message: string,
  ) {
    super(message);
    this.name = 'Refusal';
  }
}

export interface Call<I> {
  readonly input: I;
  readonly params: Record<string, string>;
  readonly query: Record<string, string | undefined>;
  readonly req: FastifyRequest;
}

/** Its name stands at the top as well: the app reads it there. */
const refusalBody = (code: string, message: string) => ({ code, error: { code, message } });

/** Checks something against its schema and keeps the type of that schema. */
const checkedBy = <S extends z.ZodType>(schema: S, value: unknown): z.ZodSafeParseResult<z.output<S>> => {
  const checked = schema.safeParse(value);
  if (checked.success || !saysNothing(value)) return checked;
  const without = schema.safeParse(undefined);
  return without.success ? without : checked;
};
/** `{}`: what the app sends with a call that takes nothing. */
const saysNothing = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0;

/** Serves one written call. `bodyLimit`: in bytes, where a call takes more than the server's usual. */
export type Serve = <R extends ProcedureRecord>(
  record: R,
  handle: (call: Call<z.output<R['input']>>, reply: FastifyReply) => Promise<z.input<R['output']> | FastifyReply>,
  bodyLimit?: number,
) => void;

/**
 * How a service answers: every call checks what comes in against its record, and what goes out as well. `name`: what its refusals begin
 * with. Of what cannot be read, `<name>.input_invalid`, and a call that takes something has to name that. Outside a written call there are
 * `<name>.not_found` and `<name>.internal`, in the same shape.
 */
export function writtenCalls(server: FastifyInstance, name: string): Serve {
  const invalid = `${name}.input_invalid`;
  refuseTheRest(server, name);
  return (record, handle, bodyLimit) => {
    if (record.transport !== 'http') throw new Error(`${record.name} is not an http call`);
    if (record.method === 'POST' && record.refusals[invalid] !== 'BAD_REQUEST')
      throw new Error(`${record.name} has to name ${invalid} as BAD_REQUEST`);
    server.route<{ Params: Record<string, string>; Querystring: Record<string, string> }>({
      method: record.method,
      url: record.path,
      ...(bodyLimit === undefined ? {} : { bodyLimit }),
      handler: async (req, reply) => {
        const input = checkedBy<(typeof record)['input']>(record.input, record.method === 'GET' ? undefined : (req.body ?? undefined));
        if (!input.success) {
          const issue = input.error.issues[0];
          return reply.status(400).send(refusalBody(invalid, `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'not understood'}`));
        }
        try {
          const call = {
            input: input.data,
            params: req.params,
            query: req.query,
            req,
          };
          const answer = await handle(call, reply);
          // A reply that is waited for comes back as nothing once it is sent, so what was sent is the thing to look at.
          return reply.sent ? reply : record.output.parse(answer);
        } catch (err) {
          if (!(err instanceof Refusal)) throw err;
          const status = record.refusals[err.code];
          if (status === undefined)
            throw new Error(`${record.name} refused with ${err.code}, which its record does not name`, { cause: err });
          return reply.status(REFUSAL_HTTP_STATUS[status]).send(refusalBody(err.code, err.message));
        }
      },
    });
  };
}

/** A body that is no JSON, a path that isn't there, our own fault. */
function refuseTheRest(server: FastifyInstance, name: string): void {
  server.setNotFoundHandler((_req, reply) => reply.status(404).send(refusalBody(`${name}.not_found`, 'There is nothing at this address.')));
  server.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 400 && status < 500) return reply.status(status).send(refusalBody(`${name}.input_invalid`, err.message));
    req.log.error({ err }, 'a request failed');
    return reply.status(500).send(refusalBody(`${name}.internal`, 'Something went wrong on our side.'));
  });
}
