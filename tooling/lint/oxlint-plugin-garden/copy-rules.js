const repoPath = (context) => {
  const file = String(context.filename ?? context.getFilename())
    .split('\\')
    .join('/');
  const i = file.lastIndexOf('/apps/');
  return i >= 0 ? file.slice(i + 1) : null;
};
const CUSTOMER = 'apps/customer/src/';
const TEST_TS = /\.test\.tsx?$/u;

function codeLines(sourceCode) {
  let text = sourceCode.text;
  for (const c of sourceCode.getAllComments()) {
    const [from, to] = c.range;
    text = text.slice(0, from) + text.slice(from, to).replace(/[^\n]/gu, ' ') + text.slice(to);
  }
  return text.split('\n');
}

const TRADE_LANE = [
  'apps/customer/src/features/trade/screen/',
  'apps/customer/src/features/trade/',
  'apps/admin/src/components/trade-ops/',
  'apps/admin/src/lib/trade-ops/',
  'apps/admin/src/app/(console)/trade-ops/',
  'apps/admin/src/app/api/trade-ops/',
];
const TRADE_BANNED = /\byet\b|\bcoming soon\b|\bsoon\b|check back|stay tuned|\b(?:later|future) (?:release|version|update)\b/iu;
const TRADE_FACTS = [['No leaders are listed yet', 'a journey step’s own words: the Copy trading directory lists no leader']];
export function tradePromise(line) {
  const rest = TRADE_FACTS.reduce((text, [phrase]) => text.split(phrase).join(' '.repeat(phrase.length)), line);
  return TRADE_BANNED.exec(rest);
}

