import { createLedgerTransport, postRecipeOverTransport, type HttpLedgerOptions } from './http-client.js';
import { postRecipeRequest, type PostRecipeCall } from './post-recipe-record.js';
import type { MemoryLedger } from './memory-ledger.js';
import type { LedgerTx } from './types.js';

export * from './post-recipe-record.js';

export interface RecipePoster {
  postRecipe(call: PostRecipeCall): Promise<LedgerTx>;
}

export function createHttpRecipePoster(options: HttpLedgerOptions): RecipePoster {
  const call = createLedgerTransport(options);
  return {
    postRecipe: (input) => postRecipeOverTransport(call, input),
  };
}

export function recipePosterOver(ledger: Pick<MemoryLedger, 'post'>): RecipePoster {
  return { postRecipe: async (input) => ledger.post(postRecipeRequest(input).request) };
}
