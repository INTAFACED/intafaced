#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

let cachedParseSync = null;
function getParseSync() {
  if (!cachedParseSync) {
    const req = createRequire(import.meta.url);
    cachedParseSync = req('oxc-parser').parseSync;
  }
  return cachedParseSync;
}

/** TEST in capitals, and any way to say "test network" in the languages the app speaks: both are out (project-state decision PR #4936). */
const VISIBLE_TEST_RE =
  /\bTEST\b|\b[Tt]est[- ]?[Nn]et(?:work)?s?\b|\b[Ss]andbox (?:venue|network)\b|\b[Rr]éseaux? de test\b|\b[Rr]ed(?:es)? de pruebas?\b/;

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage', '__fixtures__', '__gallery__', 'harness', 'mock']);

const SKIP_FILES = new Set(['apps/customer/src/app/feature-registry.ts', 'apps/customer/src/app/rooms/money.ts']);

const NON_PRODUCTION_FILE_RE =
  /(?:\.(?:test|spec|pw|test-util|testkit|fixtures)\.[cm]?[jt]sx?$|\.d\.ts$|(?:^|\/)(?:fixtures|contract-cases)\.[cm]?[jt]sx?$|(?:^|\/)kit\/)/;

const TEST_PILL_CLASS_RE = /\b(?:lt-test|lit-test|app-tag--test)\b/;
const TEST_TAG_COMPONENT_RE = /^(?:Tag|AppTag)$/;

const EXTRA_UI_FILES = [
  'packages/contracts/src/protocol-blockers.ts',
  'packages/ui/src/app/components/shell.tsx',
  'packages/ui/src/app/components/sheet.tsx',
];

/** The word the venue's own wallet signature must hold: compared with the bytes to sign, never drawn. */
const NOT_DRAWN = new Map([['apps/customer/src/features/protocol/embedded-wallet/TradingSession.tsx', new Set(['Testnet'])]]);

const TRANSLATION_CALLEES = new Set(['t', 'a', 'c', 'venueWords', 'copyWords']);

function toPosix(p) {
  return p.replace(/\\/g, '/');
}

function collectFiles(root) {
  const files = [];
  const customerSrc = join(root, 'apps', 'customer', 'src');
  if (existsSync(customerSrc)) {
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          walk(join(dir, entry.name));
          continue;
        }
        if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
        const full = join(dir, entry.name);
        const rel = toPosix(relative(root, full));
        if (SKIP_FILES.has(rel) || NON_PRODUCTION_FILE_RE.test(rel)) continue;
        files.push({ full, rel });
      }
    };
    walk(customerSrc);
  }
  for (const rel of EXTRA_UI_FILES) {
    const full = join(root, rel);
    if (existsSync(full)) files.push({ full, rel });
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}

function lineAt(source, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

function isTranslationKeyArg(node, parent) {
  if (!parent || parent.type !== 'CallExpression') return false;
  if (parent.arguments?.[0] !== node) return false;
  const callee = parent.callee;
  if (callee?.type === 'Identifier' && TRANSLATION_CALLEES.has(callee.name)) return true;
  if (callee?.type === 'MemberExpression' && callee.property?.type === 'Identifier' && callee.property.name === 't') return true;
  return false;
}

function isSchemaOrProtocolCheck(node, parent) {
  if (!parent) return false;
  if (parent.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(parent.operator)) return true;
  if (parent.type === 'SwitchCase' && parent.test === node) return true;
  if (parent.type === 'CallExpression') {
    const callee = parent.callee;
    if (callee?.type === 'MemberExpression' && callee.property?.type === 'Identifier') {
      const name = callee.property.name;
      if (name === 'literal' || name === 'enum' || name === 'startsWith' || name === 'endsWith' || name === 'includes') {
        return true;
      }
    }
  }
  return false;
}

const TYPE_ONLY_NODES = new Set([
  'TypeAnnotation',
  'TSTypeAnnotation',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSTypeLiteral',
  'TSTypeReference',
  'TSLiteralType',
  'TSTypeParameterInstantiation',
  'TSTypeParameterDeclaration',
  'TSUnionType',
  'TSIntersectionType',
  'TSIndexedAccessType',
  'TSConditionalType',
  'TSMappedType',
  'TSTupleType',
  'TSArrayType',
  'TSFunctionType',
  'TSParenthesizedType',
  'TSPropertySignature',
  'TSMethodSignature',
  'TSIndexSignature',
  'TSCallSignatureDeclaration',
  'TSConstructSignatureDeclaration',
  'TSTypeQuery',
  'TSTypeOperator',
  'TSImportType',
]);

function isNonVisibleContext(node, parent, ancestors) {
  if (!parent) return false;
  if (parent.type === 'ImportDeclaration' || parent.type === 'ExportNamedDeclaration' || parent.type === 'ExportAllDeclaration') {
    return true;
  }
  if (parent.type === 'Property' && parent.key === node && !parent.computed) return true;
  if (parent.type === 'MethodDefinition' && parent.key === node && !parent.computed) return true;
  if (parent.type === 'PropertyDefinition' && parent.key === node && !parent.computed) return true;
  if (parent.type === 'MemberExpression' && parent.property === node) return true;
  if (parent.type === 'JSXAttribute') {
    const attrName = parent.name?.name;
    if (
      typeof attrName === 'string' &&
      (attrName.startsWith('data-') || attrName === 'className' || attrName === 'id' || attrName === 'key')
    ) {
      return true;
    }
  }
  if (isTranslationKeyArg(node, parent)) return true;
  if (isSchemaOrProtocolCheck(node, parent)) return true;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const t = ancestors[i]?.type;
    if (typeof t === 'string' && TYPE_ONLY_NODES.has(t)) return true;
  }
  return false;
}

