import { decodeErrorResult, parseAbi, type Hex } from 'viem';

const KNOWN_ERRORS = parseAbi([
  'error Error(string message)',
  'error Panic(uint256 code)',
  'error BadPool()',
  'error BadAmount()',
  'error TransferFailed()',
  'error InsufficientOut()',
  'error InvalidTokens()',
  'error InsufficientLiquidity()',
  'error InsufficientInput()',
  'error InsufficientOutput()',
  'error InvalidFee()',
  'error K()',
  'error Overflow()',
  'error IdenticalTokens()',
  'error ZeroAddress()',
  'error PoolExists()',
  'error PermitExpired()',
  'error InvalidSigner()',
  'error StringTooLong()',
]);

export const TRACE_NOT_READ = 'indexer.trace_unavailable';

export const REASON_MAX_CHARS = 256;

/**
 * External: A chain-supplied reason made safe to store and show. The message is attacker-chosen: a NUL byte would make Postgres
 * refuse the row and hold the block back forever, so control characters become spaces, a lone surrogate becomes U+FFFD
 * and the length is capped. `null` when nothing readable is left.
 */
export function storableReason(text: string): string | null {
  const clean = text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
    .trim();
  if (clean === '') return null;
  const chars = Array.from(clean);
  return chars.length <= REASON_MAX_CHARS ? clean : `${chars.slice(0, REASON_MAX_CHARS - 1).join('')}…`;
}

export function revertReasonFromData(data: string | null | undefined): string | null {
  if (typeof data !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(data) || data.length <= 2) return null;
  if (data.length < 10) return `Unrecognised revert data ${data.toLowerCase()}`;
  try {
    const decoded = decodeErrorResult({ abi: KNOWN_ERRORS, data: data as Hex });
    if (decoded.errorName === 'Error') {
      return storableReason(String(decoded.args?.[0] ?? '')) ?? 'Error with an empty message';
    }
    if (decoded.errorName === 'Panic') {
      const code = decoded.args?.[0];
      return typeof code === 'bigint' ? `Panic(0x${code.toString(16)})` : PANIC_UNREADABLE;
    }
    return decoded.errorName;
  } catch {
    const selector = data.slice(0, 10).toLowerCase();
    if (selector === PANIC_SELECTOR) return PANIC_UNREADABLE;
    if (selector === ERROR_SELECTOR) return 'Error with an unreadable message';
    return `Custom error ${selector}`;
  }
}

const PANIC_SELECTOR = '0x4e487b71';
const ERROR_SELECTOR = '0x08c379a0';
const PANIC_UNREADABLE = 'Panic with no readable code';

export function isTraceRefused(err: unknown): boolean {
  let current = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 12; depth += 1) {
    const { code, status } = current as { code?: unknown; status?: unknown };
    if (typeof code === 'number' && Number.isInteger(code) && code < 0) return true;
    if (typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export function traceReason(trace: unknown): string | null {
  if (!trace || typeof trace !== 'object') return null;
  const { output, error } = trace as { output?: unknown; error?: unknown };
  const fromData = revertReasonFromData(typeof output === 'string' ? output : null);
  if (fromData !== null) return fromData;
  if (typeof error !== 'string' || /^execution reverted$/i.test(error.trim())) return null;
  return storableReason(error);
}