const PROMISES = [
  /\b(?:not|isn['’]t|aren['’]t|cannot|can['’]t)\b[^.]{0,60}\byet\b/i,
  /coming soon/i,
  /\bonce it is\b/i,
  /\bfor now\b/i,
  /\bthere (?:is|are) no\b[^.]{0,60}\byet\b/i,
  /\b(?:doesn['’]t|don['’]t|hasn['’]t|haven['’]t|won['’]t)\b[^.]{0,60}\byet\b/i,
  /\b(?:no|none)\b[^.]{0,60}\b(?:connected|service|issuer|partner|provider|available|way|lookup|switched|set up|supported)\b[^.]{0,40}\byet\b/i,
  /\b(?:no|none)\b[^.]{0,60}\b(?:can|could|may|market|exists?)\b[^.]{0,40}\byet\b/i,
  /\bonce\b[^.]{0,40}\b(?:is|are)\s+(?:connected|published|switched on|available|activated)\b/i,
  /\buntil\b[^.]{0,60}\b(?:connected|published|available|activated|activation|configured|supplied)\b/i,
  /\buntil (?:one|then) (?:is|are)\b/i,
  /\b(?:aún|todavía) no (?!tienes?\b|has\b|ha\b|se ha\b|hemos\b|hay (?!ning[úu]n (?:proveedor|socio|emisor)|ninguno|ninguna (?:red|vía)|forma|un |una ))/i,
  /\b(?:aún|todavía) no tiene (?:un|una) (?:servicio|consulta)/i,
  /\bhasta que [^.]{0,40}\b(?:active|conecte|publique|configure)\b/i,
  /\bhasta entonces\b/i,
  /\bhasta que (?:se |lo |la |los |las )?(?:esté|estén|conect|public|activ|configur|abra|proporcion)/i,
  /\bpas encore\b(?!\s+(?:choisi|créé))(?!\s+de (?!service|consultation|\p{L}+er\b))(?!\s+d[’'](?!\p{L}+er\b))/iu,
  /\bune fois (?:que )?(?:la |le |l[’'])?[^.]{0,40}\b(?:connect|activ|configur)/i,
  /\bd[’']ici là\b/i,
  /\btant que\b[^.]{0,60}\b(?:connect|publi|activ|configur|disponible|fournis|nommé)/i,
];
const OTHER_LANES = ['/features/trade/screen/', '/features/trade/', '/features/pay/portal/', '/features/pay/merchant'];
const FACTS = [
  ['Not signed out yet. Reloading would sign you back in.', 'the session is still active; says what a reload does'],
  ['Not chosen yet', 'the customer has not picked a value in this form'],
  ['You have not used an agent yet.', 'an empty list of the customer’s own sessions'],
  ['You do not hold any asset yet', 'an empty balance, with the step to fix it'],
  ['You have not sent us a request yet', 'an empty list of the customer’s own requests'],
  ['You can rate a request once it is resolved or closed.', 'a rule about the request’s status, not a feature'],
  ['Saved, but not confirmed yet.', 'one address has not been confirmed by its owner'],
  ['Not confirmed yet', 'one value has not been confirmed'],
  ['No assets you can spend yet', 'an empty list of assets the customer holds'],
  ['You don’t own any assets yet.', 'an empty portfolio'],
  ['You don’t hold anything yet.', 'an empty balance'],
  ['You haven’t made a request in this browser yet.', 'an empty list of the customer’s own requests'],
  ['Aún no se cerró la sesión.', 'Spanish of the allowed “Not signed out yet” line'],
  ['Vous n’êtes pas encore déconnecté.', 'French of the allowed “Not signed out yet” line'],
  ['Aún no se te ha pagado ningún crédito', 'Spanish: an empty payout list'],
  ['Ne l’enregistrez pas encore une deuxième fois.', 'French of the allowed “Do not save it again yet”'],
  ['Tu n’as pas encore de worker', 'French: an empty worker list'],
  ['Do not save it again yet.', 'an instruction while a duplicate check runs'],
  ["notYet: 'Not yet',", 'the beta’s closing question, “Would you move your trading here?”: a tester’s own answer, not a promise'],
  ['Bot policy: not yet published', 'a journey step’s own words: the owner’s policy has no text, and the page shows it once it has'],
];
const withoutFacts = (line) => FACTS.reduce((rest, [phrase]) => rest.split(phrase).join(' '), line);

export function promiseScope(path) {
  if (!path || !/\.tsx?$/u.test(path) || TEST_TS.test(path)) return null;
  if (TRADE_LANE.some((root) => path.startsWith(root))) return 'trade';
  if (!path.startsWith(CUSTOMER)) return null;
  const rel = path.slice(CUSTOMER.length);
  if (OTHER_LANES.some((lane) => `/${rel}`.includes(lane))) return null;
  if (/copy[^/\\]*\.tsx?$/iu.test(rel) || rel === 'data/refusals.ts' || rel === 'app/feature-registry.ts') return 'catalogue';
  return null;
}

export function cataloguePromises(line) {
  if (/^\s*(\/\/|\/\*|\*)/u.test(line)) return [];
  const rest = withoutFacts(line);
  return PROMISES.flatMap((p) => {
    const m = p.exec(rest);
    return m ? [m[0]] : [];
  });
}

const noPromiseCopy = {
  meta: { type: 'problem', docs: { description: 'Copy says what is true now and what blocks it; it never promises later.' } },
  create(context) {
    const scope = promiseScope(repoPath(context));
    if (!scope) return {};
    return {
      Program() {
        const sc = context.sourceCode;
        if (scope === 'trade') {
          codeLines(sc).forEach((line, i) => {
            const m = tradePromise(line);
            if (m)
              context.report({
                loc: { start: { line: i + 1, column: m.index }, end: { line: i + 1, column: m.index + m[0].length } },
                message: `promise word “${m[0]}” in Trade copy: say what is true now and what blocks it (no "yet", "soon", "check back")`,
              });
          });
          return;
        }
        sc.text.split('\n').forEach((line, i) => {
          const hits = cataloguePromises(line);
          if (hits.length)
            context.report({
              loc: { start: { line: i + 1, column: 0 }, end: { line: i + 1, column: line.length } },
              message: `copy promises a later capability (“${hits.join('”, “')}”): state why it is unavailable now, in the present tense`,
            });
        });
      },
    };
  },
};

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:'"`])\/\/.*$/gmu, '$1');
const CALLS_API = /\.(query|mutate|rest|scopedRest|plain)\s*(<[^>]*>)?\(|\bApiClient\b|\bApiResult\b|shared\/api['"]/u;
const NAMED_AS_API_FILE = /(^|[-./])(schemas?|api)\.tsx?$/u;
const DECLARING = new Set(['object', 'discriminatedUnion']);

export function handSchemaScope(path, text) {
  if (!path || !path.startsWith(CUSTOMER) || !/\.tsx?$/u.test(path) || /\.d\.ts$|\.test\.tsx?$|\.spec\.tsx?$|__fixtures__\//u.test(path))
    return false;
  return NAMED_AS_API_FILE.test(path) || CALLS_API.test(stripComments(text));
}

const declares = (node) =>
  node.callee?.type === 'MemberExpression' &&
  !node.callee.computed &&
  node.callee.object?.type === 'Identifier' &&
  node.callee.object.name === 'z' &&
  DECLARING.has(node.callee.property?.name);

const noHandSchema = {
  meta: { type: 'problem', docs: { description: 'Service response schemas come from @intafaced/contracts.' } },
  create(context) {
    const path = repoPath(context);
    if (!handSchemaScope(path, context.sourceCode.text)) return {};
    let depth = 0;
    return {
      CallExpression(node) {
        if (!declares(node)) return;
        if (depth === 0)
          context.report({
            node: node.callee,
            message:
              'a service response schema declared by hand: import it from @intafaced/contracts and narrow it ' +
              '(`.pick`, `.extend`); if the service has none that is browser-safe, add it to packages/contracts first',
          });
        depth += 1;
      },
      'CallExpression:exit'(node) {
        if (declares(node)) depth -= 1;
      },
    };
  },
};

export const CLAIM_WORDS = ['audited', 'insured', 'guaranteed'];
const OWNER_SEAL = /OWNER-SEAL\s*\(\s*§?\s*8\.9\s*\)/iu;

export function claimScope(filename) {
  const file = String(filename).split('\\').join('/');
  if (!/\.(?:[cm]?[jt]sx?)$/u.test(file) || /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(file)) return false;
  return file.startsWith('packages/i18n/src/') || file.includes('/packages/i18n/src/');
}

function honestClaimUse(line) {
  const l = String(line).toLowerCase();
  if (/\baudited\s*:\s*false\b/u.test(l)) return true;
  if (/\b(?:un|non)[- ]?(?:audited|insured|guaranteed)\b/u.test(l)) return true;
  if (
    /\b(?:not|never|no)\s+(?:a\s+|be\s+|been\s+|an?\s+)?(?:fully\s+|externally\s+|independently\s+)?(?:audited|insured|guaranteed)\b/u.test(
      l,
    )
  )
    return true;
  return /^\s*audited\s*:/u.test(line) && !/\baudited\s*:\s*true\b/iu.test(line);
}

export function unsealedClaims(line, previousLine = '') {
  if (OWNER_SEAL.test(line) || OWNER_SEAL.test(previousLine) || honestClaimUse(line)) return [];
  return CLAIM_WORDS.filter((w) => new RegExp(`\\b${w}\\b`, 'iu').test(line));
}

const noUnsealedClaim = {
  meta: { type: 'problem', docs: { description: 'Copy calls nothing audited, insured or guaranteed without the owner seal.' } },
  create(context) {
    if (!claimScope(context.filename ?? context.getFilename())) return {};
    return {
      Program() {
        const lines = context.sourceCode.text.split('\n');
        lines.forEach((line, i) => {
          const words = unsealedClaims(line, i > 0 ? lines[i - 1] : '');
          if (words.length)
            context.report({
              loc: { start: { line: i + 1, column: 0 }, end: { line: i + 1, column: line.length } },
              message: `copy says “${words.join('”, “')}”: an audit, insurance or guarantee needs the owner's seal, OWNER-SEAL(§8.9) on this line or the one above; otherwise say what is true without it`,
            });
        });
      },
    };
  },
};

export const copyRules = {
  'no-promise-copy': noPromiseCopy,
  'no-hand-schema': noHandSchema,
  'no-unsealed-claim': noUnsealedClaim,
};
