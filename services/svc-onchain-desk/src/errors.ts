import { fieldOf, messageOf } from '@intafaced/feature-kit';

/** A named "no". The route's written record says which HTTP status it is. */
export class Refusal extends Error {
  constructor(
    readonly code: `onchain_desk.${string}`,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'Refusal';
  }
}

/**
 * Something may have gone out, and nobody can tell now. It is no refusal and names no code: the front door believes a code of ours, and tells the
 * person that nothing happened.
 */
export class Unsure extends Error {
  constructor(cause: unknown) {
    super('it may have gone through', { cause });
    this.name = 'Unsure';
  }
}

export const stillCounting = () =>
  new Refusal('onchain_desk.still_counting', 'Your last transaction is still being counted. Try again in a few seconds.');
export const chainUnavailable = (cause?: unknown) =>
  new Refusal('onchain_desk.chain_unavailable', 'The network did not answer. Try again in a moment.', cause);

/** For the log. viem's full message holds the node's address, and with it often a key. */
export function reasonOf(err: unknown): string {
  const inner = (err instanceof Refusal || err instanceof Unsure) && err.cause !== undefined ? err.cause : err;
  const short = fieldOf(inner, 'shortMessage');
  return (typeof short === 'string' ? short : messageOf(inner)).replace(/https?:\/\/\S+/g, '[address]').slice(0, 300);
}
export const bookUnavailable = () =>
  new Refusal('onchain_desk.order_book_unavailable', "CoW's order book did not answer. Try again in a moment.");
