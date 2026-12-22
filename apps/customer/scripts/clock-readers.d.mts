export const PACKAGE_ROOT: string;
export function readers(): string[];
export function listed(file: string): boolean;
export function clockAhead(env?: Record<string, string | undefined>): boolean;
export function aheadFiles(): string[];
export function clockTests(
  env?: Record<string, string | undefined>,
): { include: string[]; passWithNoTests: true } | { setupFiles: string[] };
