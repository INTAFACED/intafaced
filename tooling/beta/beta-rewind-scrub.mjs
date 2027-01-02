import { createHmac } from 'node:crypto';

export const REDACTED = '[REDACTED]';

export const IGNORE_PREFIXES = Object.freeze(['/__beta/', '/__tour/', '/__test-wallet-provider/']);
export const TOGETHER_PATH = '/api/v1/together';

export const PROJECTION_PATHS = Object.freeze({
  '/api/identity/trpc/auth.refresh': 'project_auth',
  '/api/identity/trpc/auth.outerLogin': 'project_auth',
  '/api/identity/trpc/users.me': 'project_me',
  '/api/identity/trpc/me': 'project_me',
  '/api/protocol/trpc/embeddedWallet.status': 'project_wallet',
  '/api/protocol/trpc/embeddedWallet.create': 'project_wallet',
  '/api/trade/trpc/accountCopy.get': 'project_copy',
});

export const FULL_ALLOWLIST_PATHS = new Set([
  '/api/v1/venue/markets',
  '/api/v1/venue/market-rules',
  '/api/v1/venue/market-figures',
  '/api/v1/venue/market-states',
  '/api/v1/venue/tickers',
  '/api/v1/venue/public-book',
  '/api/v1/venue/chart-candles',
  '/api/v1/venue/candles',
  '/api/v1/venue/book',
  '/api/v1/venue/best-prices',
  '/api/v1/venue/trades',
  '/api/v1/venue/builder-fee-approval',
  '/api/v1/venue/referral',
  '/api/v1/venue/protection-agent',
  '/api/v1/venue/status',
  '/api/v1/venue/balances',
  '/api/v1/venue/positions',
  '/api/v1/venue/orders/open',
  '/api/v1/venue/orders/history',
  '/api/v1/venue/orders/over-time',
  '/api/v1/venue/fills',
  '/api/v1/venue/funding-payments',
  '/api/v1/venue/account-summary',
  '/api/v1/venue/account-history',
  '/api/v1/venue/account-mode',
  '/api/v1/venue/leverage',
  '/api/v1/venue/isolated-margin',
  '/api/v1/venue/fee-tier',
  '/api/v1/venue/opening-room',
  '/api/v1/venue/protections',
  '/api/v1/venue/spot-orders',
  '/api/v1/venue/preview',
  '/api/v1/venue/prepare',
  '/api/v1/venue/submit',
  '/api/v1/venue/agents',
  '/api/v1/venue/session',
  '/api/v1/venue/borrowed-books',
  '/api/v1/venue/arrivals',
  '/api/v1/venue/departures',
  '/api/v1/venue/own-moves',
  '/api/v1/venue/loan',
  '/api/v1/venue/lending',
]);

const VENUE_COPY_PREFIX = '/api/v1/venue/copy/';
const TRADE_TRPC_PREFIX = '/api/trade/trpc/';
const NOTIFY_TRPC_PREFIX = '/api/notify/trpc/';
const IDENTITY_TRPC_PREFIX = '/api/identity/trpc/';
const STARS = 'trade.watchlists';
// As packages/contracts/src/market-symbol.ts has it.
const MARKET_RE = /^(?:[a-z0-9]{1,16}:)?[A-Za-z0-9._]{1,32}-[A-Za-z0-9._]{1,32}(?:@\d{1,6})?$/;
const ALERT_LIST = new Set(['notify.alerts', 'alerts.list']);
const UNREAD_COUNT = new Set(['notify.unreadCount', 'inbox.unreadCount']);

export const ALLOWLISTED_TRADE_TRPC_PROCS = new Set([
  'facts.dayLines',
  'facts.marketDays',
  'facts.pastPrices',
  'facts.openInterest',
  'tradeLimit.get',
  'dailyLoss.get',
  'coolDown.get',
  'entryExits.list',
  'venueOrderLabels.list',
  'venue.orderLabels.list',
  'venue.entryExits.list',
  'venue.sharedTrade.get',
  'venue.action.release',
  'venue.alerts.list',
  'venue.lists.list',
  'journal.list',
  'journal.summary',
  'replay.scenarios',
  'replay.scenario',
  'replay.run',
]);

const REQ_BODY_ALLOWLIST_PATHS = new Set(['/api/v1/venue/preview', '/api/v1/venue/prepare', '/api/v1/venue/submit']);
const REQ_BODY_ALLOWLIST_TRADE_PROCS = new Set(['replay.scenarios', 'replay.scenario', 'replay.run']);

export const ALLOWLISTED_QUERY_KEYS = new Set([
  'symbol',
  'market',
  'tab',
  'room',
  'side',
  'range',
  'view',
  'interval',
  'every',
  'depth',
  'figures',
  'limit',
  'since',
  'before',
  'coin',
]);

export const KYC_TIERS = new Set(['none', 'basic', 'full', 'institutional']);

