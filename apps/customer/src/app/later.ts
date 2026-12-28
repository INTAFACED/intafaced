/**
 * The first files hold what the first screens run. Whatever never ran before one of them stood (`speed/later.json`, written by `speed/later.mjs`) goes into
 * a later half of the same file, which the page brings by itself as soon as it stands (`later-half.ts`). In its old place stays a line that calls it, so the
 * source knows nothing of this, and what a function does, sees and changes is the same as before.
 *
 * Only code that is moved whole and unchanged: a function that a class or a generator needs in its place, or that sets a variable of its file, stays.
 */
import path from 'node:path';
import { analyze, type Reference, type Scope, type Variable } from 'eslint-scope';
import type { Plugin } from 'vite';

/** Behind the name of a file: its later half. */
export const LATER = '?later';
const HALF = path.join(import.meta.dirname, 'later-half.ts');
const ROOT = path.join(import.meta.dirname, '..', '..');
const OURS = /\/apps\/customer\/src\/(?!app\/|main\.tsx$|next\/frame\/).*(?<!\.test)\.tsx?$/;
/** What makes orders, moves money and signs people in stays whole. */
const WHOLE = /\/next\/live\/(orders|moves|risk)\/|\/next\/live\/you\/orders|\/next\/live\/act\.ts$|\/features\/trade\/venue\/send-action|\/features\/(protocol|session)\//;
/** A shorter one is hardly longer than the line that would call it. */
export const LEAST = 160;

/** Of each file the functions that wait: their names, each with those it stands in, as in `createLists>read`. */
export type List = Readonly<Record<string, readonly string[]>>;

/** A piece of the parsed code, as every parser of JavaScript writes it. */
interface Piece {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  range?: [number, number];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly [more: string]: any;
}
interface Fn {
  readonly node: Piece;
  readonly parent: Piece;
  readonly name: string;
  readonly kind: 'declaration' | 'expression' | 'arrow' | 'method';
  readonly up: Fn | null;
  /** Whether it can stand anywhere else at all. */
  readonly free: boolean;
}
type Edit = readonly [from: number, to: number, text: string];

const isPiece = (one: unknown): one is Piece => typeof (one as Piece | null)?.type === 'string';
function* within(node: Piece): Generator<[Piece, string]> {
  for (const key of Object.keys(node)) {
    const value: unknown = node[key];
    for (const one of Array.isArray(value) ? value : [value]) if (isPiece(one)) yield [one, key];
  }
}
const isFunction = ({ type }: Piece): boolean =>
  type === 'FunctionDeclaration' || type === 'FunctionExpression' || type === 'ArrowFunctionExpression';
const some = (node: Piece, is: (one: Piece) => boolean | 'skip'): boolean => {
  const said = is(node);
  return said === 'skip' ? false : said || [...within(node)].some(([one]) => some(one, is));
};
/** `import.meta` says where a file lies, and `super` belongs to the object around it. */
const bound = (node: Piece): boolean => some(node, ({ type, meta }) => type === 'Super' || (type === 'MetaProperty' && meta?.name === 'import'));
/** An arrow takes `this` and `arguments` from around it. */
const takesThis = (arrow: Piece): boolean =>
  [...within(arrow)].some(([part]) =>
    some(part, ({ type, name }) =>
      type === 'FunctionDeclaration' || type === 'FunctionExpression' || type === 'ClassBody'
        ? 'skip'
        : type === 'ThisExpression' || type === 'MetaProperty' || (type === 'Identifier' && name === 'arguments'),
    ),
  );

/** All functions of a file, the outer ones first. A name says where it stands, so it stays the same while the code around it changes. */
export function functionsOf(ast: Piece): Fn[] {
  const all: Fn[] = [];
  const times = new Map<string, number>();
  const nameIn = (node: Piece, key: string, name: string | null): string | null => {
    if (node.type === 'VariableDeclarator' && key === 'init') return node.id.name ?? null;
    if (node.type === 'Property' && key === 'value') return node.computed ? null : String(node.key.name ?? node.key.value);
    if (node.type === 'AssignmentExpression' && key === 'right') return node.left.property?.name ?? node.left.name ?? null;
    return node.type === 'CallExpression' && key === 'arguments' ? name : null;
  };
  const walk = (node: Piece, parent: Piece, up: Fn | null, name: string | null, member: boolean): void => {
    let inside = up;
    if (isFunction(node)) {
      const own = node.id?.name ?? name ?? '';
      const path = (up ? `${up.name}>` : '') + own;
      const nth = (times.get(path) ?? 0) + 1;
      times.set(path, nth);
      const method = parent.type === 'Property' && (parent.method || parent.kind !== 'init');
      const kind = method
        ? 'method'
        : node.type === 'ArrowFunctionExpression'
          ? 'arrow'
          : node.type === 'FunctionDeclaration'
            ? 'declaration'
            : 'expression';
      const fits = !method || (parent.kind === 'init' && !parent.computed);
      const free = !member && !node.generator && fits && !bound(node) && !(kind === 'arrow' && takesThis(node));
      inside = { node, parent, name: nth > 1 || !own ? `${path}~${nth}` : path, kind, up, free };
      all.push(inside);
    }
    const inClass = node.type === 'MethodDefinition' || node.type === 'PropertyDefinition' || node.type === 'AccessorProperty';
    for (const [one, key] of within(node)) walk(one, node, inside, inside === up ? nameIn(node, key, name) : null, inClass && key === 'value');
  };
  walk(ast, ast, null, null, false);
  return all;
}

