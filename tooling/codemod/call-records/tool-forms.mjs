import { bindingOf, resolveRelative, walk } from './ast.mjs';

const isString = (n) => (n?.type === 'Literal' && typeof n.value === 'string') || n?.type === 'TemplateLiteral';
const literal = (n) => (n?.type === 'Literal' ? n.value : n?.quasis?.length === 1 ? n.quasis[0].value.cooked : undefined);

const PAY = {
  query: { form: 'queryRecord', module: 'pay', kind: 'query', path: 0, input: 1, schema: 2, args: [3, 4] },
  mutate: { form: 'mutateRecord', module: 'pay', kind: 'mutation', path: 0, input: 1, schema: 2, args: [3, 4] },
  list: { form: 'listRecord', module: 'pay', kind: 'query', path: 0, input: 2, item: 1, args: [3, 4] },
};
const PORTAL = {
  ...PAY,
  query: { ...PAY.query, checkedForm: 'queryRecordAs' },
  list: { ...PAY.list, checkedForm: 'listRecordAs' },
};
const TOOLS = {
  PortalTools: { home: /\/apps\/customer\/src\/features\/pay\/portal\/api-tools\.ts$/, tools: PORTAL },
  SettingsBTools: {
    home: /\/apps\/customer\/src\/features\/pay\/portal\/settings\/b-client\.ts$/,
    tools: {
      ...PAY,
      identityQuery: { form: 'identityQueryRecord', module: 'identity', kind: 'query', path: 0, input: 1, schema: 2, args: [3, 4] },
      identityMutate: { form: 'identityMutateRecord', module: 'identity', kind: 'mutation', path: 0, input: 1, schema: 2, args: [3, 3] },
    },
  },
};
const IMPORTED = {
  validatedMutation: {
    home: /\/apps\/customer\/src\/features\/pay\/BusinessPay\.tsx$/,
    form: 'validatedRecordMutation',
    module: 'pay',
    kind: 'mutation',
    path: 1,
    input: 2,
    schema: 4,
    args: [7, 7],
  },
};
const BUSINESS_HOME = /\/apps\/customer\/src\/features\/pay\/pay-api\.ts$/;
export function hasRecordForm(file, name) {
  if (BUSINESS_HOME.test(file)) return name === 'query' || name === 'mutate';
  return Object.values(TOOLS).some((t) => t.home.test(file) && Object.hasOwn(t.tools, name));
}
export const toolShape = (s) => (typeof s.shape === 'string' && s.shape.startsWith('tool:') ? s.tool : undefined);

function toolsType(p, ann) {
  const t = ann?.typeAnnotation;
  if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier' || !Object.hasOwn(TOOLS, t.typeName.name)) return undefined;
  const entry = TOOLS[t.typeName.name];
  if (entry.home.test(p.file)) return entry;
  const from = p.program.body.find(
    (st) =>
      st.type === 'ImportDeclaration' &&
      st.specifiers.some((sp) => sp.type === 'ImportSpecifier' && (sp.imported.name ?? sp.imported.value) === t.typeName.name),
  );
  if (!from || !from.source.value.startsWith('.')) return undefined;
  const file = resolveRelative(p.file, from.source.value) ?? resolveRelative(p.file, `${from.source.value}.ts`) ?? '';
  return entry.home.test(file) ? entry : undefined;
}

function patternOf(p, call, name) {
  for (let n = p.parents.get(call); n; n = p.parents.get(n)) {
    if (!/Function/.test(n.type)) continue;
    for (const param of n.params) {
      if (param.type !== 'ObjectPattern') continue;
      const prop = param.properties.find((x) => x.type === 'Property' && !x.computed && x.key.name === name);
      if (prop) return { fn: n, pattern: param, prop };
    }
    if (n.params.some((x) => x.type === 'Identifier' && x.name === name)) return undefined;
  }
  return undefined;
}

function importedFrom(p, name, home) {
  if (home.test(p.file)) return bindingOf(p, p.program, name).kind === 'function' ? { from: '' } : undefined;
  for (const st of p.program.body) {
    if (st.type !== 'ImportDeclaration' || !st.source.value.startsWith('.')) continue;
    const sp = st.specifiers.find((x) => x.type === 'ImportSpecifier' && x.local.name === name);
    if (!sp) continue;
    if ((sp.imported.name ?? sp.imported.value) !== name) return undefined;
    const file = resolveRelative(p.file, st.source.value) ?? resolveRelative(p.file, `${st.source.value}.tsx`) ?? '';
    return home.test(file) ? { from: st.source.value } : undefined;
  }
  return undefined;
}

