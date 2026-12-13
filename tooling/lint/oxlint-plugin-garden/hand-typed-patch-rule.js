const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__)\/)/u;
const MESSAGE = (name) =>
  `'${name}' on a prototype patch has a hand-written type, so the compiler stops checking the real method's arguments, ` +
  `overloads and return (how three closers skipped finalize's cancel evidence, #8563). Type it from the class itself: ` +
  `TradeServiceInternal['${name}'] for TradeService (trade-service.ts), <Class>['${name}'] for another class. Forward every ` +
  `argument (...args: Parameters<...>). New behaviour goes in the class or its area file, not in a new patch.`;

const isPrototype = (n) => n?.type === 'MemberExpression' && !n.computed && n.property?.name === 'prototype';
function underCasts(n) {
  while (n?.type === 'TSAsExpression' || n?.type === 'TSTypeAssertion' || n?.type === 'TSSatisfiesExpression') n = n.expression;
  return n;
}
const keyName = (m) => (m.key?.type === 'Identifier' ? m.key.name : m.key?.type === 'Literal' ? String(m.key.value) : null);

export const handTypedPatchRules = {
  'no-hand-typed-patch': {
    meta: { type: 'problem', docs: { description: 'Type a prototype patch from the class, never by hand.' } },
    create(context) {
      if (TEST_FILE.test(context.filename ?? context.getFilename())) return {};
      const local = new Map();
      const patchVars = new Set();
      const casts = [];

      function handWritten(t, seen = new Set()) {
        if (!t) return false;
        if (t.type === 'TSFunctionType' || t.type === 'TSUnknownKeyword' || t.type === 'TSAnyKeyword') return true;
        if (t.type === 'TSUnionType' || t.type === 'TSIntersectionType') return t.types.some((x) => handWritten(x, seen));
        if (t.type === 'TSParenthesizedType') return handWritten(t.typeAnnotation, seen);
        if (t.type === 'TSTypeReference' && t.typeName?.type === 'Identifier') {
          const decl = local.get(t.typeName.name);
          if (!decl || seen.has(decl)) return false;
          seen.add(decl);
          return decl.type === 'TSTypeAliasDeclaration' && handWritten(decl.typeAnnotation, seen);
        }
        if (t.type === 'TSIndexedAccessType') {
          const obj = t.objectType;
          const idx = t.indexType;
          if (obj?.type !== 'TSTypeReference' || obj.typeName?.type !== 'Identifier') return false;
          const decl = local.get(obj.typeName.name);
          if (!decl || seen.has(decl)) return false;
          seen.add(decl);
          const key = idx?.type === 'TSLiteralType' ? String(idx.literal?.value) : null;
          const member = membersOf(decl).find((m) => keyName(m) === key);
          return member ? memberHandWritten(member, seen) : false;
        }
        return false;
      }
      function memberHandWritten(m, seen) {
        if (m.type === 'TSMethodSignature') return true;
        if (m.type === 'TSPropertySignature' && !m.computed) return handWritten(m.typeAnnotation?.typeAnnotation, seen);
        return false;
      }
      function membersOf(decl) {
        if (decl.type === 'TSInterfaceDeclaration') return decl.body?.body ?? [];
        if (decl.type === 'TSTypeAliasDeclaration') return literalMembers(decl.typeAnnotation, new Set([decl]));
        return [];
      }
      function literalMembers(t, seen = new Set()) {
        if (!t) return [];
        if (t.type === 'TSTypeLiteral') return t.members;
        if (t.type === 'TSIntersectionType') return t.types.flatMap((x) => literalMembers(x, seen));
        if (t.type === 'TSParenthesizedType') return literalMembers(t.typeAnnotation, seen);
        if (t.type === 'TSTypeReference' && t.typeName?.type === 'Identifier') {
          const decl = local.get(t.typeName.name);
          if (!decl || seen.has(decl)) return [];
          seen.add(decl);
          return decl.type === 'TSInterfaceDeclaration' ? (decl.body?.body ?? []) : literalMembers(decl.typeAnnotation, seen);
        }
        return [];
      }

      return {
        TSTypeAliasDeclaration(node) {
          if (node.id?.name) local.set(node.id.name, node);
        },
        TSInterfaceDeclaration(node) {
          if (node.id?.name) local.set(node.id.name, node);
        },
        VariableDeclarator(node) {
          const init = node.init;
          if (node.id?.type === 'Identifier' && init?.type === 'TSAsExpression' && isPrototype(underCasts(init)))
            patchVars.add(node.id.name);
        },
        TSAsExpression(node) {
          if (node.parent?.type === 'TSAsExpression') return;
          casts.push(node);
        },
        'Program:exit'() {
          for (const node of casts) {
            const base = underCasts(node);
            const onPatch = isPrototype(base) || (base?.type === 'Identifier' && patchVars.has(base.name));
            if (!onPatch) continue;
            for (const m of literalMembers(node.typeAnnotation)) {
              if (!memberHandWritten(m, new Set())) continue;
              const name = keyName(m) ?? '?';
              context.report({ node: m, message: MESSAGE(name) });
            }
          }
        },
      };
    },
  },
};
