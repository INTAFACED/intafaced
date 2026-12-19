import {
  ANY_TEST_FILE,
  CAP_SCHEMA,
  PRODUCT_CODE,
  VENDOR_OR_DIST,
  createCapTracker,
  memberPath,
  propName,
  repoRelPath,
  unwrap,
} from './theo-allowlist.js';

const RETRY_BODY_HINT = /\b(?:sleep|delay|backoff|retry|setTimeout|waitMs)\b/u;
const BOUND_HINT =
  /\b(?:maxAttempts|maxRetries|maxTries|attempt|attempts|retries|tries|deadline|expiresAt|timeoutMs|aborted|signal|limit|stopped|closed|running|shutdown|done)\b/u;
const RETRY_HELPERS = new Set(['retry', 'withRetry', 'retryAsync']);
const SECRET_NAME = /(?:TOKEN|SECRET|PASSWORD|PASSPHRASE|API_KEY|PRIVATE_KEY|CREDENTIALS?)$/iu;
const PLAIN_CONFIG_READERS = new Set(['String', 'string', 'NonEmptyString', 'nonEmptyString']);
const LOG_METHODS = new Set(['log', 'info', 'warn', 'error', 'debug', 'trace', 'fatal']);
const ZOD_COMPOSITE = new Set(['object', 'strictObject', 'union', 'discriminatedUnion', 'tuple', 'enum']);
const EFFECT_SCHEMA_COMPILERS = new Set([
  'is',
  'asserts',
  'decodeEffect',
  'decodeExit',
  'decodeOption',
  'decodePromise',
  'decodeResult',
  'decodeSync',
  'decodeUnknownExit',
  'decodeUnknownEffect',
  'decodeUnknownOption',
  'decodeUnknownPromise',
  'decodeUnknownResult',
  'decodeUnknownSync',
  'encodeExit',
  'encodeEffect',
  'encodeOption',
  'encodePromise',
  'encodeResult',
  'encodeSync',
  'encodeUnknownExit',
  'encodeUnknownEffect',
  'encodeUnknownOption',
  'encodeUnknownPromise',
  'encodeUnknownResult',
  'encodeUnknownSync',
]);

const isProduct = (rel) => PRODUCT_CODE.test(rel) && !ANY_TEST_FILE.test(rel) && !VENDOR_OR_DIST.test(rel);

const isInfiniteLoop = (node) => {
  if (node.type === 'ForStatement') return node.test == null;
  if (node.type === 'WhileStatement' || node.type === 'DoWhileStatement') {
    const t = unwrap(node.test);
    return Boolean(t && t.type === 'Literal' && t.value === true);
  }
  return false;
};

const isInfinityExpr = (node) => {
  const n = unwrap(node);
  if (!n) return false;
  if (n.type === 'Identifier' && n.name === 'Infinity') return true;
  const p = memberPath(n);
  return Boolean(p && p.length === 2 && p[0] === 'Number' && p[1] === 'POSITIVE_INFINITY');
};

const noUnboundedRetry = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require retry loops and retry helpers in product code to have an explicit attempt cap, deadline, or AbortSignal.',
    },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isProduct(rel)) return {};
    if (!/\b(?:while|for|retry|withRetry|retryAsync)\b/u.test(context.sourceCode.text)) return {};
    const allow = createCapTracker(context, 'legacy-unbounded-retry-allowlist.json');
    const msg =
      'Unbounded retry never gives up on permanent failure. Cap attempts (`maxAttempts`), add a deadline/timeout, or honor an `AbortSignal`.';

    const checkLoop = (node) => {
      if (!isInfiniteLoop(node)) return;
      const text = context.sourceCode.getText(node.body);
      if (!RETRY_BODY_HINT.test(text)) return;
      if (BOUND_HINT.test(text)) return;
      if (allow()) return;
      context.report({ node, message: msg });
    };

    return {
      ForStatement: checkLoop,
      WhileStatement: checkLoop,
      DoWhileStatement: checkLoop,
      CallExpression(node) {
        const expr = unwrap(node.callee);
        const isRetryHelper = expr?.type === 'Identifier' && RETRY_HELPERS.has(expr.name);
        const path = memberPath(node.callee);
        const isEffectRetry = path && path.length === 2 && path[0] === 'Effect' && path[1] === 'retry';
        if (!isRetryHelper && !isEffectRetry) return;
        const hasInfinity = node.arguments.some((a) => {
          if (isInfinityExpr(a)) return true;
          const obj = unwrap(a);
          if (obj?.type !== 'ObjectExpression') return false;
          return obj.properties.some((p) => p.type === 'Property' && isInfinityExpr(p.value));
        });
        if (hasInfinity && !allow()) context.report({ node, message: msg });
      },
    };
  },
};

