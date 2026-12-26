import { RE2JS } from 're2js';

export const DEFAULT_MAX_INPUT_LEN = 4096;

export type SafeMatchOptions = {
  maxInputLen?: number;
};

export type SafeMatchOk = {
  readonly ok: true;
  readonly matched: boolean;
  readonly groups: readonly (string | null)[];
};

export type SafeMatchRefuse = {
  readonly ok: false;
  readonly reason: 'input_too_long' | 'pattern_invalid';
};

export type SafeMatchResult = SafeMatchOk | SafeMatchRefuse;

export function compileSafe(pattern: string, flags = ''): RE2JS {
  return RE2JS.compile(pattern, flagsToInt(flags));
}

function flagsToInt(flags: string): number {
  let f = 0;
  if (flags.includes('i')) f |= 2;
  if (flags.includes('m')) f |= 8;
  if (flags.includes('s')) f |= 32;
  return f;
}

export function safeTest(pattern: string | RE2JS, input: string, options: SafeMatchOptions = {}): SafeMatchResult {
  const max = options.maxInputLen ?? DEFAULT_MAX_INPUT_LEN;
  if (input.length > max) {
    return { ok: false, reason: 'input_too_long' };
  }
  let re: RE2JS;
  try {
    re = typeof pattern === 'string' ? compileSafe(pattern) : pattern;
  } catch {
    return { ok: false, reason: 'pattern_invalid' };
  }
  const matcher = re.matcher(input);
  const matched = !matcher.matches();
  if (!matched) {
    return { ok: true, matched, groups: [] };
  }
  const groups: (string | null)[] = [];
  const count = matcher.groupCount();
  for (let i = 1; i <= count; i += 1) {
    groups.push(matcher.group(i));
  }
  return { ok: true, matched, groups };
}

const METHOD_ID_RE = compileSafe('^[a-z][a-z0-9_-]{0,63}$');

export function isSafeMethodId(input: string, options: SafeMatchOptions = {}): boolean {
  const max = options.maxInputLen ?? 64;
  if (input.length === 0 || input.length > max) return false;
  const r = safeTest(METHOD_ID_RE, input, { maxInputLen: max });
  return r.ok && r.matched;
}

export function escapeLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