const edited = (code: string, edits: readonly Edit[], from = 0, to = code.length): string => {
  let out = '',
    at = from;
  for (const [start, end, text] of edits.toSorted((a, b) => a[0] - b[0] || a[1] - b[1])) {
    out += code.slice(at, start) + text;
    at = end;
  }
  return out + code.slice(at, to);
};

/** What works out the same whenever it is worked out: it may wait together with the functions that alone use it. */
const still = (node: Piece): boolean => {
  switch (node.type) {
    case 'Literal':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return true;
    case 'TemplateLiteral':
      return node.expressions.every(still);
    case 'UnaryExpression':
      return node.operator !== 'delete' && still(node.argument);
    case 'ArrayExpression':
      return node.elements.every((one: Piece | null) => one === null || still(one));
    case 'ObjectExpression':
      return node.properties.every((one: Piece) => one.type === 'Property' && one.kind === 'init' && !one.computed && still(one.value));
    case 'NewExpression':
      return node.callee.type === 'Identifier' && /^(Set|Map|WeakMap|WeakSet)$/.test(node.callee.name) && node.arguments.every(still);
    default:
      return false;
  }
};

export interface Halves {
  /** What stays, with a line in place of each function that waits. */
  readonly first: string;
  /** The rest of it, or null when nothing waits. */
  readonly later: string | null;
  /** The functions that other later halves may call right there, by the name they are exported under. */
  readonly direct: ReadonlySet<string>;
  readonly imports: readonly { readonly from: string; readonly name: string; readonly as: string }[];
}

/**
 * Cuts one file in two. `at`: the first number that is its own in the table of all that waits. `id`: how the later half names this file.
 * `parse`: any parser that gives the usual tree.
 */
