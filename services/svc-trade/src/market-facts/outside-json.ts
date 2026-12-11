import { TRPCError } from '@intafaced/contracts/trpc';

/** A fetch the outside readers take, so a test hands in recorded answers and nothing reaches the network. */
export type OutsideFetch = (url: string, init: RequestInit) => Promise<Response>;

export const OUTSIDE_FETCH_MS = 8_000;

/** The real one: a timeout, no redirects followed to another host, and a plain client name (no account, no contact). */
export const outsideFetch: OutsideFetch = (url, init) =>
  fetch(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(OUTSIDE_FETCH_MS),
    headers: { accept: 'application/json, application/rss+xml, application/xml;q=0.9', 'user-agent': 'intafaced-desk/1', ...init.headers },
  });

/** A refusal of a desk fact, carried to the wire with its code as the cause (`tradeRefusal`). */
export class FactsError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: 'PRECONDITION_FAILED' | 'SERVICE_UNAVAILABLE',
  ) {
    super(message);
    this.name = 'FactsError';
  }
}

export async function asFactsTrpc<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof FactsError) throw new TRPCError({ code: err.status, message: `${err.message} [${err.code}]`, cause: err });
    throw err;
  }
}

/**
 * Parses JSON keeping every number as its own text, so a figure is never rounded through a float (AGENTS.md floor 2).
 * Exponents are written out: "8.7e11" reads "870000000000".
 */
export function parseJsonKeepingNumbers(text: string): unknown {
  return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' && context?.source !== undefined ? plainDecimal(context.source) : value,
  );
}

/** A JSON number's text as a plain decimal string, exponent written out; null when it is not a number. */
export function plainDecimal(raw: string): string | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw.trim());
  if (!match) return null;
  const [, sign = '', whole = '0', fraction = '', exponent = '0'] = match;
  const shift = Number.parseInt(exponent, 10);
  let digits = `${whole}${fraction}`;
  let point = whole.length + shift;
  if (point <= 0) {
    digits = `${'0'.repeat(1 - point)}${digits}`;
    point = 1;
  } else if (point > digits.length) {
    digits = `${digits}${'0'.repeat(point - digits.length)}`;
  }
  const intPart = digits.slice(0, point).replace(/^0+(?=\d)/, '');
  const fracPart = digits.slice(point).replace(/0+$/, '');
  const body = fracPart ? `${intPart}.${fracPart}` : intPart;
  return body === '0' ? '0' : `${sign}${body}`;
}

/** An unsigned decimal figure the wire accepts (at most 18 places, cut, never rounded), or null. */
export function unsignedFigure(value: unknown, { zeroIsUnknown = false } = {}): string | null {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return null;
  const [whole, fraction] = value.split('.');
  const cut = fraction ? fraction.slice(0, 18).replace(/0+$/, '') : '';
  const figure = cut ? `${whole}.${cut}` : (whole ?? '0');
  if (zeroIsUnknown && /^0+(\.0+)?$/.test(figure)) return null;
  return figure;
}

/** Markup and entities out, white space folded: what the source wrote, as plain text. */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
