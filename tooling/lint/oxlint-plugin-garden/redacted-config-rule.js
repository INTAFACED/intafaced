import { relative } from 'node:path';

const WRAPPERS = new Set([
  'ChainExpression',
  'ParenthesizedExpression',
  'TSNonNullExpression',
  'TSAsExpression',
  'TSTypeAssertion',
  'TSSatisfiesExpression',
]);

const ANY_TEST_FILE = /(?:^|\/)(?:tests?|testing|__tests__|fixtures|__fixtures__|e2e)\/|\.(?:test|spec|story|pw|testkit)\.[cm]?[jt]sx?$/u;
const VENDOR_OR_DIST = /(?:^|\/)(?:vendor|dist|build|coverage|out|\.next|node_modules)\//u;
const PRODUCT_CODE = /^(?:services|packages|apps)\/[^/]+\/src\//u;

function unwrap(node) {
  let cur = node;
  while (cur && typeof cur === 'object' && WRAPPERS.has(cur.type)) {
    cur = cur.expression;
  }
  return cur ?? null;
}

function propName(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === 'Identifier' || n.type === 'PrivateIdentifier') return n.name;
  if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
  return null;
}

function memberPath(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === 'Identifier') return [n.name];
  if (n.type !== 'MemberExpression') return null;
  if (n.computed) {
    const p = unwrap(n.property);
    if (!p || p.type !== 'Literal' || typeof p.value !== 'string') return null;
  }
  const prop = propName(n.property);
  if (prop === null) return null;
  const obj = memberPath(n.object);
  return obj ? [...obj, prop] : null;
}

function repoRelPath(context) {
  const raw = String(context.filename ?? context.getFilename()).replaceAll('\\', '/');
  const cwd = context.cwd ? String(context.cwd).replaceAll('\\', '/') : null;
  if (cwd && raw.startsWith(cwd)) {
    const rel = relative(cwd, raw).replaceAll('\\', '/');
    if (rel && !rel.startsWith('..')) return rel;
  }
  const m = /(?:^|\/)((?:apps|services|packages|tooling|sites|docs|crates)\/.+)$/u.exec(raw);
  return m ? m[1] : raw;
}

const SECRET_NAME = /(?:TOKEN|SECRET|PASSWORD|PASSPHRASE|API_KEY|PRIVATE_KEY|CREDENTIALS?)$/iu;
const PLAIN_CONFIG_READERS = new Set(['String', 'string', 'NonEmptyString', 'nonEmptyString']);
const LOG_METHODS = new Set(['log', 'info', 'warn', 'error', 'debug', 'trace', 'fatal']);

const isProduct = (rel) => PRODUCT_CODE.test(rel) && !ANY_TEST_FILE.test(rel) && !VENDOR_OR_DIST.test(rel);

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
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isProduct(rel)) return {};
    if (!/(?:TOKEN|SECRET|PASSWORD|PASSPHRASE|API_KEY|PRIVATE_KEY|CREDENTIALS?)/iu.test(context.sourceCode.text)) return {};
    return {
      CallExpression(node) {
        const path = memberPath(node.callee);
        if (path && path.length === 2 && path[0] === 'Config' && PLAIN_CONFIG_READERS.has(path[1])) {
          const first = unwrap(node.arguments[0]);
          if (first?.type === 'Literal' && typeof first.value === 'string' && SECRET_NAME.test(first.value)) {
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
              if (secret) {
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
          if (secret) {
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

export const redactedConfigRules = { 'prefer-redacted-config': preferRedactedConfig };
