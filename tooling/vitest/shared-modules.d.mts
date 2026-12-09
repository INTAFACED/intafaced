export declare function sharedTestFiles(configUrl: string, options?: { env?: Record<string, string | undefined> }): string[];
export declare function shareModules(
  configUrl: string,
  options?: { env?: Record<string, string | undefined> },
): { projects?: Array<{ extends: true; test: { name: string; isolate?: boolean; exclude: string[] } }> };
