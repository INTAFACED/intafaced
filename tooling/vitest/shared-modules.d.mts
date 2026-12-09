export declare function shareModules(
  configUrl: string,
  options?: { isolated?: Record<string, string>; off?: boolean; env?: Record<string, string | undefined> },
): { projects?: Array<{ extends: true; test: { name: string; isolate?: boolean; exclude: string[] } }> };
