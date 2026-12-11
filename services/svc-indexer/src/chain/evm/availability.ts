export type ChainRefusalCode =
  | 'indexer.chain_not_configured'
  | 'indexer.venue_unset'
  | 'indexer.chain_unreachable'
  | 'indexer.chain_id_mismatch'
  | 'indexer.venue_not_deployed'
  | 'indexer.malformed_block';

export class ChainUnavailableError extends Error {
  readonly code: ChainRefusalCode;

  constructor(code: ChainRefusalCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ChainUnavailableError';
    this.code = code;
  }
}

const TRANSPORT_CAUSE_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);

const TRANSPORT_ERROR_NAMES = new Set([
  'HttpRequestError',
  'TimeoutError',
  'SocketClosedError',
  'RpcRequestError',
  'InternalRpcError',
  'ResourceUnavailableRpcError',
  'ConnectionFailedError',
]);

const BLOCK_ABSENT_ERROR_NAMES = new Set(['BlockNotFoundError']);

function causeChain(err: unknown): unknown[] {
  const chain: unknown[] = [];
  let current = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 12; depth += 1) {
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

function nameOf(value: unknown): string {
  return typeof (value as { name?: unknown })?.name === 'string' ? (value as { name: string }).name : '';
}

function codeOf(value: unknown): string {
  return typeof (value as { code?: unknown })?.code === 'string' ? (value as { code: string }).code : '';
}

function messageOf(value: unknown): string {
  return typeof (value as { message?: unknown })?.message === 'string' ? (value as { message: string }).message : '';
}

export function rpcUrlForShow(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '(unparseable url, not shown)';
  }
}

function shownMessageOf(value: unknown): string {
  return messageOf(value).replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, (url) => rpcUrlForShow(url));
}

/**
 * External: "There is no block at that height (yet)" — the one negative answer that is
 * information rather than a failure.
 *
 * Matched on the error name and on the message, because a node that does not
 * raise viem's own `BlockNotFoundError` still tends to answer JSON-RPC `null`,
 * which viem turns into a message saying exactly this.
 */
export function isBlockNotFound(err: unknown): boolean {
  for (const link of causeChain(err)) {
    if (BLOCK_ABSENT_ERROR_NAMES.has(nameOf(link))) return true;
    if (/block at (number|hash) .* could not be found/i.test(messageOf(link))) return true;
  }
  return false;
}

export function classifyChainError(err: unknown, what: string, rawRpcUrl: string): ChainUnavailableError {
  if (err instanceof ChainUnavailableError) return err;
  const rpcUrl = rpcUrlForShow(rawRpcUrl);

  const chain = causeChain(err);

  for (const link of chain) {
    if (TRANSPORT_CAUSE_CODES.has(codeOf(link)) || TRANSPORT_ERROR_NAMES.has(nameOf(link))) {
      return new ChainUnavailableError(
        'indexer.chain_unreachable',
        `${what}: no answer from the EVM RPC at ${rpcUrl}. Nothing was read, so nothing is being projected — ` +
          `the cursor stays where it is and this is why.`,
        err,
      );
    }
  }

  return new ChainUnavailableError(
    'indexer.chain_unreachable',
    `${what}: the EVM RPC at ${rpcUrl} did not return a usable answer (${shownMessageOf(err) || 'unknown error'}). ` +
      `Refusing rather than advancing the projection past a block nobody read.`,
    err,
  );
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

export function isZeroAddress(address: string): boolean {
  return address.toLowerCase() === ZERO_ADDRESS;
}