export function toolSite(p, n) {
  if (n.callee?.type !== 'Identifier') return undefined;
  const name = n.callee.name;
  let form;
  let tool;
  if (Object.hasOwn(IMPORTED, name)) {
    const got = importedFrom(p, name, IMPORTED[name].home);
    if (!got) return undefined;
    form = IMPORTED[name];
    tool = { ...form, name, from: got.from };
  } else {
    const at = patternOf(p, n, name);
    if (!at) return undefined;
    form = toolsType(p, at.pattern.typeAnnotation)?.tools[name];
    if (!form) return undefined;
    tool = { ...form, name, fn: at.fn, pattern: at.pattern, prop: at.prop };
  }
  const a = n.arguments;
  if (!isString(a[form.path])) return undefined;
  const site = { shape: `tool:${name}`, module: form.module, path: literal(a[form.path]), kind: form.kind, tool };
  if (a.length < form.args[0] || a.length > form.args[1] || a.some((x) => x.type === 'SpreadElement'))
    site.problem = `${name} with ${a.length} arguments`;
  else if (a[form.path].type === 'TemplateLiteral' && a[form.path].expressions.length) site.problem = `${name}'s call named by a template`;
  else if (tool.pattern && (!tool.prop.shorthand || tool.pattern.properties.some((x) => x.type !== 'Property' || !x.shorthand)))
    site.problem = `${name} is taken apart with a rename or a rest element`;
  return site;
}

export const toolInput = (s) => s.node.arguments[s.tool.input];
export const toolSchema = (s) => (s.tool.schema === undefined ? undefined : s.node.arguments[s.tool.schema]);
export const toolItem = (s) => (s.tool.item === undefined ? undefined : s.node.arguments[s.tool.item]);
export const toolChecked = (s) => s.node.arguments[s.tool.schema ?? s.tool.item];

export const checkedTool = (s) => Boolean(toolShape(s) && s.tool.checkedForm);

export function toolCall(changes, s, name, input) {
  const a = s.node.arguments;
  const { path, schema, item } = s.tool;
  const head = a.slice(0, path);
  const tail = a.filter((_, i) => i > path && i !== s.tool.input && i !== schema && i !== item);
  const form = s.checked ? s.tool.checkedForm : s.tool.form;
  const args = s.checked ? [...head, name, input, s.checked, ...tail] : [...head, name, input, ...tail];
  if (!s.tool.pattern) {
    if (s.tool.from) changes.imp(s.file, s.tool.from, form);
    return { fn: form, args };
  }
  const f = changes.of(s.file);
  f.toolPatterns ??= new Map();
  const key = s.tool.pattern.start;
  if (!f.toolPatterns.has(key)) f.toolPatterns.set(key, { s, moved: new Map() });
  const entry = f.toolPatterns.get(key);
  entry.moved.set(s.tool.name, (entry.moved.get(s.tool.name) ?? 0) + 1);
  (entry.forms ??= new Set()).add(form);
  return { fn: form, args };
}

function callsOf(fn, name) {
  let n = 0;
  walk(fn.body, (m) => {
    if (m.type === 'Identifier' && m.name === name) n++;
  });
  return n;
}

export function toolFormsIn(changes) {
  for (const [file, f] of changes.files) {
    for (const { s, moved, forms } of f.toolPatterns?.values() ?? []) {
      const { pattern, fn } = s.tool;
      const names = pattern.properties.map((x) => x.key.name);
      const keep = names.filter((x) => !moved.has(x) || callsOf(fn, x) > moved.get(x));
      for (const x of forms) if (!keep.includes(x)) keep.push(x);
      for (const x of names) if (/Record(As)?$/.test(x) && !keep.includes(x)) keep.push(x);
      const first = pattern.properties[0];
      const last = pattern.properties[pattern.properties.length - 1];
      changes.edit(file, first.start, last.end, keep.join(', '));
    }
  }
}
