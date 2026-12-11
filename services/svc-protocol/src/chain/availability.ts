export type ChainRefusalCode =
  | 'protocol.chain_not_configured'
  | 'protocol.chain_unreachable'
  | 'protocol.contract_not_deployed'
  | 'protocol.chain_id_mismatch';

export const CHAIN_PUBLIC_TEXT: Record<ChainRefusalCode, string> = {
  'protocol.chain_not_configured': 'The chain is not configured.',
  'protocol.chain_unreachable': 'The chain connection is not available right now.',
  'protocol.contract_not_deployed':
    'The address holds no contract code on this chain, so there is nothing to read. This is not an empty result — the contract is absent.',
  'protocol.chain_id_mismatch': 'The chain connection is not the one this service expects.',
};

export class ChainUnavailableError extends Error {
  readonly code: ChainRefusalCode;
  readonly operatorDetail: string;
  readonly expectedChainId: number | null;
  readonly actualChainId: number | null;

  constructor(
    code: ChainRefusalCode,
    message: string,
    cause?: unknown,
    operatorDetail?: string,
    chainIds?: { readonly expectedChainId: number; readonly actualChainId: number },
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ChainUnavailableError';
    this.code = code;
    this.operatorDetail = operatorDetail ?? message;
    this.expectedChainId = chainIds?.expectedChainId ?? null;
    this.actualChainId = chainIds?.actualChainId ?? null;
  }
}

function redactRpcUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (!url.host || (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'ws:' && url.protocol !== 'wss:')) {
      return 'redacted-endpoint';
    }
    return `${url.protocol}//${url.host}`;
  } catch {
    return 'redacted-endpoint';
  }
}

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`)]+/gi;

export function redactUrlsInText(text: string): string {
  return text.replace(URL_IN_TEXT, (match) => {
    const trimmed = match.replace(/[.,;]+$/, '');
    return redactRpcUrl(trimmed) + match.slice(trimmed.length);
  });
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function secretFragments(rpcUrl: string): string[] {
  try {
    const url = new URL(rpcUrl);
    const parts: string[] = [];
    const add = (value: string, min: number) => {
      if (value.length >= min) parts.push(value);
    };
    if (url.username) add(safeDecode(url.username), 6);
    if (url.password) add(safeDecode(url.password), 8);
    for (const seg of url.pathname.split('/')) add(safeDecode(seg), 8);
    if (url.search.length > 1) add(url.search, 8);
    for (const [key, value] of url.searchParams) {
      add(key, 6);
      add(safeDecode(value), 8);
    }
    if (url.hash.length > 1) add(safeDecode(url.hash.slice(1)), 8);
    return parts.sort((a, b) => b.length - a.length);
  } catch {
    return [];
  }
}

function redactSecrets(text: string, rpcUrl?: string): string {
  let out = rpcUrl ? text.split(rpcUrl).join(redactRpcUrl(rpcUrl)) : text;
  out = redactUrlsInText(out);
  if (!rpcUrl) return out;
  for (const frag of secretFragments(rpcUrl)) {
    out = out.split(frag).join('[redacted]');
  }
  return out;
}

function formatChainRefusalLog(code: string, detail: string): string {
  return `svc-protocol chain refusal code=${code} detail=${detail}`;
}

function redactedCause(err: unknown, rpcUrl: string): Error {
  const wrapped = new Error(redactSecrets(messageOf(err) || 'unknown error', rpcUrl));
  wrapped.name = nameOf(err) || 'Error';
  return wrapped;
}

export function chainRefusal(code: ChainRefusalCode, rpcUrl: string, cause: unknown, detail: string): ChainUnavailableError {
  const safeDetail = redactSecrets(detail, rpcUrl);
  const err = new ChainUnavailableError(
    code,
    CHAIN_PUBLIC_TEXT[code],
    cause === undefined ? undefined : redactedCause(cause, rpcUrl),
    safeDetail,
  );
  console.error(formatChainRefusalLog(code, safeDetail));
  return err;
}

function chainIdMismatchText(expectedChainId: number, actualChainId: number): string {
  return (
    `The chain connection answered as chain ${actualChainId}, but this service derives addresses for chain ${expectedChainId}. ` +
    `Refusing: an address predicted for the wrong chain is an address a user could fund and never reach.`
  );
}

export function publicRefusalText(err: ChainUnavailableError): string {
  if (/:\/\/|\bSOCKET\b/.test(err.message)) return CHAIN_PUBLIC_TEXT[err.code];
  return err.message;
}

export function chainIdMismatchRefusal(rpcUrl: string, expectedChainId: number, actualChainId: number): ChainUnavailableError {
  const endpoint = redactRpcUrl(rpcUrl);
  const detail =
    `The endpoint ${endpoint} answered as chain ${actualChainId}, but this service derives addresses for chain ` +
    `${expectedChainId}. Refusing: an address predicted for the wrong chain is an address a user could fund and never reach.`;
  const safeDetail = redactSecrets(detail, rpcUrl);
  const err = new ChainUnavailableError(
    'protocol.chain_id_mismatch',
    chainIdMismatchText(expectedChainId, actualChainId),
    undefined,
    safeDetail,
    { expectedChainId, actualChainId },
  );
  console.error(formatChainRefusalLog('protocol.chain_id_mismatch', safeDetail));
  return err;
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

const ABSENT_CONTRACT_ERROR_NAMES = new Set(['ContractFunctionZeroDataError']);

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

export function classifyChainError(err: unknown, what: string, rpcUrl: string): ChainUnavailableError {
  if (err instanceof ChainUnavailableError) return err;

  const chain = causeChain(err);
  const endpoint = redactRpcUrl(rpcUrl);
  const underlying = redactSecrets(messageOf(err) || 'unknown error', rpcUrl);

  for (const link of chain) {
    if (ABSENT_CONTRACT_ERROR_NAMES.has(nameOf(link)) || /returned no data \("0x"\)/.test(messageOf(link))) {
      return chainRefusal(
        'protocol.contract_not_deployed',
        rpcUrl,
        err,
        `${what}: the address holds no contract code on this chain, so there is nothing to read. ` +
          `This is not an empty result — the contract is absent. endpoint=${endpoint}`,
      );
    }
  }

  for (const link of chain) {
    if (TRANSPORT_CAUSE_CODES.has(codeOf(link)) || TRANSPORT_ERROR_NAMES.has(nameOf(link))) {
      return chainRefusal(
        'protocol.chain_unreachable',
        rpcUrl,
        err,
        `${what}: no answer from the EVM RPC at ${endpoint}. No chain state was read, so no result is being reported. underlying=${underlying}`,
      );
    }
  }

  return chainRefusal(
    'protocol.chain_unreachable',
    rpcUrl,
    err,
    `${what}: the EVM RPC at ${endpoint} did not return a usable answer (${underlying}). ` +
      `Refusing rather than reporting a result that was never read.`,
  );
}

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

export function isZeroAddress(address: string): boolean {
  return address.toLowerCase() === ZERO_ADDRESS;
}

const CHAIN_DOWN = new Set(['protocol.chain_unreachable', 'protocol.chain_id_mismatch', 'protocol.chain_not_configured']);

export const chainDown = (reason: unknown): boolean =>
  typeof reason === 'object' && reason !== null && CHAIN_DOWN.has(String((reason as { code?: unknown }).code));