const ALLOWED_STORAGE_AREAS = new Set(['localStorage', 'sessionStorage', 'local', 'session']);
const ALLOWED_SIZE_KEY_RE = /^intafaced\.next\.size\.(desk|home)\.(plain|sharp)$/;
const SAFE_TYPED_CODE_RE = /^[a-z][a-z0-9_.-]{1,60}$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function hasControlOrBackslash(str) {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

const SENSITIVE_KEY_TOKENS = new Set([
  'email',
  'mail',
  'password',
  'passwd',
  'pwd',
  'secret',
  'secrets',
  'token',
  'tokens',
  'jwt',
  'bearer',
  'cookie',
  'cookies',
  'session',
  'sessions',
  'auth',
  'authorization',
  'apikey',
  'privatekey',
  'privkey',
  'mnemonic',
  'seed',
  'phrase',
  'recovery',
  'recoverycodes',
  'otp',
  'totp',
  'mfa',
  'passcode',
  'pin',
  'verificationcode',
  'logincode',
  'devicecode',
  'resetcode',
  'signerticket',
  'ticket',
  'stamp',
  'credential',
  'credentials',
  'signature',
  'signatures',
  'rawsignature',
  'challenge',
  'legalname',
  'dateofbirth',
  'dob',
  'phone',
  'mobile',
  'passphrase',
]);

const SENSITIVE_COMPACT_SUBSTRINGS = [
  'email',
  'password',
  'passwd',
  'passphrase',
  'secret',
  'apikey',
  'privatekey',
  'privkey',
  'mnemonic',
  'recoverycode',
  'verificationcode',
  'logincode',
  'devicecode',
  'resetcode',
  'signerticket',
  'rawsignature',
  'legalname',
  'dateofbirth',
  'setcookie',
  'cfaccess',
  'cfauthorization',
  'xforwardedfor',
  'xrealip',
  'xstampwebauthn',
  'xbetaviewer',
  'credential',
  'authorization',
  'ifcrt',
];

const SAFE_INT_STATUS_KEYS = new Set(['httpStatus', 'statusCode', 'chainId']);
const SAFE_TYPED_ERROR_KEYS = new Set(['intafacedCode', 'appCode']);

// Common English words outside the BIP-39 2048-word list so normal prose is never misclassified as a 12-word recovery phrase.
const NON_BIP39_STOPWORDS = new Set([
  'after',
  'against',
  'and',
  'are',
  'aren',
  'because',
  'been',
  'before',
  'being',
  'between',
  'but',
  'cannot',
  'could',
  'did',
  'didn',
  'does',
  'doesn',
  'during',
  'failed',
  'for',
  'from',
  'had',
  'has',
  'hasn',
  'haven',
  'her',
  'him',
  'his',
  'how',
  'into',
  'isn',
  'its',
  'let',
  'might',
  'most',
  'much',
  'must',
  'not',
  'onto',
  'our',
  'out',
  'put',
  'see',
  'set',
  'shall',
  'she',
  'shouldn',
  'some',
  'than',
  'the',
  'their',
  'them',
  'there',
  'these',
  'those',
  'through',
  'too',
  'upon',
  'very',
  'was',
  'wasn',
  'were',
  'weren',
  'what',
  'where',
  'which',
  'while',
  'who',
  'whom',
  'whose',
  'why',
  'will',
  'with',
  'without',
  'won',
  'would',
  'your',
]);

const MARKET_QUOTE_SUFFIXES = new Set(['PERP', 'USDC', 'USDT', 'USDE', 'USDH', 'SPOT']);

// Pattern definitions (constructed as literals so no credential-like string literals appear).
const PEM_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const OTPAUTH_URI_RE = /otpauth:\/\/[^\s"'`<>)}\]]+/gi;
const JWT_RE = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}(?![A-Za-z0-9_-])/g;
const BEARER_BASIC_RE = /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const SESSION_COOKIE_KV_RE = /(?:^|[\s;,"'])(?:ifc_rt|CF_Authorization|Cf-Access-Jwt-Assertion)\s*[:=]\s*[^\s;,"'&]+/gi;
const PREFIXED_KEY_RE =
  /(?<![A-Za-z0-9_])(?:(?:ifc|sk|pk|ghp|gho|whsec)_[A-Za-z0-9_-]{6,}|github_pat_[A-Za-z0-9_]{12,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[0-9A-Za-z-]{10,})(?![A-Za-z0-9_-])/g;
const EMAIL_PLAIN_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi;
const EMAIL_ENCODED_RE = /[A-Za-z0-9._%+-]+(?:%40|%2540)[A-Za-z0-9.-]+(?:\.|%2e)[A-Za-z]{2,}/gi;
const HEX_64_RE = /(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64,}(?![0-9a-fA-F])/g;
const RECOVERY_GROUP_RE = /(?<![A-Za-z0-9_-])([A-Z0-9]{4,5}(?:-[A-Z0-9]{4,5})+)(?![A-Za-z0-9_-])/g;
const BIP39_CANDIDATE_RE = /(?<![A-Za-z0-9_-])([a-z]{3,8}(?: [a-z]{3,8}){11,23})(?![A-Za-z0-9_-])/g;
const NUMERIC_CODE_KV_RE =
  /\b((?:verification[\s_-]?|login[\s_-]?|device[\s_-]?|reset[\s_-]?|mfa[\s_-]?|mail(?:ed)?[\s_-]?)?(?:code|otp|pin|passcode)["']?\s*(?:[:=]|is\b)\s*["']?)\d{4,8}\b/gi;
const NUMERIC_CODE_PROSE_RE =
  /\b((?:verification|login|device|reset|mailed|one[- ]time|security|confirm(?:ation)?)\s+(?:code|pin|passcode)\s+["']?)\d{4,8}\b/gi;
const SENSITIVE_QUERY_RE =
  /([?&#])(token|code|access|email|password|passwd|pwd|secret|key|api_key|apikey|signerTicket|ticket|auth|jwt|session|for|redirect|next|ifc_rt|CF_Authorization)=([^&#\s"'`<>]+)/gi;
const JSON_STRING_PAIR_RE = /"([^"\\]{1,120})"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g;

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isRecoveryCodeMatch(candidate) {
  if (!/[A-Z]/.test(candidate) || !/[0-9]/.test(candidate)) return false;
  const parts = candidate.split('-');
  if (parts.length === 2 && MARKET_QUOTE_SUFFIXES.has(parts[1])) return false;
  return true;
}

function isRecoveryPhraseMatch(candidate) {
  const words = candidate.split(' ');
  if (words.length < 12) return false;
  return !words.some((w) => NON_BIP39_STOPWORDS.has(w));
}

export function isSensitiveKey(key) {
  if (typeof key !== 'string' || !key) return false;
  if (SAFE_INT_STATUS_KEYS.has(key) || SAFE_TYPED_ERROR_KEYS.has(key)) return false;
  if (key === 'emailVerified') return false;
  const lower = key.toLowerCase();
  if (
    lower === 'set-cookie' ||
    lower === 'x-forwarded-for' ||
    lower === 'x-real-ip' ||
    lower === 'x-beta-viewer' ||
    lower === 'ifc_rt' ||
    lower.startsWith('cf-access') ||
    lower.startsWith('x-stamp-webauthn')
  ) {
    return true;
  }
  const compact = lower.replace(/[^a-z0-9]+/g, '');
  if (SENSITIVE_COMPACT_SUBSTRINGS.some((sub) => compact.includes(sub))) return true;
  const tokens = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return tokens.some((tok) => SENSITIVE_KEY_TOKENS.has(tok));
}

// Only constant schema names can be retained between scans. Run the same
// classifier for them so a policy change also applies to frequent fields.
const commonFields = new Map(
  'kind seq ts tMs rid method path query headers contentType status ok target tag testId cssPath label x y durationMs movedPx symbol ask bid price size tickers type url mode body actor sessionId'
    .split(' ')
    .map((key) => [key, isSensitiveKey(key)]),
);

// Repeat fields in a book or position list need classifying only once per scan.
// Keep untrusted field names local to that scan.
function sensitiveKeyIn(key, cache) {
  const known = commonFields.get(key) ?? cache.get(key);
  if (known !== undefined) return known;
  const sensitive = isSensitiveKey(key);
  if (cache.size < 512) cache.set(key, sensitive);
  return sensitive;
}

const TRADING_HOURS_KEYS = new Set(
  'state homeMarket offHoursMode offHoursBand offHoursMaxLeverageBps reopensAt offHoursRule schedule longClose'.split(' '),
);

/**
 * A market's trading hours are called `session` too (trade-venue-door.ts), and the app refuses a list of markets without
 * them. Only exactly that shape is told apart from a sign-in; what is in it goes through the same scrubber.
 */
function isTradingHours(val) {
  const names = val && typeof val === 'object' ? Object.keys(val).sort().join() : '';
  if (names === 'known') return val.known === false;
  if (names !== 'known,value' || val.known !== true || !['open', 'off_hours', 'closed'].includes(val.value?.state)) return false;
  return Object.keys(val.value).every((key) => TRADING_HOURS_KEYS.has(key));
}

/** The same hours as one column of `/venue/market-rules` (venueMarketColumnsSchema): each said once, and which row has which. */
function isColumnOfTradingHours(val) {
  if (!val || typeof val !== 'object' || !Object.keys(val).every((key) => key === 'values' || key === 'of')) return false;
  if (!Array.isArray(val.values) || !val.values.every((one) => one === null || isTradingHours(one))) return false;
  return val.of === undefined || (Array.isArray(val.of) && val.of.every((at) => at === null || Number.isInteger(at)));
}

function isErrorDataPath(pathStack) {
  const n = pathStack.length;
  if (n >= 2 && pathStack[n - 2] === 'error' && pathStack[n - 1] === 'data') return true;
  if (n >= 3 && pathStack[n - 3] === 'error' && pathStack[n - 2] === 'json' && pathStack[n - 1] === 'data') return true;
  return false;
}

/**
 * Normalize and classify an HTTP request path on an allowlist-first basis.
 * Non-normal, undecodable, traversal, or slash-smuggled paths return `{ mode: 'omit', reason: 'invalid_path' }`.
 */
export function classifyHttpPath(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/') || rawUrl.startsWith('//')) {
    return { mode: 'omit', reason: 'invalid_path' };
  }
  const rawPath = rawUrl.split(/[?#]/)[0];
  if (!rawPath || hasControlOrBackslash(rawPath)) {
    return { mode: 'omit', reason: 'invalid_path' };
  }
  try {
    if (new URL(rawPath, 'http://front.invalid').pathname !== rawPath) {
      return { mode: 'omit', reason: 'invalid_path' };
    }
  } catch {
    return { mode: 'omit', reason: 'invalid_path' };
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { mode: 'omit', reason: 'invalid_path' };
  }
  if (!decoded.startsWith('/') || decoded.includes('//') || hasControlOrBackslash(decoded)) {
    return { mode: 'omit', reason: 'invalid_path' };
  }
  const rawSegments = rawPath.split('/');
  const decodedSegments = decoded.split('/');
  if (rawSegments.length !== decodedSegments.length || decodedSegments.some((s) => s === '.' || s === '..')) {
    return { mode: 'omit', reason: 'invalid_path' };
  }
  try {
    if (new URL(decoded, 'http://front.invalid').pathname !== decoded) {
      return { mode: 'omit', reason: 'invalid_path' };
    }
  } catch {
    return { mode: 'omit', reason: 'invalid_path' };
  }

  for (const prefix of IGNORE_PREFIXES) {
    if (decoded.startsWith(prefix)) return { mode: 'ignore', normalizedPath: decoded };
  }
  if (decoded === TOGETHER_PATH) {
    return { mode: 'together', allowReqBody: false, normalizedPath: decoded };
  }
  if (decoded.startsWith(NOTIFY_TRPC_PREFIX)) {
    const procedures = decoded.slice(NOTIFY_TRPC_PREFIX.length).split(',');
    if (
      procedures.length >= 2 &&
      procedures.length <= 16 &&
      procedures.every((p) => ALERT_LIST.has(p) || UNREAD_COUNT.has(p)) &&
      new URL(rawUrl, 'http://front.invalid').searchParams.get('batch') === '1'
    ) {
      return { mode: 'project_notify', allowReqBody: false, normalizedPath: decoded, procedures };
    }
  }
  if (Object.hasOwn(PROJECTION_PATHS, decoded)) {
    return { mode: PROJECTION_PATHS[decoded], allowReqBody: false, normalizedPath: decoded };
  }
  if (FULL_ALLOWLIST_PATHS.has(decoded)) {
    return { mode: 'allow', allowReqBody: REQ_BODY_ALLOWLIST_PATHS.has(decoded), normalizedPath: decoded };
  }
  if (decoded.startsWith(IDENTITY_TRPC_PREFIX)) {
    const procedures = decoded.slice(IDENTITY_TRPC_PREFIX.length).split(',');
    if (procedures.includes('preferences.get')) return { mode: 'project_stars', procedures, allowReqBody: false, normalizedPath: decoded };
  }
  if (decoded.startsWith(VENUE_COPY_PREFIX) && decoded.length > VENUE_COPY_PREFIX.length) {
    return { mode: 'allow', allowReqBody: false, normalizedPath: decoded };
  }
  if (decoded.startsWith(TRADE_TRPC_PREFIX)) {
    const suffix = decoded.slice(TRADE_TRPC_PREFIX.length);
    if (suffix && !suffix.includes('/')) {
      const procs = suffix.split(',');
      if (procs.length > 0 && procs.every((p) => ALLOWLISTED_TRADE_TRPC_PROCS.has(p))) {
        return {
          mode: 'allow',
          allowReqBody: procs.every((p) => REQ_BODY_ALLOWLIST_TRADE_PROCS.has(p)),
          normalizedPath: decoded,
        };
      }
    }
  }
  return { mode: 'meta_only', reason: 'not_allowlisted', allowReqBody: false, normalizedPath: decoded };
}

function contextPatterns(canaryContext) {
  if (!canaryContext || typeof canaryContext !== 'object') return [];
  const targets = [];
  const rawEmail =
    typeof canaryContext.viewerEmail === 'string' && canaryContext.viewerEmail.trim()
      ? canaryContext.viewerEmail.trim()
      : typeof canaryContext.accessEmail === 'string' && canaryContext.accessEmail.trim()
        ? canaryContext.accessEmail.trim()
        : '';
  if (rawEmail) {
    targets.push(rawEmail, rawEmail.replace(/@/g, '%40'), encodeURIComponent(rawEmail));
  }
  if (typeof canaryContext.viewerToken === 'string' && canaryContext.viewerToken.trim()) {
    const slug = canaryContext.viewerToken.trim();
    targets.push(slug, encodeURIComponent(slug));
  }
  const addrList = [
    ...(Array.isArray(canaryContext.testAddresses) ? canaryContext.testAddresses : []),
    ...(Array.isArray(canaryContext.testEmails) ? canaryContext.testEmails : []),
  ];
  for (const addr of addrList) {
    if (typeof addr === 'string' && addr.trim()) {
      const a = addr.trim();
      targets.push(a, a.replace(/@/g, '%40'), encodeURIComponent(a));
    }
  }
  return [...new Set(targets)].map((target) => ({ length: target.length, pattern: new RegExp(escapeRegex(target), 'gi') }));
}

/**
 * Scrub all secret patterns from a string while preserving 40-hex 0x addresses and market symbols like BTC-PERP.
 */
export function scrubString(text, opts = {}) {
  if (typeof text !== 'string' || text.length === 0) return text;
  return scrubText(text, contextPatterns(opts?.canaryContext));
}

function scrubText(text, patterns) {
  // Short decimal amounts cannot contain a pattern below, but can match viewer literals.
  let out = text.length < 64 && /^-?\d+(?:\.\d+)?$/.test(text) ? text : scrubPatterns(text);
  for (const { length, pattern } of patterns) {
    if (out.length >= length) out = out.replace(pattern, REDACTED);
  }
  return out;
}

function scrubPatterns(text) {
  let out = text;
  out = out.replace(PEM_KEY_RE, REDACTED);
  out = out.replace(OTPAUTH_URI_RE, REDACTED);
  out = out.replace(JWT_RE, REDACTED);
  out = out.replace(BEARER_BASIC_RE, REDACTED);
  out = out.replace(SESSION_COOKIE_KV_RE, (m) => (/^[\s;,"']/.test(m) ? `${m[0]}${REDACTED}` : REDACTED));
  out = out.replace(PREFIXED_KEY_RE, REDACTED);
  if (out.includes('@')) out = out.replace(EMAIL_PLAIN_RE, REDACTED);
  if (out.includes('%40') || out.includes('%2540')) out = out.replace(EMAIL_ENCODED_RE, REDACTED);
  out = out.replace(HEX_64_RE, REDACTED);
  out = out.replace(RECOVERY_GROUP_RE, (match) => (isRecoveryCodeMatch(match) ? REDACTED : match));
  out = out.replace(BIP39_CANDIDATE_RE, (match) => (isRecoveryPhraseMatch(match) ? REDACTED : match));
  out = out.replace(NUMERIC_CODE_KV_RE, `$1${REDACTED}`);
  out = out.replace(NUMERIC_CODE_PROSE_RE, `$1${REDACTED}`);
  out = out.replace(SENSITIVE_QUERY_RE, `$1$2=${REDACTED}`);
  return out;
}

/**
 * Allowlist-first URL scrubber: strips origin, #hash, and every query parameter outside ALLOWLISTED_QUERY_KEYS.
 */
export function scrubRoute(rawUrl, opts = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '/';
  let parsed;
  try {
    parsed = new URL(rawUrl, 'http://front.invalid');
  } catch {
    return '/';
  }
  let cleanPath = parsed.pathname || '/';
  try {
    const decoded = decodeURIComponent(cleanPath);
    const scrubbedDecoded = scrubString(decoded, opts);
    cleanPath = scrubbedDecoded !== decoded ? scrubbedDecoded : scrubString(cleanPath, opts);
  } catch {
    cleanPath = scrubString(cleanPath, opts);
  }
  const kept = new URLSearchParams();
  for (const [k, v] of parsed.searchParams.entries()) {
    if (!ALLOWLISTED_QUERY_KEYS.has(k)) continue;
    kept.append(k, scrubString(v, opts).slice(0, 128));
  }
  const qs = kept.toString();
  return qs ? `${cleanPath}?${qs}` : cleanPath;
}

/**
 * Allowlist-first browser storage entry scrubber.
 * Returns null for EVERY non-allowlisted key without recording or echoing the key name.
 */
export function scrubStorageEntry(area, key, value, opts = {}) {
  if (!ALLOWED_STORAGE_AREAS.has(area) || typeof key !== 'string') return null;
  if (key === 'intafaced.customer.view.v1') {
    if (value == null) return { area, key, value: null };
    let obj = value;
    if (typeof value === 'string') {
      try {
        obj = JSON.parse(value);
      } catch {
        return null;
      }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    return {
      area,
      key,
      value: {
        theme: typeof obj.theme === 'string' ? scrubString(obj.theme, opts).slice(0, 32) : null,
        language: typeof obj.language === 'string' ? scrubString(obj.language, opts).slice(0, 32) : null,
        upColor: typeof obj.upColor === 'string' ? scrubString(obj.upColor, opts).slice(0, 32) : null,
        hideBalances: typeof obj.hideBalances === 'boolean' ? obj.hideBalances : null,
      },
    };
  }
  if (key === 'intafaced.look.scheme' || key === 'glass:look-3' || ALLOWED_SIZE_KEY_RE.test(key)) {
    if (value == null) return { area, key, value: null };
    const cleanVal = typeof value === 'string' ? scrubString(value, opts).slice(0, 128) : scrubDeep(value, opts);
    return { area, key, value: cleanVal };
  }
  return null;
}

/**
 * Allowlist-first input event scrubber.
 * Only keeps `value` when `ev.allowlistedTradeField === true` AND `value` contains no secret patterns.
 */
export function scrubInputEvent(ev, opts = {}) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return null;
  const hasValue = ev.value !== undefined && ev.value !== null;
  const rawVal = hasValue ? String(ev.value) : '';
  const safeLength = hasValue
    ? rawVal.length
    : typeof ev.length === 'number' && Number.isFinite(ev.length) && ev.length >= 0
      ? Math.trunc(ev.length)
      : 0;
  const base = {};
  for (const [k, v] of Object.entries(ev)) {
    if (k === 'value' || k === 'allowlistedTradeField' || k === 'redacted' || k === 'length') continue;
    if (k === 'route' || k === 'url' || k === 'href') {
      base[k] = typeof v === 'string' ? scrubRoute(v, opts) : null;
    } else if (isSensitiveKey(k)) {
      base[k] = REDACTED;
    } else {
      base[k] = scrubDeep(v, opts);
    }
  }
  const field = /^(?:order[-_])?(?:size|price|quantity|amount|limit|stop|leverage|percent)$/i;
  const trade =
    ev.target?.inputMode === 'decimal' ||
    [ev.target, ev.target?.testId, ev.target?.name].some((value) => typeof value === 'string' && field.test(value));
  if (
    trade &&
    ev.allowlistedTradeField === true &&
    hasValue &&
    ev.redacted !== true &&
    /^[0-9.,%+-]{0,24}$/.test(rawVal) &&
    !/^[0-9]{6,8}$/.test(rawVal)
  ) {
    const scrubbedVal = scrubString(rawVal, opts);
    const leaks = findSecretLeaks(rawVal, opts?.canaryContext);
    if (scrubbedVal === rawVal && leaks.length === 0) {
      return { ...base, allowlistedTradeField: true, value: rawVal };
    }
    return { ...base, allowlistedTradeField: true, redacted: true, length: rawVal.length };
  }
  return { ...base, redacted: true, length: safeLength };
}

/**
 * Deep recursive scrubber for arbitrary JSON-like structures.
 */
export function scrubDeep(value, opts = {}, state = { depth: 0, path: [], seen: new WeakSet() }) {
  return scrubValue(value, { patterns: contextPatterns(opts?.canaryContext), keys: new Map() }, state);
}

function scrubValue(value, scan, state) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return scrubText(value, scan.patterns);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value !== 'object') return undefined;
  if (state.depth > 32) return REDACTED;
  if (state.seen.has(value)) return '[CYCLE]';
  state.seen.add(value);

  if (Array.isArray(value)) {
    const out = value.map((item) => scrubValue(item, scan, { depth: state.depth + 1, path: state.path, seen: state.seen }));
    state.seen.delete(value);
    return out;
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SAFE_INT_STATUS_KEYS.has(key)) {
      out[key] = (typeof val === 'number' && Number.isInteger(val)) || val === null ? val : REDACTED;
      continue;
    }
    if (SAFE_TYPED_ERROR_KEYS.has(key)) {
      out[key] = typeof val === 'string' && SAFE_TYPED_CODE_RE.test(val) ? val : val === null ? null : REDACTED;
      continue;
    }
    if (key === 'emailVerified') {
      out[key] = typeof val === 'boolean' || val === null ? val : REDACTED;
      continue;
    }
    if (key === 'code') {
      if (isErrorDataPath(state.path) && typeof val === 'string' && SAFE_TYPED_CODE_RE.test(val)) {
        out[key] = val;
      } else {
        out[key] = REDACTED;
      }
      continue;
    }
    const plainDecimals = key === 'tokenDecimals' && Number.isInteger(val) && val >= 0 && val <= 18;
    const hours = key === 'session' && (isTradingHours(val) || isColumnOfTradingHours(val));
    if (sensitiveKeyIn(key, scan.keys) && !plainDecimals && !hours) {
      out[key] = REDACTED;
      continue;
    }
    out[key] = scrubValue(val, scan, {
      depth: state.depth + 1,
      path: [...state.path, key],
      seen: state.seen,
    });
  }
  state.seen.delete(value);
  return out;
}

/**
 * Deterministic HMAC-derived actor tag: `'a_' + hmacSha256(salt, viewer).slice(0, 16)`.
 * Never contains the viewer email or viewerToken.
 */
export function actorHash(salt, viewer) {
  if (!salt || typeof viewer !== 'string' || !viewer.trim()) return null;
  const digest = createHmac('sha256', salt).update(viewer.trim().toLowerCase()).digest('hex');
  return `a_${digest.slice(0, 16)}`;
}

/**
 * Deterministic RFC-4122 UUID v4-shaped synthetic user ID (`xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx`)
 * so `sessionSchema` (`z.string().guid()`) accepts it directly in offline replay.
 */
export function syntheticUserId(salt, userId) {
  if (!salt || typeof userId !== 'string' || !userId.trim()) return null;
  const digest = createHmac('sha256', salt).update(`uid:${userId.trim()}`).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x0f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function unwrapTrpcData(parsed) {
  const root = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed;
  if (!root || typeof root !== 'object') return null;
  if (root.error) return null;
  const data = root?.result?.data;
  if (data && typeof data === 'object') {
    if (data.json && typeof data.json === 'object') return data.json;
    return data;
  }
  return root;
}

function decodeJwtClaimsUnsafe(jwt) {
  if (typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Explicit projection for `/api/identity/trpc/auth.refresh` and `/api/identity/trpc/auth.outerLogin`.
 * Extracts scalar `tier` (KycLadderLevel string) and `trd` (boolean) from JWT claims without ever keeping tokens or PII.
 */
export function projectAuthResponse(parsed, salt, nowMs = Date.now()) {
  const data = unwrapTrpcData(parsed);
  if (!data || typeof data !== 'object') {
    return { authenticated: false, syntheticUserId: null, tier: null, trd: null, ttlSeconds: null };
  }
  const hasAccessToken = typeof data.accessToken === 'string' && data.accessToken.length > 0;
  const claims = hasAccessToken ? decodeJwtClaimsUnsafe(data.accessToken) : null;
  const rawUserId = (typeof data.userId === 'string' && data.userId) || (typeof claims?.sub === 'string' && claims.sub) || null;
  const authenticated = Boolean(hasAccessToken && rawUserId);
  if (!authenticated) {
    return { authenticated: false, syntheticUserId: null, tier: null, trd: null, ttlSeconds: null };
  }
  const tier = typeof claims?.tier === 'string' && KYC_TIERS.has(claims.tier) ? claims.tier : null;
  const trd = typeof claims?.trd === 'boolean' ? claims.trd : null;
  let ttlSeconds = null;
  if (typeof data.ttlSeconds === 'number' && Number.isFinite(data.ttlSeconds)) {
    ttlSeconds = Math.max(0, Math.round(data.ttlSeconds));
  } else if (typeof data.expiresAt === 'string' && Number.isFinite(Date.parse(data.expiresAt))) {
    ttlSeconds = Math.max(0, Math.round((Date.parse(data.expiresAt) - nowMs) / 1000));
  } else if (typeof claims?.exp === 'number' && typeof claims?.iat === 'number') {
    ttlSeconds = Math.max(0, Math.round(claims.exp - claims.iat));
  } else if (typeof claims?.exp === 'number') {
    ttlSeconds = Math.max(0, Math.round(claims.exp - nowMs / 1000));
  }
  return {
    authenticated: true,
    syntheticUserId: syntheticUserId(salt, rawUserId),
    tier,
    trd,
    ttlSeconds,
  };
}

/**
 * Explicit projection for `/api/identity/trpc/users.me` and `/api/identity/trpc/me`.
 */
export function projectMeResponse(parsed, salt) {
  const data = unwrapTrpcData(parsed);
  const rawUserId = (typeof data?.userId === 'string' && data.userId) || (typeof data?.id === 'string' && data.id) || null;
  const emailVerified = typeof data?.emailVerified === 'boolean' ? data.emailVerified : null;
  return {
    syntheticUserId: syntheticUserId(salt, rawUserId),
    handle: 'replay_user',
    emailVerified,
  };
}

/**
 * Explicit projection for `/api/protocol/trpc/embeddedWallet.status` and `/api/protocol/trpc/embeddedWallet.create`.
 * Drops `signerTicket` and every other field.
 */
export function projectWalletResponse(parsed, opts = {}) {
  const data = unwrapTrpcData(parsed);
  if (!data || typeof data !== 'object') {
    return { hasWallet: false, walletId: null, address: null, chainId: null, keptInBrowser: null };
  }
  const w = data.wallet && typeof data.wallet === 'object' ? data.wallet : null;
  const rawAddress = (typeof w?.address === 'string' && w.address) || (!w && typeof data.address === 'string' && data.address) || null;
  const address = rawAddress && EVM_ADDRESS_RE.test(rawAddress) ? rawAddress : null;
  const rawWalletId =
    (typeof w?.providerWalletId === 'string' && w.providerWalletId) ||
    (typeof w?.walletId === 'string' && w.walletId) ||
    (!w && typeof data.walletId === 'string' && data.walletId) ||
    null;
  const walletId = rawWalletId ? scrubString(rawWalletId, opts).slice(0, 128) : null;
  const chainId =
    (typeof w?.chainId === 'number' && Number.isInteger(w.chainId) && w.chainId) ||
    (typeof data.chainId === 'number' && Number.isInteger(data.chainId) && data.chainId) ||
    (typeof data.provider?.chainId === 'number' && Number.isInteger(data.provider.chainId) && data.provider.chainId) ||
    null;
  const keptInBrowser =
    typeof w?.keptInBrowser === 'boolean'
      ? w.keptInBrowser
      : typeof data.keptInBrowser === 'boolean'
        ? data.keptInBrowser
        : typeof w?.holdsKey === 'boolean'
          ? w.holdsKey
          : null;
  const hasWallet = Boolean((w !== null && (address !== null || walletId !== null)) || (!w && address !== null));
  return { hasWallet, walletId, address, chainId, keptInBrowser };
}

// Preserve the outcome and cardinality of each read. Never copy notification text,
// recipients, identifiers, or provider error details into the projection.
function projectNotifyBatch(procedures, body) {
  if (!Array.isArray(body) || body.length !== procedures.length) return null;
  return body.map((item, i) => {
    if (!item || typeof item !== 'object') return null;
    if (Object.hasOwn(item, 'error')) {
      const status = item.error?.data?.httpStatus;
      return { error: { data: Number.isInteger(status) && status >= 400 && status <= 599 ? { httpStatus: status } : {} } };
    }
    if (!item.result || !Object.hasOwn(item.result, 'data')) return null;
    const source = item.result.data;
    const data = {};
    if (ALERT_LIST.has(procedures[i]) && Array.isArray(source?.items) && source.items.length <= 100) {
      data.items = Array.from({ length: source.items.length }, () => ({}));
    }
    if (UNREAD_COUNT.has(procedures[i]) && Number.isSafeInteger(source?.count) && source.count >= 0) data.count = source.count;
    return { result: { data } };
  });
}

/**
 * Whose account somebody copied stays off the tape, address and name alike. Only "this account is no copy" is kept: without
 * it every market says that it can't be read. Null: anything else, and then nothing is kept.
 */
function projectNoCopy(body) {
  const data = body?.result?.data;
  if (!data || data.copy !== null || data.reading !== null || data.refused !== null) return null;
  if (!/^(?:0x[0-9a-fA-F]{40}|\d{1,12})$/.test(String(data.stands)) || typeof data.traded !== 'boolean') return null;
  return { result: { data: { reading: null, stands: String(data.stands), traded: data.traded, copy: null, refused: null } } };
}

/**
 * Of a person's settings only the markets they starred, because the order of the list, and so what a press hits, hangs on
 * it. No name of a list, and nothing of the other settings. Null: the answer held no such list.
 */
function projectStars(procedures, body) {
  const all = procedures.length === 1 ? [body] : Array.isArray(body) ? body : [];
  const data = procedures
    .map((name, i) => (name === 'preferences.get' ? all[i]?.result?.data : null))
    .find((one) => one?.namespace === STARS && Number.isSafeInteger(one.version));
  if (!data || (data.value !== null && !Array.isArray(data.value))) return null;
  const listOf = (list, i) => ({
    id: list?.id === 'watchlist' ? 'watchlist' : `list-${i}`,
    name: `List ${i + 1}`,
    flag: null,
    sections: (Array.isArray(list?.sections) ? list.sections : []).map((part, at) => ({
      id: `part-${at}`,
      title: `Part ${at + 1}`,
      collapsed: part?.collapsed === true,
      symbols: (Array.isArray(part?.symbols) ? part.symbols : []).filter((one) => typeof one === 'string' && MARKET_RE.test(one)),
    })),
  });
  return { stars: { namespace: STARS, version: data.version, value: data.value && data.value.map(listOf) } };
}

// The client needs equality across reads, never the original validator. Keep that
// equality local to this recording, including when an older reply arrives late.
function togetherCacheFields(ans, salt, sessionId) {
  if (!salt || !sessionId || typeof ans.etag !== 'string' || !/^W\/"[0-9a-f]{16}"$/.test(ans.etag)) return {};
  const alias = createHmac('sha256', salt).update(`together:${sessionId}:${ans.etag}`).digest('hex').slice(0, 16);
  const fields = { etag: `W/"${alias}"` };
  if (ans.status === 304) {
    for (const name of ['asOf', 'reportedAt']) {
      const stamp = ans[name];
      if (
        typeof stamp === 'string' &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(stamp) &&
        Number.isFinite(Date.parse(stamp))
      ) {
        fields[name] = stamp;
      }
    }
  }
  return fields;
}

/**
 * One name for a question, on the tape and in the replayed page: its path, the parameters a tape may hold and the start of
 * its input. Runs in the page too, so it leans on nothing here.
 */
export function questionOf(rawUrl, keys, clean = (text) => text) {
  const url = new URL(rawUrl, 'http://front.invalid');
  const asked = keys.filter((key) => url.searchParams.has(key)).map((key) => key + '=' + clean(url.searchParams.get(key)).slice(0, 64));
  const input = url.searchParams.get('input');
  if (input) asked.push('input=' + clean(input).slice(0, 160) + '#' + input.length);
  return [url.pathname, ...asked].join(' ');
}

// Classify each inner URL separately before projecting its answer.
export function scrubTogetherResponse(rawUrl, parsed, { salt, sessionId, nowMs = Date.now(), canaryContext } = {}) {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.answers)) return null;
  let asks = [];
  try {
    asks = new URL(rawUrl, 'http://front.invalid').searchParams.getAll('ask');
  } catch {
    return null;
  }
  const answers = parsed.answers.map((ans, idx) => {
    if (ans === null || typeof ans !== 'object') return null;
    const status = typeof ans.status === 'number' && Number.isInteger(ans.status) ? ans.status : null;
    const askUrl = asks[idx];
    const cls = typeof askUrl === 'string' ? classifyHttpPath(askUrl) : { mode: 'meta_only', reason: 'missing_ask' };
    if (cls.mode === 'allow') {
      if (status === 304) return { status, ...togetherCacheFields(ans, salt, sessionId) };
      const body = scrubDeep(ans.body, { canaryContext });
      // A chart the page already had comes back as its last bar alone (services/svc-trade/src/together.ts).
      if (status === 200 && ans.body === undefined && Number.isInteger(ans.rowCount) && cls.normalizedPath === '/api/v1/venue/candles') {
        return { status, rowCount: ans.rowCount, candleEnd: scrubDeep(ans.candleEnd, { canaryContext }) };
      }
      return status === 200 ? { status, body, ...togetherCacheFields(ans, salt, sessionId) } : { status, body };
    }
    if (cls.mode === 'project_copy') {
      if (status === 304) return { status, ...togetherCacheFields(ans, salt, sessionId) };
      const body = status === 200 ? projectNoCopy(ans.body) : null;
      return body ? { status, body, ...togetherCacheFields(ans, salt, sessionId) } : { status, omitted: true, reason: 'copied_account' };
    }
    if (cls.mode === 'project_auth') {
      return { status, body: projectAuthResponse(ans.body, salt, nowMs) };
    }
    if (cls.mode === 'project_me') {
      return { status, body: projectMeResponse(ans.body, salt) };
    }
    if (cls.mode === 'project_wallet') {
      return { status, body: projectWalletResponse(ans.body, { canaryContext }) };
    }
    if (cls.mode === 'project_notify') {
      return { status, body: projectNotifyBatch(cls.procedures, ans.body) };
    }
    return { status, omitted: true, reason: cls.reason ?? cls.mode };
  });
  const questions = asks.slice(0, answers.length).map((ask) => {
    const cls = classifyHttpPath(ask);
    if (cls.mode === 'allow') return questionOf(ask, [...ALLOWLISTED_QUERY_KEYS], (text) => scrubString(text, { canaryContext }));
    return cls.normalizedPath ? scrubString(cls.normalizedPath, { canaryContext }) : null;
  });
  return { answers, questions };
}

/**
 * High-level allowlist-first HTTP exchange scrubber for server-side capture.
 */
export function scrubHttpExchange({ method, rawUrl, reqBody, resBody, salt, sessionId, nowMs = Date.now(), canaryContext } = {}) {
  const cls = classifyHttpPath(rawUrl);
  if (cls.mode === 'ignore' || cls.mode === 'omit') {
    return { mode: cls.mode, reason: cls.reason ?? cls.mode, record: false };
  }
  const url = scrubRoute(rawUrl, { canaryContext });
  if (cls.mode === 'meta_only') {
    return { mode: 'meta_only', reason: cls.reason, record: true, url, reqBody: undefined, resBody: undefined };
  }
  let cleanRes;
  if (cls.mode === 'project_auth') {
    cleanRes = projectAuthResponse(resBody, salt, nowMs);
  } else if (cls.mode === 'project_me') {
    cleanRes = projectMeResponse(resBody, salt);
  } else if (cls.mode === 'project_wallet') {
    cleanRes = projectWalletResponse(resBody, { canaryContext });
  } else if (cls.mode === 'project_notify') {
    cleanRes = projectNotifyBatch(cls.procedures, resBody);
  } else if (cls.mode === 'project_copy' || cls.mode === 'project_stars') {
    cleanRes = cls.mode === 'project_copy' ? projectNoCopy(resBody) : projectStars(cls.procedures, resBody);
    if (!cleanRes) return { mode: 'meta_only', reason: 'not_allowlisted', record: true, url, reqBody: undefined, resBody: undefined };
  } else if (cls.mode === 'together') {
    cleanRes = scrubTogetherResponse(rawUrl, resBody, { salt, sessionId, nowMs, canaryContext });
  } else if (cls.mode === 'allow') {
    cleanRes = resBody === undefined ? undefined : scrubDeep(resBody, { canaryContext });
  }
  const canKeepReq = cls.allowReqBody === true && String(method ?? '').toUpperCase() === 'POST';
  const cleanReq = canKeepReq && reqBody !== undefined ? scrubDeep(reqBody, { canaryContext }) : undefined;
  return { mode: cls.mode, record: true, url, reqBody: cleanReq, resBody: cleanRes };
}

/**
 * Scrub a single client tape event according to its event kind.
 */
export function scrubEvent(ev, opts = {}) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return null;
  if (ev.kind === 'http.headers') {
    const delay = ev.headers?.['retry-after'];
    const headers = typeof delay === 'string' && /^[0-9]{1,5}$/.test(delay) ? { 'retry-after': delay } : undefined;
    ev = { ...ev, headers };
  }
  if (ev.type === 'storage' || ev.kind === 'storage.seed') {
    const entry = scrubStorageEntry(ev.area, ev.key, ev.value, opts);
    if (!entry) return null;
    return {
      ...(ev.type !== undefined ? { type: ev.type } : {}),
      ...(ev.kind !== undefined ? { kind: ev.kind } : {}),
      ...(typeof ev.seq === 'number' ? { seq: ev.seq } : {}),
      ...(typeof ev.tMs === 'number' ? { tMs: ev.tMs } : {}),
      ...(typeof ev.ts === 'number' ? { ts: ev.ts } : {}),
      ...entry,
    };
  }
  if (ev.type === 'input' || ev.kind === 'ui.input') {
    return scrubInputEvent(ev, opts);
  }
  const scrubbed = scrubDeep(ev, opts);
  if (typeof ev.route === 'string') scrubbed.route = scrubRoute(ev.route, opts);
  if (typeof ev.url === 'string') scrubbed.url = scrubRoute(ev.url, opts);
  if (typeof ev.href === 'string') scrubbed.href = scrubRoute(ev.href, opts);
  if (typeof ev.path === 'string') scrubbed.path = scrubRoute(ev.path, opts);
  return scrubbed;
}

function stripAllowedBodyRefs(text, allowedBodyRefs) {
  if (!allowedBodyRefs) return text;
  const refs = Array.isArray(allowedBodyRefs) ? allowedBodyRefs : [...allowedBodyRefs];
  return text.replace(/"(?:bodyRef|reqBodyRef)"\s*:\s*"([0-9a-fA-F]{64})"/g, (pair, ref) =>
    refs.includes(ref) ? '"bodyRef":"<REF>"' : pair,
  );
}

/**
 * Runtime leak canary: inspects serialized text for any secret pattern or viewer-identifying literal.
 * Returns deduplicated leak category names ONLY — never returns any secret value.
 */
export function findSecretLeaks(serializedText, context = {}) {
  const raw = typeof serializedText === 'string' ? serializedText : JSON.stringify(serializedText ?? '');
  const text = stripAllowedBodyRefs(raw, context?.allowedBodyRefs);
  const categories = new Set();

  if (PEM_KEY_RE.test(text)) categories.add('pem_private_key');
  PEM_KEY_RE.lastIndex = 0;

  if (OTPAUTH_URI_RE.test(text)) categories.add('otpauth_uri');
  OTPAUTH_URI_RE.lastIndex = 0;

  if (JWT_RE.test(text)) categories.add('jwt');
  JWT_RE.lastIndex = 0;

  if (BEARER_BASIC_RE.test(text)) categories.add('bearer_or_basic_auth');
  BEARER_BASIC_RE.lastIndex = 0;

  if (SESSION_COOKIE_KV_RE.test(text)) categories.add('session_cookie');
  SESSION_COOKIE_KV_RE.lastIndex = 0;

  if (PREFIXED_KEY_RE.test(text)) categories.add('prefixed_api_key');
  PREFIXED_KEY_RE.lastIndex = 0;

  if (
    (text.includes('@') && EMAIL_PLAIN_RE.test(text)) ||
    ((text.includes('%40') || text.includes('%2540')) && EMAIL_ENCODED_RE.test(text))
  )
    categories.add('email');
  EMAIL_PLAIN_RE.lastIndex = 0;
  EMAIL_ENCODED_RE.lastIndex = 0;

  if (HEX_64_RE.test(text)) categories.add('hex_64_secret');
  HEX_64_RE.lastIndex = 0;

  RECOVERY_GROUP_RE.lastIndex = 0;
  let m;
  while ((m = RECOVERY_GROUP_RE.exec(text)) !== null) {
    if (isRecoveryCodeMatch(m[1])) {
      categories.add('recovery_code');
      break;
    }
  }
  RECOVERY_GROUP_RE.lastIndex = 0;

  BIP39_CANDIDATE_RE.lastIndex = 0;
  while ((m = BIP39_CANDIDATE_RE.exec(text)) !== null) {
    if (isRecoveryPhraseMatch(m[1])) {
      categories.add('recovery_phrase');
      break;
    }
  }
  BIP39_CANDIDATE_RE.lastIndex = 0;

  if (NUMERIC_CODE_KV_RE.test(text) || NUMERIC_CODE_PROSE_RE.test(text)) {
    categories.add('numeric_auth_code');
  }
  NUMERIC_CODE_KV_RE.lastIndex = 0;
  NUMERIC_CODE_PROSE_RE.lastIndex = 0;

  SENSITIVE_QUERY_RE.lastIndex = 0;
  while ((m = SENSITIVE_QUERY_RE.exec(text)) !== null) {
    const val = m[3];
    if (val && val !== REDACTED && val !== '%5BREDACTED%5D') {
      categories.add('sensitive_query_param');
      break;
    }
  }
  SENSITIVE_QUERY_RE.lastIndex = 0;

  const allowedSessionId = typeof context?.allowedSessionId === 'string' ? context.allowedSessionId : null;
  const keys = new Map();
  JSON_STRING_PAIR_RE.lastIndex = 0;
  while ((m = JSON_STRING_PAIR_RE.exec(text)) !== null) {
    const [, key, val] = m;
    if (!val || val === REDACTED) continue;
    if (key === 'sessionId' && allowedSessionId !== null && val === allowedSessionId) continue;
    if (sensitiveKeyIn(key, keys)) {
      categories.add('sensitive_field_value');
      break;
    }
  }
  JSON_STRING_PAIR_RE.lastIndex = 0;

  if (context && typeof context === 'object') {
    const lower = text.toLowerCase();
    const rawEmail =
      typeof context.viewerEmail === 'string' && context.viewerEmail.trim()
        ? context.viewerEmail.trim()
        : typeof context.accessEmail === 'string' && context.accessEmail.trim()
          ? context.accessEmail.trim()
          : '';
    if (rawEmail) {
      const e = rawEmail.toLowerCase();
      if (lower.includes(e) || lower.includes(e.replace(/@/g, '%40')) || lower.includes(encodeURIComponent(e).toLowerCase())) {
        categories.add('viewer_email');
      }
    }
    if (typeof context.viewerToken === 'string' && context.viewerToken.trim()) {
      const slug = context.viewerToken.trim().toLowerCase();
      if (lower.includes(slug) || lower.includes(encodeURIComponent(slug).toLowerCase())) {
        categories.add('viewer_token');
      }
    }
    const addrList = [
      ...(Array.isArray(context.testAddresses) ? context.testAddresses : []),
      ...(Array.isArray(context.testEmails) ? context.testEmails : []),
    ];
    for (const addr of addrList) {
      if (typeof addr !== 'string' || !addr.trim()) continue;
      const a = addr.trim().toLowerCase();
      if (lower.includes(a) || lower.includes(a.replace(/@/g, '%40')) || lower.includes(encodeURIComponent(a).toLowerCase())) {
        categories.add('test_address');
        break;
      }
    }
  }

  return [...categories];
}

export function assertZeroLeaks(serializedText, context = {}) {
  const categories = findSecretLeaks(serializedText, context);
  if (categories.length > 0) {
    const err = new Error(`rewind secret leak detected: ${categories.join(', ')}`);
    err.code = 'REWIND_SECRET_LEAK';
    err.categories = categories;
    throw err;
  }
  return true;
}
