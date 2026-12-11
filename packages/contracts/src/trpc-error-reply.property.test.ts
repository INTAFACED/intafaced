import fc from 'fast-check';
import { TRPCError } from '@trpc/server';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { describe, expect, it } from 'vitest';
import { publicProcedure, router, type Context } from './trpc.js';

// An API error reply is copy for the customer: its code and its message, never the server's stack or the file paths in
// it (raw-code-shown). Every TypeScript service's router formats its errors through this package's errorFormatter, so a
// reply that carries the stack in one shape carries it on every route. Any code, either procedure type, a refusal or an
// unexpected throw, and any stack of made-up frames go through the real fetch handler.
const CODES = [
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'TOO_MANY_REQUESTS',
  'INTERNAL_SERVER_ERROR',
] as const;

let next: () => Error = () => new Error('unset');
const app = router({
  read: publicProcedure.query(() => {
    throw next();
  }),
  write: publicProcedure.mutation(() => {
    throw next();
  }),
});

const word = fc.stringMatching(/^[a-z][a-zA-Z0-9]{0,11}$/);
const frame = fc.record({
  fn: word,
  dir: fc.array(word, { minLength: 1, maxLength: 4 }),
  file: word,
  ext: fc.constantFrom('ts', 'js', 'mjs', 'cts'),
  line: fc.integer({ min: 1, max: 9999 }),
  col: fc.integer({ min: 1, max: 999 }),
  url: fc.boolean(),
});
const failure = fc.record({
  path: fc.constantFrom('read', 'write'),
  refused: fc.boolean(),
  code: fc.constantFrom(...CODES),
  message: fc.stringMatching(/^[A-Z][a-z]{2,10}( [a-z]{1,10}){0,4}$/),
  frames: fc.array(frame, { minLength: 1, maxLength: 6 }),
});

describe('an API error reply carries no server stack (raw-code-shown)', () => {
  // Catches: a formatter that lets tRPC's `data.stack` through (tRPC adds it whenever NODE_ENV isn't 'production', which
  // the beta and test stacks run), or one that copies the stack or a frame's path into another field; types allow any
  // `data` shape, and the example tests pin only one refused query and one crashed mutation.
  it('for any refusal or crash, on a query or a mutation, the reply has its code and message and none of the stack', async () => {
    await fc.assert(
      fc.asyncProperty(failure, async ({ path, refused, code, message, frames }) => {
        const where = frames.map((f) => `${f.url ? 'file://' : ''}/srv/${f.dir.join('/')}/${f.file}.${f.ext}:${f.line}:${f.col}`);
        const stack = [`Error: ${message}`, ...frames.map((f, i) => `    at ${f.fn} (${where[i]})`)].join('\n');
        next = () => {
          const err = refused ? new TRPCError({ code, message }) : new Error(message);
          err.stack = stack;
          return err;
        };
        const res = await fetchRequestHandler({
          endpoint: '/trpc',
          req: new Request(
            `http://localhost/trpc/${path}`,
            path === 'write' ? { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } } : undefined,
          ),
          router: app,
          createContext: () => ({}) as Context,
        });
        const text = await res.text();
        const error = (JSON.parse(text) as { error: { message: string; data: Record<string, unknown> } }).error;
        expect(error.data).not.toHaveProperty('stack');
        for (const at of where) expect(text).not.toContain(at);
        expect(text).not.toMatch(/\bat\s+\S+\s+\(/);
        expect(error.data.code).toBe(refused ? code : 'INTERNAL_SERVER_ERROR');
        expect(error.message).toBe(message);
      }),
      { includeErrorInReport: true },
    );
  });
});
