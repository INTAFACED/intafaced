import { REFUSALS, type Offer, type Problem, type RefusalCode } from '@intafaced/strategy-lab-contract';

/** A "no" with its reason, in words the caller can act on. */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly detail: string,
    readonly more: {
      readonly problems?: readonly Problem[];
      readonly waitSeconds?: number;
      readonly offers?: readonly Offer[];
      readonly understood?: readonly string[];
      readonly wouldLose?: readonly { readonly ideaId: string; readonly name: string }[];
      readonly costsNothing?: { readonly from: string; readonly to: string };
    } = {},
  ) {
    super(`${code}: ${detail}`);
    this.name = 'Refusal';
  }
  get problems(): readonly Problem[] | undefined {
    return this.more.problems;
  }
}

export const isRefusalCode = (code: string): code is RefusalCode => Object.hasOwn(REFUSALS, code);

/** The database could not be reached: postgres.js's own codes, the socket's, and Postgres shutting down or full. */
const DATABASE_DOWN = /^(CONNECT|ECONN|EPIPE|ETIMEDOUT|57P0|53300)/;

export function refusalFrom(error: unknown): Refusal | null {
  if (error instanceof Refusal) return error;
  const code = error !== null && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (typeof code === 'string' && DATABASE_DOWN.test(code)) {
    return new Refusal('lab.database_down', 'our database did not answer. Ask again: a test is never counted twice');
  }
  return null;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
