export type DeclaredRoute = { method: string; path: string; access: string; scopes: string[]; file: string };

export const isRouteSource = (file: string) => !file.endsWith('.test.ts') && !file.endsWith('.test-harness.ts');

export function tradeDeclarations(files: readonly { file: string; text: string }[]): DeclaredRoute[] {
  const sources = files.map(({ file, text }) => ({
    file,
    source: text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''),
  }));
  const constants = new Map(
    sources.flatMap(({ source }) => [...source.matchAll(/const (\w+_PATH) = '([^']+)'/g)].map((m) => [m[1]!, m[2]!] as const)),
  );
  const registration =
    /\bapp\.(get|post|put|delete|patch)(?:<[^(]*?>)?\(\s*([^,]+?),\s*(?:\{\s*\.\.\.)?(publicRead|publicWrite|privateRead|privateWrite|orderRead|orderWrite|internalRoute|privateWith\(([^)]*)\))/g;
  const declared: DeclaredRoute[] = [];
  for (const { file, source } of sources) {
    const loop = /for \(const path of \[([^\]]+)\]\) \{/.exec(source);
    const loopPaths = loop ? [...loop[1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!) : [];
    for (const match of source.matchAll(registration)) {
      const raw = match[2]!.trim();
      const template = /^`\$\{(\w+)\}([^`]*)`$/.exec(raw);
      const paths =
        raw === 'path'
          ? loopPaths
          : [/^'([^']*)'$/.exec(raw)?.[1] ?? constants.get(raw) ?? (template ? `${constants.get(template[1]!)}${template[2]}` : raw)];
      const kind = match[3]!;
      const access = kind.startsWith('public') ? 'public' : kind === 'internalRoute' ? 'internal' : 'private';
      const scopes =
        kind === 'internalRoute'
          ? []
          : match[4] !== undefined
            ? [...match[4].matchAll(/'([^']+)'/g)].map((m) => m[1]!)
            : [kind.endsWith('Read') ? 'trade:read' : 'trade:write'];
      for (const path of paths) declared.push({ method: match[1]!.toUpperCase(), path, access, scopes, file });
    }
  }
  return declared;
}

export const declarationKey = (route: { method: string; path: string; access: string; scopes: readonly string[] }) =>
  `${route.method} ${route.path} ${route.access} ${route.scopes.join('+')}`;
