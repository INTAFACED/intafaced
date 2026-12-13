import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';

const WRAPPERS = new Set([
  'ChainExpression',
  'ParenthesizedExpression',
  'TSNonNullExpression',
  'TSAsExpression',
  'TSTypeAssertion',
  'TSSatisfiesExpression',
]);

export const TEST_FILE = /\.(?:test|spec|story)\.[cm]?[jt]sx?$/u;
export const ANY_TEST_FILE =
  /(?:^|\/)(?:tests?|testing|__tests__|fixtures|__fixtures__|e2e)\/|\.(?:test|spec|story|pw|testkit)\.[cm]?[jt]sx?$/u;
export const VENDOR_OR_DIST = /(?:^|\/)(?:vendor|dist|build|coverage|out|\.next|node_modules)\//u;
export const PRODUCT_CODE = /^(?:services|packages|apps)\/[^/]+\/src\//u;
export const UI_PRODUCT_CODE = /^(?:apps\/[^/]+\/src|packages\/ui\/src)\//u;

export function unwrap(node) {
  let cur = node;
  while (cur && typeof cur === 'object' && WRAPPERS.has(cur.type)) {
    cur = cur.expression;
  }
  return cur ?? null;
}

export function propName(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (n.type === 'Identifier' || n.type === 'PrivateIdentifier') return n.name;
  if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
  return null;
}

export function isId(node, name) {
  const n = unwrap(node);
  return Boolean(n && n.type === 'Identifier' && (name === undefined || n.name === name));
}

export function memberPath(node) {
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

export function repoRelPath(context) {
  const raw = String(context.filename ?? context.getFilename()).replaceAll('\\', '/');
  const cwd = context.cwd ? String(context.cwd).replaceAll('\\', '/') : null;
  if (cwd && raw.startsWith(cwd)) {
    const rel = relative(cwd, raw).replaceAll('\\', '/');
    if (rel && !rel.startsWith('..')) return rel;
  }
  const m = /(?:^|\/)((?:apps|services|packages|tooling|sites|docs|crates)\/.+)$/u.exec(raw);
  return m ? m[1] : raw;
}

const CACHE = new Map();

function loadAllowlist(jsonName) {
  if (process.env.GARDEN_NO_ALLOWLIST === '1') return {};
  if (CACHE.has(jsonName)) return CACHE.get(jsonName);
  const url = new URL(`./${jsonName}`, import.meta.url);
  if (!existsSync(url)) {
    CACHE.set(jsonName, {});
    return {};
  }
  const data = JSON.parse(readFileSync(url, 'utf8'));
  const map = data && typeof data === 'object' && !Array.isArray(data) ? (data.files ?? data) : {};
  CACHE.set(jsonName, map);
  return map;
}

export function createCapTracker(context, jsonName) {
  const opt = context.options?.[0];
  let cap;
  if (opt && typeof opt === 'object' && typeof opt.maxOccurrences === 'number') {
    cap = opt.maxOccurrences;
  } else {
    const map = loadAllowlist(jsonName);
    const rel = repoRelPath(context);
    cap = typeof map[rel] === 'number' ? map[rel] : 0;
  }
  let seen = 0;
  return () => {
    seen += 1;
    return seen <= cap;
  };
}

export const CAP_SCHEMA = [
  {
    type: 'object',
    properties: {
      maxOccurrences: {
        type: 'integer',
        minimum: 0,
      },
    },
    additionalProperties: false,
  },
];