export function halves(code: string, ast: Piece, id: string, waits: readonly string[], at: number): Halves {
  const numbers = new Map(waits.map((name, i) => [name, at + i]));
  const range = (node: Piece): void => {
    node.range = [node.start, node.end];
    for (const [one] of within(node)) range(one);
  };
  range(ast);
  const scopes = analyze(ast as never, { ecmaVersion: 2022, sourceType: 'module' });
  const file = scopes.globalScope!.childScopes[0]!;
  const isChanged = (one: Variable): boolean => one.defs.length > 1 || one.references.some((ref) => ref.isWrite() && !ref.init);
  const pos = (ref: Reference): number => (ref.identifier as unknown as Piece).start;

  interface Moved {
    readonly fn: Fn;
    readonly number: number;
    readonly refs: readonly Reference[];
    /** By their value, which is there for good when the function is called. */ readonly given: readonly string[];
    /** By a way to them: they change, or may not be there yet. The value says whether it sets them. */ readonly open: ReadonlyMap<string, boolean>;
  }
  const moved: Moved[] = [];
  const chosen = new Set<Fn>();
  const outside = (fn: Fn): readonly Reference[] => {
    const scope = scopes.acquire(fn.node as never)!;
    return (scope.type === 'function-expression-name' ? scope.childScopes[0]! : scope).through.filter(
      ({ resolved }) => resolved && resolved.scope !== scopes.globalScope && (resolved.scope as Scope).block !== (fn.node as never),
    );
  };
  for (const fn of functionsOf(ast)) {
    const number = numbers.get(fn.name);
    if (number === undefined || !fn.free) continue;
    let up = fn.up;
    while (up && !chosen.has(up)) up = up.up;
    if (up) continue;
    const refs = outside(fn),
      given = new Set<string>(),
      open = new Map<string, boolean>();
    // A variable of the file can be set only in the file itself.
    if (refs.some((ref) => ref.resolved!.scope === file && ref.isWrite())) continue;
    for (const ref of refs) {
      const one = ref.resolved!,
        [def] = one.defs;
      if (one.scope === file) continue;
      // A function that is declared can be called before the line above it ran.
      let early = fn.kind === 'declaration';
      for (let around = fn.up; around && around.node.start > (one.scope.block as unknown as Piece).start; around = around.up)
        if (around.kind === 'declaration') early = true;
      const there =
        def?.type === 'Parameter' ||
        def?.type === 'FunctionName' ||
        def?.type === 'CatchClause' ||
        (def?.type === 'Variable' && !early && (def.node as unknown as Piece).end <= fn.node.start);
      if (there && !isChanged(one)) given.add(one.name);
      else open.set(one.name, (open.get(one.name) ?? false) || ref.isWrite());
    }
    // Two variables of one name, one given and one open: it stays where it is.
    if ([...open.keys()].some((name) => given.has(name))) continue;
    chosen.add(fn);
    moved.push({ fn, number, refs, given: [...given], open });
  }
  if (!moved.length) return { first: code, later: null, direct: new Set(), imports: [] };

  // ---- whatever only they use goes with them
  const exported = new Set<string>(),
    renames = new Set<string>();
  for (const one of ast.body as Piece[]) {
    if (one.type === 'ExportNamedDeclaration' && !one.source) {
      for (const spec of one.specifiers) {
        exported.add(spec.local.name);
        if (spec.exported.name !== spec.local.name) renames.add(spec.local.name).add(spec.exported.name);
      }
      if (one.declaration?.id) exported.add(one.declaration.id.name);
      for (const each of one.declaration?.declarations ?? []) if (each.id.name) exported.add(each.id.name);
    }
    if (one.type === 'ExportDefaultDeclaration') exported.add(one.declaration.id?.name ?? one.declaration.name);
  }
  const alone = new Map<string, Piece>();
  for (const one of ast.body as Piece[]) {
    if (one.type === 'FunctionDeclaration' && !one.generator) alone.set(one.id.name, one);
    else if (one.type === 'VariableDeclaration' && one.kind === 'const' && one.declarations.length === 1) {
      const [each] = one.declarations;
      if (each.id.type === 'Identifier' && each.init && still(each.init) && !bound(each.init)) alone.set(each.id.name, one);
    }
  }
  const holds = (node: Piece, at: number): boolean => node.start <= at && at < node.end;
  const isMoved = (at: number): boolean => moved.some(({ fn }) => holds(fn.node, at));
  /** Every place in the file that says a name of the file. */
  const inFile = (function all(scope: Scope): Reference[] {
    return scope.references.concat(...scope.childScopes.map(all));
  })(file).filter((ref) => ref.resolved?.scope === file && !ref.init);
  for (const [name, node] of [...alone])
    if (exported.has(name) || isChanged(file.set.get(name)!) || inFile.some((ref) => ref.isWrite() && holds(node, pos(ref)))) alone.delete(name);
  for (let changed = true; changed; ) {
    changed = false;
    for (const name of [...alone.keys()]) {
      const fits = file.set
        .get(name)!
        .references.every((ref) => ref.init || isMoved(pos(ref)) || [...alone.values()].some((node) => holds(node, pos(ref))));
      if (!fits) changed = alone.delete(name);
    }
  }
  // One that nothing uses at all leads nowhere: it stays for the bundler to drop.
  for (const [name] of [...alone]) if (file.set.get(name)!.references.every((ref) => ref.init)) alone.delete(name);
  const goes = [...alone.values()];
  const inAlone = (node: Piece): boolean => goes.some((one) => holds(one, node.start));

  // ---- the names that both halves know
  const own = new Set<string>();
  const imports = new Map<string, { from: string; name: string; as: string }>();
  const directs = new Map<string, Moved>();
  for (const one of moved) {
    const { fn } = one;
    if (fn.up || inAlone(fn.node)) continue;
    const name = fn.kind === 'declaration' ? fn.node.id?.name : fn.parent.type === 'VariableDeclarator' ? fn.parent.id.name : null;
    if (name && file.set.has(name) && !isChanged(file.set.get(name)!)) directs.set(name, one);
  }
  const callees = new Set<number>(),
    shorthands = new Map<number, string>();
  some(ast, (node) => {
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier') callees.add(node.callee.start);
    if (node.type === 'TaggedTemplateExpression' && node.tag.type === 'Identifier') callees.add(node.tag.start);
    if (node.type === 'Property' && node.shorthand) {
      const value = node.value.type === 'AssignmentPattern' ? node.value.left : node.value;
      shorthands.set(value.start, value.name);
    }
    return false;
  });
  const renamed = (ref: Reference, to: string): Edit => {
    const { start, end } = ref.identifier as unknown as Piece;
    const word = shorthands.get(start);
    return [start, end, word === undefined ? to : `${word}:${to}`];
  };
  /** How a later half says a name of its file: what it only calls it calls right there, and whatever else it does with it, it does with the one everybody has. */
  const said = (ref: Reference): Edit[] => {
    const one = ref.resolved!,
      [def] = one.defs,
      calls = callees.has(pos(ref));
    if (alone.has(one.name)) return [];
    if (def?.type === 'ImportBinding') {
      const spec = def.node as unknown as Piece,
        from = (def.parent as unknown as Piece).source.value as string;
      const name = spec.type === 'ImportNamespaceSpecifier' ? '*' : spec.type === 'ImportDefaultSpecifier' ? 'default' : (spec.imported.name ?? spec.imported.value);
      const as = calls && name !== '*' ? `$d_${one.name}` : one.name;
      imports.set(as, { from, name, as });
      return as === one.name ? [] : [renamed(ref, as)];
    }
    if (calls && directs.has(one.name)) return [];
    own.add(one.name);
    return directs.has(one.name) ? [renamed(ref, `$s_${one.name}`)] : [];
  };

  const later: string[] = [];
  const edits: Edit[] = [];
  const textOf = ({ fn, refs, open }: Pick<Moved, 'fn' | 'refs' | 'open'>): string => {
    const swaps = refs.flatMap((ref) => {
      const one = ref.resolved!;
      if (one.scope === file) return fn.up === null && fn.node.id?.name === one.name && callees.has(pos(ref)) ? [] : said(ref);
      if (!open.has(one.name)) return [];
      return [renamed(ref, callees.has(pos(ref)) ? `(0,$o.${one.name})` : `$o.${one.name}`)];
    });
    const text = edited(code, swaps, fn.node.start, fn.node.end);
    return fn.kind === 'method' ? `${fn.node.async ? 'async ' : ''}function${text}` : text;
  };
  for (const node of goes) {
    // Functions of theirs that wait as well need no line of their own here.
    const refs = inFile.filter((ref) => holds(node, pos(ref)));
    later.push(edited(code, refs.flatMap(said), node.start, node.end));
    edits.push([node.start, node.end, '']);
  }
  for (const one of moved) {
    const { fn, number, given, open } = one;
    if (inAlone(fn.node)) continue;
    const named = [...directs].find(([, it]) => it === one)?.[0];
    const text = textOf(one);
    const args = [...given, ...(open.size ? ['$o'] : [])];
    if (named) later.push(fn.kind === 'declaration' ? text : `const ${named} = ${text};`, `$put(${number}, ${named});`);
    else later.push(args.length ? `$make(${number}, (${args.join(', ')}) => (${text}));` : `$put(${number}, ${text});`);
    const ways = [...open].map(([name, sets]) => `get ${name}() { return ${name}; }${sets ? `, set ${name}($v) { ${name} = $v; }` : ''}`);
    const call = args.length ? `$made(${[number, ...given, ...(open.size ? [`{ ${ways.join(', ')} }`] : [])].join(', ')})` : `$got(${number})`;
    const key = fn.kind === 'method' ? code.slice(fn.parent.key.start, fn.parent.key.end) : '';
    const line =
      fn.kind === 'arrow'
        ? `(...$a) => ${call}(...$a)`
        : `${key || `function ${fn.node.id?.name ?? ''}`}(...$a) { return ${call}.apply(this, $a); }`;
    const [start, end] = fn.kind === 'method' ? [fn.parent.start, fn.parent.end] : [fn.node.start, fn.node.end];
    edits.push([start, end, line]);
  }
  const names = [...directs.keys()];
  const taken = [...own].map((name) => `$_${name} as ${directs.has(name) ? `$s_${name}` : name}`);
  edits.push([0, 0, `import { $got, $half, $made } from ${JSON.stringify(HALF)};\n`]);
  const gives = own.size ? `export { ${[...own].map((name) => `${name} as $_${name}`).join(', ')} };\n` : '';
  edits.push([code.length, code.length, `\n${gives}$half(() => import(${JSON.stringify(id + LATER)}));\n`]);
  return {
    first: edited(code, edits),
    later: [
      `import { $make, $put } from ${JSON.stringify(HALF)};`,
      ...(taken.length ? [`import { ${taken.join(', ')} } from ${JSON.stringify(id)};`] : []),
      ...later,
      ...(names.length ? [`export { ${names.map((name) => `${name} as $d_${name}`).join(', ')} };`] : []),
    ].join('\n'),
    direct: new Set(names.filter((name) => exported.has(name) && !renames.has(name))),
    imports: [...imports.values()],
  };
}

