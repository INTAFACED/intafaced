export declare const TEST_BUDGET: Readonly<{
  pool: 'threads';
  testTimeout: number;
  hookTimeout: number;
  maxWorkers?: number;
  execArgv?: string[];
  reporters?: string[];
}>;
export declare function nodeStorageOff(version?: string): { execArgv?: string[] };
