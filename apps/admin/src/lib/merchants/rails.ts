const RAIL_NAMES: Readonly<Record<string, string>> = {
  'crypto-native': 'Crypto transfers',
  'card-sandbox': 'Cards',
  'bank-payout': 'Bank payouts',
};

export function railName(railId: string): string {
  return RAIL_NAMES[railId] ?? railId;
}

export const RAIL_NO_REASON = 'The rail did not report a reason.';

const STALE_AFTER_SECONDS = 30;

const CODE_SHAPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

type Facts = Readonly<Record<string, string>>;

const REASON_WORDS: Readonly<Record<string, (ok: boolean, facts: Facts) => string>> = {
  'rail.health_stale': (_ok, facts) => {
    const age = /^\d+$/.test(facts.ageMs ?? '') ? Number(facts.ageMs) : NaN;
    const since = Number.isFinite(age) ? ` (the last one was ${Math.ceil(age / 1000)} seconds ago)` : '';
    return `No health report in the last ${STALE_AFTER_SECONDS} seconds${since}`;
  },
  'rail.probe_failed': () => 'The last health check failed, so the rail is treated as down',
  'rail.marked_down': () => 'An operator marked this rail down',
  'rail.rpc_unset': (ok) =>
    ok
      ? 'Running on the built-in test chain: no blockchain node is connected'
      : 'No blockchain node is connected, so the rail cannot send or confirm transfers',
  'rail.sandbox_only': () => 'Test acquirer only: it does not move real money',
  'rail.unhealthy': () => 'The rail reported itself unhealthy without saying why',
};

function parseReason(text: string): { readonly code: string; readonly facts: Facts } | null {
  const [code = '', ...rest] = text.split(/\s+/);
  if (!CODE_SHAPE.test(code)) return null;
  const facts: Record<string, string> = {};
  for (const part of rest) {
    const eq = part.indexOf('=');
    if (eq > 0) facts[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return { code, facts };
}

export function railDetail(rail: { readonly ok: boolean; readonly detail: string | null }): string {
  const text = rail.detail?.trim() ?? '';
  if (text === '') return rail.ok ? '—' : RAIL_NO_REASON;
  const parsed = parseReason(text);
  if (parsed === null) return text;
  const words = REASON_WORDS[parsed.code];
  if (words === undefined) return `The rail reported a reason this console does not know: ${text}`;
  return words(rail.ok, parsed.facts);
}