function findSecretEnvRead(node) {
  if (!node || typeof node !== 'object') return null;
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === 'MemberExpression') {
    const path = memberPath(n);
    if (path && path.length >= 2) {
      const root = path.slice(0, -1).join('.');
      const key = path.at(-1);
      if ((root === 'process.env' || root === 'env' || root === 'import.meta.env') && SECRET_NAME.test(key)) {
        return key;
      }
    }
  }
  for (const [k, v] of Object.entries(n)) {
    if (k === 'parent' || !v || typeof v !== 'object') continue;
    if (Array.isArray(v)) {
      for (const item of v) {
        const hit = findSecretEnvRead(item);
        if (hit) return hit;
      }
    } else if (typeof v.type === 'string') {
      const hit = findSecretEnvRead(v);
      if (hit) return hit;
    }
  }
  return null;
}

const preferRedactedConfig = {
  meta: {
    type: 'problem',
    docs: { description: 'Prevent secret-named config/env values from being read unredacted into logs, errors, or plain Config.string.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isProduct(rel)) return {};
    if (!/(?:TOKEN|SECRET|PASSWORD|PASSPHRASE|API_KEY|PRIVATE_KEY|CREDENTIALS?)/iu.test(context.sourceCode.text)) return {};
    const allow = createCapTracker(context, 'legacy-redacted-config-allowlist.json');
    return {
      CallExpression(node) {
        const path = memberPath(node.callee);
        if (path && path.length === 2 && path[0] === 'Config' && PLAIN_CONFIG_READERS.has(path[1])) {
          const first = unwrap(node.arguments[0]);
          if (first?.type === 'Literal' && typeof first.value === 'string' && SECRET_NAME.test(first.value) && !allow()) {
            context.report({
              node,
              message: `\`${first.value}\` looks like a secret. Read it with \`Config.Redacted("${first.value}")\` so it stays out of logs and errors.`,
            });
          }
          return;
        }
        if (path && path.length >= 2 && LOG_METHODS.has(path.at(-1))) {
          const receiver = path.slice(0, -1).join('.');
          if (/(?:^|\.)(?:console|log|logger)$/u.test(receiver)) {
            for (const arg of node.arguments) {
              const secret = findSecretEnvRead(arg);
              if (secret && !allow()) {
                context.report({
                  node: arg,
                  message: `\`${secret}\` looks like a secret env value passed to \`${path.join('.')}\`. Redact it or log only its presence/metadata.`,
                });
                return;
              }
            }
          }
        }
      },
      NewExpression(node) {
        const callee = unwrap(node.callee);
        const name = callee?.type === 'Identifier' ? callee.name : null;
        if (!name || !name.endsWith('Error')) return;
        for (const arg of node.arguments) {
          const secret = findSecretEnvRead(arg);
          if (secret && !allow()) {
            context.report({
              node: arg,
              message: `\`${secret}\` looks like a secret env value interpolated into \`new ${name}(...)\`. Never include secret values in error messages.`,
            });
            return;
          }
        }
      },
    };
  },
};

function hasCauseProperty(newExpr) {
  return newExpr.arguments.some((arg) => {
    const n = unwrap(arg);
    return (
      n?.type === 'ObjectExpression' && n.properties.some((p) => p.type === 'SpreadElement' || (!p.computed && propName(p.key) === 'cause'))
    );
  });
}

function identifierMentioned(node, name) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'Identifier' && node.name === name) return true;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'parent' || !v || typeof v !== 'object') continue;
    if (Array.isArray(v)) {
      if (v.some((item) => identifierMentioned(item, name))) return true;
    } else if (typeof v.type === 'string') {
      if (k === 'property' && node.type === 'MemberExpression' && !node.computed) continue;
      if (k === 'key' && node.type === 'Property' && !node.computed) continue;
      if (identifierMentioned(v, name)) return true;
    }
  }
  return false;
}