/** `list`: what waits. `note`: builds the app so that it writes down what runs instead, for `speed/later.mjs`. */
export function later({ list, note = false }: { readonly list: List; readonly note?: boolean }): Plugin[] {
  const cut = new Map<string, Halves>();
  const numbers = new Map<string, number>();
  let next = 0;
  for (const name of Object.keys(list).sort()) {
    numbers.set(name, next);
    next += list[name]!.length;
  }
  const nameOf = (id: string): string | null => (OURS.test(id) && (note || !WHOLE.test(id) || process.env.LATER_ALL) ? path.relative(ROOT, id) : null);
  return [
    {
      name: 'intafaced:later-half',
      apply: 'build',
      resolveId: (id) => (id.endsWith(LATER) && path.isAbsolute(id) ? id : null),
      async load(id) {
        if (!id.endsWith(LATER)) return null;
        const of = id.slice(0, -LATER.length);
        await this.load({ id: of });
        const half = cut.get(of);
        if (!half?.later) return 'export {};';
        const lines = await Promise.all(
          half.imports.map(async ({ from, name, as }) => {
            const source = (await this.resolve(from, of))?.id ?? from;
            const direct = as.startsWith('$d_') && nameOf(source) && list[nameOf(source)!];
            if (direct) await this.load({ id: source });
            const there = direct && cut.get(source)?.direct.has(name);
            const where = JSON.stringify(there ? source + LATER : from);
            return name === '*' ? `import * as ${as} from ${where};` : `import { ${there ? `$d_${name}` : name} as ${as} } from ${where};`;
          }),
        );
        return { code: `${lines.join('\n')}\n${half.later}`, moduleType: 'js', moduleSideEffects: true };
      },
    },
    {
      name: 'intafaced:later',
      apply: 'build',
      enforce: 'post',
      transform(code, id) {
        const name = nameOf(id);
        if (!name || !(note || list[name])) return null;
        const ast = this.parse(code) as unknown as Piece;
        if (note) return { code: noted(code, ast, name), map: null };
        const half = halves(code, ast, id, list[name]!, numbers.get(name)!);
        cut.set(id, half);
        return half.later ? { code: half.first, map: null } : null;
      },
      generateBundle(_, bundle) {
        if (!note) return;
        const files = Object.values(bundle).filter((one) => one.type === 'chunk');
        /** What a file of the app brings with it at once. */
        const with_ = (part: RegExp): Set<string> => {
          const found = new Set<string>();
          const add = (one: (typeof files)[number] | undefined): void => {
            if (!one || found.has(one.fileName)) return;
            found.add(one.fileName);
            for (const file of one.imports) add(files.find(({ fileName }) => fileName === file));
          };
          files.filter((one) => one.moduleIds.some((id) => part.test(id))).forEach(add);
          return found;
        };
        const eager = with_(/\/src\/(app\/next-door\.ts|next\/boot\.tsx|next\/ui\/(desk|glass|phone|door)\/index\.tsx)$/);
        // The picture before the app stands there before any file of it, and has no second half.
        const before = with_(/\/src\/(main\.tsx|next\/frame\/(last-)?run\.ts)$/);
        const names = files
          .filter((one) => eager.has(one.fileName) && !before.has(one.fileName))
          .flatMap((one) => one.moduleIds.flatMap((id) => nameOf(id) ?? []));
        this.emitFile({ type: 'asset', fileName: 'eager.json', source: JSON.stringify(names) });
      },
    },
  ];
}

/** The same code, which writes down each of its functions the first time it runs. */
function noted(code: string, ast: Piece, name: string): string {
  const all = functionsOf(ast).filter(({ free, node }) => free && node.end - node.start >= LEAST);
  const edits = all.flatMap(({ node, name: fn }): Edit[] => {
    const words = `globalThis.__ran?.add(${JSON.stringify(`${name}#${fn}`)})`;
    const { start, end, type } = node.body as Piece;
    return type === 'BlockStatement' ? [[start + 1, start + 1, `${words};`]] : [[start, start, `(${words},`], [end, end, ')']];
  });
  return `${edited(code, edits)}\nglobalThis.__all?.push(${JSON.stringify([name, all.map((one) => one.name)])});`;
}
