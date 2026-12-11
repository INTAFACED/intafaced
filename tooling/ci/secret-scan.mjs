#!/usr/bin/env node
/**
 * SECRET SCAN — no credential-shaped literal in a tracked file.
 *
 * WHY THIS RULE EXISTS, in the words of what actually happened here.
 *
 * The vendored Java platform arrived with ~40 credentials sitting in tracked
 * `application.properties` files: Redis passwords, an SMTP password, cloud
 * access key pairs, SMS gateway passwords, captcha private keys, MongoDB URIs
 * with embedded credentials, block-explorer API keys, a signing-key password.
 *
 * One of them was not decoration. `security.user.password` guarded the Spring
 * Boot actuator on a service whose port is published to 0.0.0.0. Anyone holding
 * a copy of this repository could authenticate to `/uc/monitor/heapdump` and
 * download the entire process heap — every secret in memory, every in-flight
 * user record. That was proven against the running fleet, not theorised.
 *
 * The lesson is not "be careful with secrets". It is that a committed credential
 * is invisible: it reviews as a config line, it survives every rebrand, and the
 * day it becomes reachable nobody re-reads the file. So the check is mechanical.
 *
 * WHAT IT ENFORCES
 *
 * For every assignment whose KEY looks like a credential (password, secret,
 * token, api key, access key, private key), the VALUE must be one of:
 *
 *   1. An environment placeholder — `${VAR}`. The service reads it from the
 *      environment and, because there is no `:-default`, refuses to start
 *      without it. This is the outcome we want.
 *   2. Empty. Nothing to leak.
 *   3. An obvious, self-declaring placeholder (see PLACEHOLDER_VALUES). It has
 *      to announce itself; "hunter2" does not count.
 *
 * Anything else fails. It also flags URLs carrying inline `user:password@`
 * credentials, which the key-name check alone would miss — `spring.data.mongodb.uri`
 * is not a credential-shaped key but it carried one.
 *
 * DELIBERATELY NOT A HIGH-ENTROPY SCANNER. Entropy heuristics fire on minified
 * bundles, lockfile hashes, git SHAs and base64 images, and a gate that cries
 * wolf is a gate people learn to bypass with --no-verify. This checks a narrow
 * thing exactly.
 *
 * ── 2026-08-03: SOURCE FILES ARE NOW SCANNED TOO ────────────────────────────
 *
 * The paragraph above used to say a secret in a `.java`/`.ts` file was "a
 * different, rarer problem". That was wrong, and the A1.4 audit
 * (2026-07-30, in git history; kept facts in docs/SECRET-ROTATION-READINESS.md §1.5) only looked like it swept
 * the vendored tree because it swept `.properties`. Reading source found a
 * live third-party captcha key pair hard-coded in a controller of a PUBLISHED,
 * RUNNING jar, and a node credential inside a URL in a test's `main()`. Neither
 * was visible to any gate.
 *
 * Source is scanned, but NOT with the config rules — running the key/value
 * check over ~1,800 source files is the "cries wolf" failure this file's own
 * comments warn about. Source gets three narrow checks instead:
 *
 *   1. `inline-url-credential` — a `scheme://user:pass@host` literal. Runs on
 *      EVERYTHING including test files: a test that embeds a credentialled URL
 *      is pointing at a real host, which is precisely the shape of the ACT and
 *      Mongo findings. Measured across the tree: 2 hits, both genuine.
 *   2. `source-credential-literal` — a credential-NAMED identifier declared
 *      equal to a string literal. Skipped in test files, where such a constant
 *      is a fixture by construction (`const SECRET = 'a-mount-test-secret'`);
 *      scanning them costs one false positive per test file and teaches
 *      nothing. Measured: 33 hits with tests, 4 without, all 4 genuine.
 *   3. `wallet-signing-literal` — under `01_wallet_rpc` only, a string literal
 *      passed positionally into a `sendFrom`/`transfer`/`withdraw` call. No
 *      identifier and no URL to key off; the tell is that a signing call is
 *      being handed a constant. Measured in that tree: 1 hit, genuine.
 *
 * ── THE KNOWN-DISCLOSED REGISTER ────────────────────────────────────────────
 *
 * Widening a gate over a vendored tree you cannot compile means finding things
 * whose FIX is an owner decision, not a code edit. Two bad answers exist:
 * exempt the path (hides it forever) or fail the build (the gate gets deleted
 * within a week). So registered findings are printed loudly on every single run
 * with their rotation-doc reference, and do not fail. Anything NOT registered
 * fails.
 *
 * The register cannot rot: an entry whose file/line no longer produces the
 * violation it claims is itself a FAILURE. You cannot park a finding here and
 * let the code move out from under it.
 *
 * Exit 0 = no unregistered credential-shaped literal is tracked, and every
 * register entry still describes a real finding. Exit 1 = one landed, or the
 * register is stale.
 */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, extname } from 'node:path';

