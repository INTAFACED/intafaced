export const PACKAGE_ROOT: string;
export function readers(): string[];
export function listed(file: string): boolean;
export function clockAhead(env?: Record<string, string | undefined>): boolean;
export function aheadFiles(kind: 'app' | 'render'): string[];
export function clockTests(
  kind: 'app' | 'render',
  env?: Record<string, string | undefined>,
  also?: string[],
): { include: string[]; passWithNoTests: true } | { setupFiles: string[] };
