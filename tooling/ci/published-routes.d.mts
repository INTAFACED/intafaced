export function declaredRoutes<Route>(
  root: string,
  parser: {
    isRouteSource(file: string): boolean;
    tradeDeclarations(files: readonly { file: string; text: string }[]): Route[];
  },
): Route[];