const ROOT = process.cwd();

const SCANNED_EXTENSIONS = new Set(['.properties', '.yml', '.yaml', '.env', '.conf', '.cfg', '.ini', '.toml', '.json']);

const SCANNED_BASENAMES = new Set(['.env.example', 'Dockerfile', 'docker-compose.yml', 'docker-compose.yaml']);

const SCANNED_SOURCE_EXTENSIONS = new Set([
  '.java',
  '.kt',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.vue',
  '.go',
  '.py',
  '.rb',
  '.sh',
  '.bash',
  '.xml',
  '.gradle',
]);

const TEST_FILE = /(\.|-)(test|spec)\.[a-z]+$|(^|[\\/])(__tests__|__mocks__)[\\/]|(^|[\\/])src[\\/]test[\\/]|Test\.java$|Tests\.java$/;

const EXEMPT_PATHS = [
  { pattern: /(^|[\\/])node_modules[\\/]/, reason: 'third-party dependencies, not our tracked config' },
  { pattern: /(^|[\\/])(dist|build|coverage|\.turbo|\.next)[\\/]/, reason: 'build output' },
  {
    pattern: /(^|[\\/])(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/,
    reason: 'dependency lockfiles — integrity hashes and registry URLs, not credentials',
  },
  {
    pattern: /(^|[\\/])i18n[\\/]|(^|[\\/])(messages|ValidationMessages)_[a-z]{2}_[A-Z]{2}\.properties$/,
    reason:
      'i18n message bundles. Keys like `member.password.error` are UI strings whose VALUE is prose ("Password is incorrect"), not a credential. Scanning them produces one false positive per translated string per language, which is how a gate gets switched off.',
  },
];

const PLACEHOLDER_VALUES = [
  /^\s*$/,
  /^\$\{[^}]+\}$/,
  /^\$\{[^}]+:\?[\s\S]*\}$/,
  /^\$\{[^}]+:-[^}]*\}$/,
  /^\$\{\{\s*(?:secrets|vars)\.[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/,
  /^\$\{\{\s*(?:(?:secrets|vars)\.[A-Za-z_][A-Za-z0-9_]*|steps\.[A-Za-z_][A-Za-z0-9_-]*\.outputs\.[A-Za-z_][A-Za-z0-9_-]*)(?:\s*\|\|\s*(?:(?:secrets|vars)\.[A-Za-z_][A-Za-z0-9_]*|steps\.[A-Za-z_][A-Za-z0-9_-]*\.outputs\.[A-Za-z_][A-Za-z0-9_-]*))*\s*\}\}$/,
  /^[a-z0-9_-]*dev[_-]?only[a-z0-9_-]*$/i,
  /^(changeme|change_me|placeholder|example|sample|dummy|redacted|removed|none|null|todo|tbd|xxx+|x{3,})$/i,
  /placeholder/i,
  /^dev-only-/i,
  /^your[_-]/i,
  /^<.*>$/,
  /^\*+$/,
  /^(?:pw|pwd|pass|passwd|password|passphrase|secret|creds?|credential|user|username|host|hostname|token|key)$/i,
  /^.{1,2}$/,
  /^[&*][A-Za-z0-9_.-]+$/,
];

const SECRET_KEY =
  /(?:^|[._-])(?:pass(?:word|wd|phrase)?|secret|token|credential|mnemonic|seed(?:[._-]?phrase)?|key|api[._-]?key|access[._-]?key|secret[._-]?key|private[._-]?key|auth[._-]?token)s?(?:[._-](?:live|test|prod|production|staging|dev|development|sandbox|local|new|old|primary|secondary|v\d+|\d+))*$/i;

const INLINE_URL_CREDENTIAL = /\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@]+):([^\s@/]+)@/gi;

