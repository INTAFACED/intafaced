export declare const MOCKED_DIST_BY_PKG: Readonly<Record<string, readonly string[]>>;
export declare function workspaceExternalDeps(cwd?: string): { server: { deps: { external: RegExp[] } } };
export declare const TEST_BUDGET: Readonly<{
  testTimeout: number;
  hookTimeout: number;
  maxWorkers?: number;
  execArgv?: string[];
  reporters?: string[];
  server: { deps: { external: RegExp[] } };
}>;
export declare function nodeStorageOff(version?: string): { execArgv?: string[] };
export declare function workerPool(budget?: { execArgv?: readonly string[] }): 'forks' | 'threads';
