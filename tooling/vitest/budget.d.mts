export declare function workspaceExternalDeps(cwd?: string): { server: { deps: { external: RegExp[] } } };
export declare const TEST_BUDGET: Readonly<{
  testTimeout: number;
  hookTimeout: number;
  pool: 'forks' | 'threads';
  maxWorkers?: number;
  execArgv?: string[];
  reporters?: string[];
  globalSetup: string[];
  server: { deps: { external: RegExp[] } };
}>;
export declare function nodeStorageOff(version?: string): { execArgv?: string[] };
export declare function workerExecArgv(version?: string, env?: Record<string, string | undefined>): string[];
export declare function workerPool(budget?: { execArgv?: readonly string[] }): 'forks' | 'threads';