const NOT_ACTUALLY_SECRET = [
  /(?:^|[._-])(?:keys?[._-]to[._-]sanitize)$/i,
  /^persist-credentials$/i,
  /(?:^|[._-])(?:idempotency|business|dedupe|dedup|cache|routing|partition|sort|primary|foreign|unique|composite|index|object|storage|bucket|record|map|lookup|translation|i18n|locale|licence|license|shortcut|hot)[._-]keys?$/i,
  /(?:^|[._-])(?:public|pub|verification|verify)[._-]keys?$/i,
  /(?:^|[._-])(?:random|rng|fixture|data|market|demo|test)[._-]seeds?$/i,
  /(?:^|[._-])(?:password)[._-](?:null|length|required|invalid|mismatch|hint|label|placeholder)$/i,
  /^sms\.internationalPassword$/i,
  /(?:^|[._-])URI?L?(?:[._-]|$)/i,
];

const SOURCE_DECLARATION =
  /(?:^|[\s;{(,])(?:(?:private|public|protected|static|final|const|let|var|readonly|String|string|val|export)\s+)+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::\s*[A-Za-z<>[\]|\s]+?)?=\s*(["'`])([^"'`\n]*)\2/g;

const SECRET_IDENTIFIER =
  /(?:^|[._$-])(?:pass(?:word|wd|phrase)|secret|secretkey|privatekey|apikey|api_key|accesskey|access_key|credential|authtoken|auth_token|apitoken|api_token)s?$|^(?:secret|password|passphrase|privatekey|private_key|apikey|api_key|accesskey|access_key|apitoken|api_token|authtoken|auth_token)[a-z0-9_$]*$/i;

const MIN_SOURCE_LITERAL_LENGTH = 8;

const WALLET_SIGNING_TREE = /(^|[\\/])01_wallet_rpc[\\/]/;
const WALLET_SIGNING_LITERAL = /\b(?:sendFrom|sendTo|sendRaw|sendTransaction|transfer|withdraw)[A-Za-z]*\s*\(\s*(["'])([^"'\n]{8,})\1/g;

const SECRET_BY_CONVENTION = [
  {
    key: /^coin\.withdraw-wallet$/i,
    allow: /^UTC--/i,
    reason:
      'in the ETH family this is a keystore filename, but in `ect` the same key holds the raw signing seed that `sendFrom` POSTs as `secret` over plain HTTP',
  },
];

const KNOWN_DISCLOSED = [
];

const registerKey = (v) => `${v.file.replace(/\\/g, '/')}:${v.line}:${v.check}`;
const REGISTER_DISABLED = process.env.SECRET_SCAN_NO_REGISTER === '1';
const REGISTERED = REGISTER_DISABLED ? [] : KNOWN_DISCLOSED;
const REGISTER = new Map(REGISTERED.map((e) => [registerKey(e), e]));

function tracked() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

function isScanned(rel) {
  const base = rel.split(/[\\/]/).pop();
  if (SCANNED_BASENAMES.has(base)) return true;
  if (base.startsWith('.env')) return true;
  return SCANNED_EXTENSIONS.has(extname(base).toLowerCase());
}

function isScannedSource(rel) {
  const base = rel.split(/[\\/]/).pop();
  return SCANNED_SOURCE_EXTENSIONS.has(extname(base).toLowerCase());
}

function exemptReason(rel) {
  for (const { pattern, reason } of EXEMPT_PATHS) if (pattern.test(rel)) return reason;
  return null;
}

const TRACKED_FILES = new Set(tracked());

const isPlaceholder = (value) => PLACEHOLDER_VALUES.some((p) => p.test(value.trim()));

const RECORD_SCHEMA = /^packages\/contracts\/procedures\/svc-[a-z0-9-]+\.schema\.json$/;
const RECORD_ADDRESS_FIELDS = new Set(['token', 'key']);
const REFUSAL_CODE_KEY = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+)+$/;
const EVM_ADDRESS_VALUE = /^0x[0-9a-fA-F]{40}$/;
const SETTING_NAME_VALUE = /^(?=.{1,24}$)[a-z]+(?:_[a-z]+)*$/;
const NIL_UUID_VALUE = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const EMPTY_BUSINESS_KEY_VALUE = /^(?=[a-z._-]{1,24}:)[a-z]+(?:[._-][a-z]+)*:([0-9a-f])\1{7,63}$/;
const TRPC_STATUS_WORDS = new Set([
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'METHOD_NOT_SUPPORTED',
  'TIMEOUT',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'PAYLOAD_TOO_LARGE',
  'UNPROCESSABLE_CONTENT',
  'TOO_MANY_REQUESTS',
  'CLIENT_CLOSED_REQUEST',
  'INTERNAL_SERVER_ERROR',
  'NOT_IMPLEMENTED',
  'BAD_GATEWAY',
  'SERVICE_UNAVAILABLE',
  'GATEWAY_TIMEOUT',
]);
const jsonText = (text) => text.trim().replace(/^"|",?$|"$/g, '');
const isRecordSchemaPublic = (rel, key, value) => {
  if (!RECORD_SCHEMA.test(rel)) return false;
  const name = jsonText(key);
  const v = jsonText(value);
  return (
    (RECORD_ADDRESS_FIELDS.has(name) && EVM_ADDRESS_VALUE.test(v)) ||
    (name === 'token' && NIL_UUID_VALUE.test(v)) ||
    (name === 'key' && (SETTING_NAME_VALUE.test(v) || EMPTY_BUSINESS_KEY_VALUE.test(v))) ||
    (REFUSAL_CODE_KEY.test(name) && TRPC_STATUS_WORDS.has(v))
  );
};

const ATTRIBUTE_NAME_VALUE = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const isAttributeNameField = (key, value) => key === 'key' && ATTRIBUTE_NAME_VALUE.test(value.trim());

const CACHE_KEY_RUNNER = String.raw`\$\{\{\s*runner\.(?:os|arch)\s*\}\}`;
const CACHE_KEY_HASH = String.raw`\$\{\{\s*hashFiles\(([^)]*)\)\s*\}\}`;
const CACHE_KEY_SHA = String.raw`\$\{\{\s*github\.sha\s*\}\}`;
const CACHE_KEY_ID = String.raw`(?:${CACHE_KEY_HASH}|${CACHE_KEY_SHA})`;
const CACHE_KEY_VALUE = new RegExp(
  String.raw`^[a-z]+(?:-[a-z]+)*(?:-${CACHE_KEY_RUNNER})*-${CACHE_KEY_ID}(?:-(?:${CACHE_KEY_RUNNER}|${CACHE_KEY_ID}))*$`,
);
const CACHE_RESTORE_PREFIX = new RegExp(String.raw`^[a-z]+(?:-[a-z]+)*(?:-${CACHE_KEY_RUNNER})*-$`);
const isCacheKeyField = (rel, key, value) => {
  if (!rel.startsWith('.github/')) return false;
  if (key === 'restore-keys') return CACHE_RESTORE_PREFIX.test(value.trim());
  if (key !== 'key' || !CACHE_KEY_VALUE.test(value.trim())) return false;
  const args = [...value.matchAll(new RegExp(CACHE_KEY_HASH, 'g'))].flatMap((m) => m[1].split(','));
  return args.every((arg) => {
    const path = /^\s*'([^']+)'\s*$/.exec(arg)?.[1];
    return path !== undefined && TRACKED_FILES.has(path);
  });
};

const isMatchedDevPair = (user, password) => user.toLowerCase() === password.toLowerCase();

/**
 * A config value that is a list of relative FILE PATHS under a key literally
 * named `tokens`: `"tokens": ["src/app/globals.css", "../ui/tokens.css"]`.
 *
 * `apps/admin/.21st/design.json` (the 21st design-context file) names its
 * design-token SOURCES under a key called `tokens`. The key reads as a
 * credential; the value is where the design tokens are defined. Three things
 * must ALL hold, so the carve-out cannot hide a credential:
 *   · the key is exactly `tokens` (`"password": ["p@ss/x.k9"]` and
 *     `api_key: ["x/y.abc"]` are still findings);
 *   · every element is a quoted string that contains a `/` AND ends in a file
 *     extension, so a list holding one real secret (`["MUTANT-..."]`,
 *     `["hunter2"]`, a base64 blob) is still a finding;
 *   · no element contains `:` or `@`, so a URL with credentials in it
 *     (`https://user:pw@host/a.json`) is still a finding.
 * A scalar is never matched.
 * @param {string} key the assignment key, unquoted
 * @param {string} rawValue the text after the `:` / `=`, trailing comma allowed
 */
const FILE_PATH_ELEMENT = String.raw`"[^"\s:@]*\/[^"\s:@]*\.[A-Za-z0-9]{1,8}"`;
const FILE_PATH_LIST = new RegExp(String.raw`^\[\s*${FILE_PATH_ELEMENT}(?:\s*,\s*${FILE_PATH_ELEMENT})*\s*\]\s*,?$`);
const isFilePathList = (key, rawValue) => /^tokens$/i.test(key) && FILE_PATH_LIST.test(rawValue.trim());

/**
 * A venue's spot pair naming its two tokens by index under a key literally named `tokens`: `"tokens": [1, 0]`, as the
 * Hyperliquid test network's `spotMeta` answers it (packages/venue-hyperliquid recordings/). Both must hold: the key is
 * exactly `tokens`, and the value is a list of exactly two whole numbers of at most five digits. A string, one number,
 * a longer number or a longer list is still a finding.
 * @param {string} key the assignment key, unquoted
 * @param {string} rawValue the text after the `:` / `=`, trailing comma allowed
 */
const isTokenIndexPair = (key, rawValue) => /^tokens$/i.test(key) && /^\[\s*\d{1,5}\s*,\s*\d{1,5}\s*\]\s*,?$/.test(rawValue.trim());

/**
 * A source constant that holds the NAME of an environment variable, or a URL
 * route, not a credential.
 *
 *   public static final String SECRET_ENV = "INTERNAL_SERVICE_SECRET";   // the env var's name
 *   export const API_KEY_OWNERSHIP_PATH = '/internal/api-keys';           // an HTTP route
 *
 * Both identifiers START with a credential word, so the identifier rule fires.
 * Both are told apart by BOTH halves matching, never by the value alone:
 *   · the identifier ENDS in `_ENV`/`_ENV_NAME`/`_ENV_VAR` and the value is an
 *     UPPER_SNAKE_CASE name made of LETTERS ONLY with at least one underscore
 *     (no digits: `PROD_ADMIN_PW_2026_XK9Q` is a password, not a name); or
 *   · the identifier ENDS in `_PATH`/`_ROUTE`/`_ENDPOINT`/`_URL`/`_URI` and the
 *     value is a route: `/`-rooted segments that are lowercase words (hyphens
 *     allowed), `v1`-style versions, `{param}` or `:param`. Upper-case letters,
 *     digits inside a word, `_`, `.` and `~` are not route segments, so
 *     `/MUTANT-...`, `/services/T0AAAA/B0BBBB/<token>` and `/v1/sk_live_...`
 *     are still findings.
 * `SECRET_ENV = "hunter2xyz"` and `API_KEY_PATH = "Zm9vYmFy"` are still findings.
 * @param {string} normalisedName identifier after camelCase to snake_case
 * @param {string} value
 */
const ENV_NAME_VALUE = /^[A-Z]+(?:_[A-Z]+)+$/;
const ROUTE_VALUE = /^(?:\/(?:[a-z]+(?:-[a-z]+)*|v\d+|\{[A-Za-z]+\}|:[A-Za-z]+))+\/?$/;
const isPointerNotSecret = (normalisedName, value) => {
  const v = value.trim();
  if (/(?:^|_)ENV(?:_NAME|_VAR)?$/i.test(normalisedName) && ENV_NAME_VALUE.test(v)) return true;
  if (/_(?:PATH|ROUTE|ENDPOINT|URL|URI)$/i.test(normalisedName) && ROUTE_VALUE.test(v)) return true;
  return false;
};

const violations = [];
let filesScanned = 0;
let sourceFilesScanned = 0;
let assignmentsChecked = 0;

for (const rel of TRACKED_FILES) {
  const isConfig = isScanned(rel);
  const isSource = !isConfig && isScannedSource(rel);
  if (!isConfig && !isSource) continue;
  if (exemptReason(rel)) continue;

  const abs = join(ROOT, rel);
  if (!existsSync(abs)) continue;

  let content;
  try {
    content = readFileSync(abs, 'utf8');
  } catch {
    continue;
  }
  if (content.includes('\u0000')) continue;

  if (isConfig) filesScanned++;
  else sourceFilesScanned++;
  const isTest = TEST_FILE.test(rel);
  const inWalletTree = WALLET_SIGNING_TREE.test(rel);
  const isShell = /\.(?:sh|bash)$/i.test(rel);
  const lines = content.split(/\r?\n/);

  const declaredUsernames = new Set(
    lines
      .map((l) => /^[-\s]*["']?([A-Za-z0-9_.\-[\]]*(?:user|username|user_name))["']?\s*[:=]\s*(.+?)\s*$/i.exec(l.trim()))
      .filter(Boolean)
      .map((m) => m[2].replace(/^['"]|['"]$/g, '').toLowerCase()),
  );

  lines.forEach((line, i) => {
    const lineNo = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;

    const declLine = isConfig || isShell ? trimmed.replace(/^(?:ENV|ARG|export|declare\s+-x|set\s+-x)\s+/i, '') : null;
    const assignment = declLine === null ? null : /^[-\s]*["']?([A-Za-z0-9_.\-[\]]+)["']?\s*[:=]\s*(.*)$/.exec(declLine);
    if (assignment) {
      const [, key, rawValue] = assignment;
      const value = rawValue.replace(/\s+#.*$/, '').replace(/^['"]|['"]$/g, '');

      for (const conv of SECRET_BY_CONVENTION) {
        if (!conv.key.test(key)) continue;
        assignmentsChecked++;
        if (isPlaceholder(value) || conv.allow.test(value.trim())) continue;
        violations.push({
          check: 'secret-by-convention',
          file: rel,
          line: lineNo,
          key,
          reason: `\`${key}\` is assigned a literal value, and ${conv.reason}`,
          detail:
            'Move it to the environment with NO default — `${VAR}` — so the service refuses to start rather than signing with a published seed.',
        });
      }

      if (
        SECRET_KEY.test(key) &&
        !NOT_ACTUALLY_SECRET.some((p) => p.test(key)) &&
        !isAttributeNameField(key, value) &&
        !isCacheKeyField(rel, key, value)
      ) {
        assignmentsChecked++;
        if (declaredUsernames.has(value.toLowerCase()) && value.trim() !== '') {
        } else if (
          !isPlaceholder(value) &&
          !isRecordSchemaPublic(rel, key, value) &&
          !isFilePathList(key, rawValue) &&
          !isTokenIndexPair(key, rawValue)
        ) {
          violations.push({
            check: 'committed-credential',
            file: rel,
            line: lineNo,
            key,
            reason: `\`${key}\` is assigned a literal value`,
            detail:
              'Move it to the environment with NO default — `${VAR}` — so the service refuses to start rather than booting on a stale credential.',
          });
        } else if (/^\$\{[^}]+:-(.+)\}$/.test(value)) {
          const fallback = /^\$\{[^}]+:-(.+)\}$/.exec(value)[1];
          if (!isPlaceholder(fallback)) {
            violations.push({
              check: 'credential-default',
              file: rel,
              line: lineNo,
              key,
              reason: `\`${key}\` falls back to a non-placeholder default`,
              detail: 'A default on a credential means the service boots insecurely instead of failing loudly. Drop the `:-fallback`.',
            });
          }
        }
      }
    }

    INLINE_URL_CREDENTIAL.lastIndex = 0;
    let m;
    while ((m = INLINE_URL_CREDENTIAL.exec(trimmed)) !== null) {
      const [, user, password] = m;
      if (isPlaceholder(password) || password.includes('${')) continue;
      if (isMatchedDevPair(user, password)) continue;
      assignmentsChecked++;
      violations.push({
        check: 'inline-url-credential',
        file: rel,
        line: lineNo,
        key: '(URL)',
        reason: 'a URL on this line embeds `user:password@host`',
        detail:
          'Put the whole URL in the environment with no default. A credential hidden inside a connection string is still a committed credential.',
      });
    }

    if (!isSource) return;

    if (!isTest) {
      SOURCE_DECLARATION.lastIndex = 0;
      let d;
      while ((d = SOURCE_DECLARATION.exec(line)) !== null) {
        const [, name, , value] = d;
        const normalised = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
        if (!SECRET_IDENTIFIER.test(normalised) && !SECRET_IDENTIFIER.test(name)) continue;
        if (value.trim().length < MIN_SOURCE_LITERAL_LENGTH) continue;
        if (isPlaceholder(value)) continue;
        if (isPointerNotSecret(normalised, value)) continue;
        assignmentsChecked++;
        violations.push({
          check: 'source-credential-literal',
          file: rel,
          line: lineNo,
          key: name,
          reason: `\`${name}\` is declared equal to a string literal`,
          detail:
            'A credential in source is a credential in every build artefact that ever shipped. Inject it — @Value/${VAR}/env — with no default, so an unset value stops the service instead of shipping the published one.',
        });
      }
    }

    if (inWalletTree) {
      WALLET_SIGNING_LITERAL.lastIndex = 0;
      let w;
      while ((w = WALLET_SIGNING_LITERAL.exec(line)) !== null) {
        const value = w[2];
        if (isPlaceholder(value)) continue;
        assignmentsChecked++;
        violations.push({
          check: 'wallet-signing-literal',
          file: rel,
          line: lineNo,
          key: '(positional argument)',
          reason: 'a string literal is passed into a call that moves value',
          detail:
            'A signing call handed a constant is a signing key in the repository, whatever the argument is named. Take it from args or the environment, or delete the harness.',
        });
      }
    }
  });
}

const disclosed = [];
const unregistered = [];
const seenRegisterKeys = new Set();

for (const v of violations) {
  const k = registerKey(v);
  const entry = REGISTER.get(k);
  if (entry) {
    seenRegisterKeys.add(k);
    disclosed.push({ ...v, entry });
  } else {
    unregistered.push(v);
  }
}

const staleRegisterEntries = REGISTERED.filter((e) => !seenRegisterKeys.has(registerKey(e)));

const ROTATION_DOC = 'docs/SECRET-ROTATION-READINESS.md';

if (disclosed.length > 0) {
  console.log(`\n⚠ KNOWN DISCLOSED — ${disclosed.length} finding(s) awaiting owner rotation, not failing the build`);
  console.log(`  Owner action list: ${ROTATION_DOC}\n`);
  for (const v of disclosed) {
    console.log(`  [${v.check}] ${v.file}:${v.line}  → ${v.entry.action}`);
  }
  console.log('');
}

if (staleRegisterEntries.length > 0) {
  console.error(`\n✖ SECRET SCAN FAILED — ${staleRegisterEntries.length} stale KNOWN_DISCLOSED entr(ies)\n`);
  for (const e of staleRegisterEntries) {
    console.error(`  [${e.check}] ${e.file}:${e.line}`);
    console.error(`    → registered as ${e.action}, but no such finding exists there any more\n`);
  }
  console.error('  Either the finding was fixed — in which case delete the entry and say so in');
  console.error(`  ${ROTATION_DOC} — or the code moved and the`);
  console.error('  register is now pointing at the wrong line, which is worse than not having one.\n');
  process.exit(1);
}

if (unregistered.length > 0) {
  console.error(`\n✖ SECRET SCAN FAILED — ${unregistered.length} credential-shaped literal(s) in tracked files\n`);
  for (const v of unregistered) {
    console.error(`  [${v.check}] ${v.file}:${v.line}`);
    console.error(`    → ${v.reason}`);
    console.error(`      ${v.detail}\n`);
  }
  console.error('  A committed credential is invisible in review and permanent in history.');
  console.error(
    '  If a value here is genuinely not a secret, make it say so (see PLACEHOLDER_VALUES\n  in tooling/ci/secret-scan.mjs) rather than widening the rule.\n',
  );
  console.error('  If it IS a secret and the fix is an owner rotation rather than an edit, it goes');
  console.error(`  in KNOWN_DISCLOSED with an action id from ${ROTATION_DOC} —\n  never in EXEMPT_PATHS.\n`);
  process.exit(1);
}

console.log(
  `✓ secret-scan clean — ${assignmentsChecked} credential-shaped assignment(s) across ` +
    `${filesScanned} tracked config file(s) and ${sourceFilesScanned} source file(s)` +
    (disclosed.length > 0 ? `, ${disclosed.length} known-disclosed awaiting rotation` : ''),
);