const requireErrorCause = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require catch blocks that throw a new Error to preserve the original failure as `{ cause }` or reference/log it.',
    },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isProduct(rel)) return {};
    if (!context.sourceCode.text.includes('catch')) return {};
    const allow = createCapTracker(context, 'legacy-error-cause-allowlist.json');
    const msg =
      'This catch handler throws a new Error and drops the original failure. ' +
      'Take the caught error and pass `{ cause: err }` to the Error constructor (or log it first).';

    function checkBodyForDroppedThrow(body, paramName) {
      if (!body || body.type !== 'BlockStatement') return;
      if (paramName && identifierMentioned(body, paramName)) return;
      for (const stmt of body.body) {
        if (stmt.type !== 'ThrowStatement') continue;
        const arg = unwrap(stmt.argument);
        if (!arg || arg.type !== 'NewExpression') continue;
        const callee = unwrap(arg.callee);
        const name = callee?.type === 'Identifier' ? callee.name : null;
        if (!name || !name.endsWith('Error')) continue;
        if (hasCauseProperty(arg)) continue;
        if (allow()) return;
        context.report({ node: arg, message: msg });
      }
    }

    return {
      CatchClause(node) {
        const paramName = node.param?.type === 'Identifier' ? node.param.name : null;
        checkBodyForDroppedThrow(node.body, paramName);
      },
      CallExpression(node) {
        const expr = unwrap(node.callee);
        if (!expr || expr.type !== 'MemberExpression' || expr.computed || propName(expr.property) !== 'catch') return;
        const fn = unwrap(node.arguments[0]);
        if (!fn || (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression')) return;
        const paramName = fn.params[0]?.type === 'Identifier' ? fn.params[0].name : null;
        checkBodyForDroppedThrow(fn.body, paramName);
      },
    };
  },
};

const noInlineSchemaCompile = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow building Zod composite schemas or Effect Schema compilers inside function bodies; hoist to module scope.',
    },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isProduct(rel)) return {};
    if (!/\b(?:z|Schema)\./u.test(context.sourceCode.text)) return {};
    const allow = createCapTracker(context, 'legacy-inline-schema-compile-allowlist.json');
    let fnDepth = 0;
    const enter = () => {
      fnDepth += 1;
    };
    const exit = () => {
      fnDepth -= 1;
    };
    return {
      FunctionDeclaration: enter,
      'FunctionDeclaration:exit': exit,
      FunctionExpression: enter,
      'FunctionExpression:exit': exit,
      ArrowFunctionExpression: enter,
      'ArrowFunctionExpression:exit': exit,
      CallExpression(node) {
        if (fnDepth === 0) return;
        const path = memberPath(node.callee);
        if (!path || path.length !== 2) return;
        const [obj, method] = path;
        if (obj === 'z' && ZOD_COMPOSITE.has(method)) {
          let p = node.parent;
          while (p && p.type !== 'FunctionDeclaration' && p.type !== 'FunctionExpression' && p.type !== 'ArrowFunctionExpression') {
            if (p.type === 'CallExpression') {
              const pp = memberPath(p.callee);
              if (pp && pp.length === 2 && pp[0] === 'z' && ZOD_COMPOSITE.has(pp[1])) return;
            }
            p = p.parent;
          }
          if (allow()) return;
          context.report({
            node: node.callee,
            message: `Hoist \`z.${method}(...)\` to module scope: building a Zod schema inside a function rebuilds it on every call. Move it to a module-level const.`,
          });
          return;
        }
        if (obj === 'Schema' && EFFECT_SCHEMA_COMPILERS.has(method)) {
          if (node.parent?.type !== 'CallExpression' || node.parent.callee !== node) return;
          if (allow()) return;
          context.report({
            node: node.callee,
            message: `Hoist \`Schema.${method}(...)\` to module scope: the compiled decoder/encoder is rebuilt on every call. Move it to a module-level const.`,
          });
        }
      },
    };
  },
};

export const theoRuntimeRules = {
  'no-unbounded-retry': noUnboundedRetry,
  'prefer-redacted-config': preferRedactedConfig,
  'require-error-cause': requireErrorCause,
  'no-inline-schema-compile': noInlineSchemaCompile,
};