export function scanSource(rel, source) {
  if (!VISIBLE_TEST_RE.test(source) && !TEST_PILL_CLASS_RE.test(source) && !/<(?:App)?Tag\b[^>]*\btest\b/.test(source)) return [];
  const findings = [];
  const parsed = getParseSync()(rel, source, { sourceType: 'module' });
  if (parsed.errors.length > 0) {
    findings.push({
      path: rel,
      line: 1,
      kind: 'parse-error',
      text: parsed.errors[0].message ?? 'failed to parse file',
    });
    return findings;
  }

  const ancestors = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    const parent = ancestors.length > 0 ? ancestors[ancestors.length - 1] : null;

    if (node.type === 'JSXOpeningElement') {
      const tagName = node.name?.type === 'JSXIdentifier' ? node.name.name : null;
      for (const attr of node.attributes ?? []) {
        if (attr.type !== 'JSXAttribute' || attr.name?.type !== 'JSXIdentifier') continue;
        if (attr.name.name === 'className' && attr.value?.type === 'Literal' && typeof attr.value.value === 'string') {
          if (TEST_PILL_CLASS_RE.test(attr.value.value)) {
            findings.push({
              path: rel,
              line: lineAt(source, attr.start ?? node.start ?? 0),
              kind: 'test-pill-class',
              text: `className="${attr.value.value}"`,
            });
          }
        }
        if (tagName && TEST_TAG_COMPONENT_RE.test(tagName) && attr.name.name === 'test') {
          findings.push({
            path: rel,
            line: lineAt(source, attr.start ?? node.start ?? 0),
            kind: 'test-tag-prop',
            text: `<${tagName} test>`,
          });
        }
      }
    }

    if (node.type === 'JSXText') {
      const value = String(node.value ?? '');
      if (VISIBLE_TEST_RE.test(value)) {
        findings.push({
          path: rel,
          line: lineAt(source, node.start ?? 0),
          kind: 'jsx-text',
          text: value.trim().slice(0, 120),
        });
      }
      return;
    }

    if (node.type === 'Literal' && typeof node.value === 'string') {
      if (VISIBLE_TEST_RE.test(node.value) && !NOT_DRAWN.get(rel)?.has(node.value) && !isNonVisibleContext(node, parent, ancestors)) {
        findings.push({
          path: rel,
          line: lineAt(source, node.start ?? 0),
          kind: 'string-literal',
          text: node.value.trim().slice(0, 120),
        });
      }
      return;
    }

    if (node.type === 'TemplateLiteral') {
      if (!isNonVisibleContext(node, parent, ancestors)) {
        for (const q of node.quasis ?? []) {
          const cooked = String(q.value?.cooked ?? q.value?.raw ?? '');
          if (VISIBLE_TEST_RE.test(cooked)) {
            findings.push({
              path: rel,
              line: lineAt(source, q.start ?? node.start ?? 0),
              kind: 'template-literal',
              text: cooked.trim().slice(0, 120),
            });
          }
        }
      }
    }

    ancestors.push(node);
    for (const [k, v] of Object.entries(node)) {
      if (k === 'start' || k === 'end' || k === 'loc' || k === 'type') continue;
      if (Array.isArray(v)) {
        for (const item of v) if (item && typeof item === 'object' && typeof item.type === 'string') visit(item);
      } else if (v && typeof v === 'object' && typeof v.type === 'string') {
        visit(v);
      }
    }
    ancestors.pop();
  };

  visit(parsed.program);
  return findings;
}

export function scanTree(root = process.cwd()) {
  const files = collectFiles(root);
  if (files.length === 0) {
    return { scanned: 0, findings: [], empty: true };
  }
  const findings = [];
  for (const { full, rel } of files) {
    const source = readFileSync(full, 'utf8');
    findings.push(...scanSource(rel, source));
  }
  return { scanned: files.length, findings, empty: false };
}

function main() {
  const rootArgIdx = process.argv.indexOf('--root');
  const root = rootArgIdx !== -1 && process.argv[rootArgIdx + 1] ? process.argv[rootArgIdx + 1] : process.cwd();
  const result = scanTree(root);
  if (result.empty) {
    console.error('NO VISIBLE TEST UI FAILED — 0 customer UI files were scanned. NOTHING WAS SCANNED.');
    process.exitCode = 1;
    return;
  }
  if (result.findings.length > 0) {
    for (const f of result.findings) {
      console.error(`::error file=${f.path},line=${f.line}::no-visible-test-ui (${f.kind}): ${f.text}`);
    }
    console.error(
      `\n✖ no-visible-test-ui FAILED — ${result.findings.length} customer-visible "TEST" occurrence(s) across ${result.scanned} file(s) (project-state decision PR #4936)`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(`✓ no-visible-test-ui clean — ${result.scanned} customer UI file(s) scanned, 0 visible "TEST" strings`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(fileURLToPath(import.meta.url)).href &&
  process.argv[1].endsWith('no-visible-test-ui.mjs')
) {
  main();
}
