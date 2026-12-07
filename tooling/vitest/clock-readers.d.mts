// Types for clock-readers.mjs, so a package's vitest.config.ts typechecks its import.
export const ROOT: string;
export const LIST: string;
export const SETUP: string;
export const READS_ENV: string;
export function clockAhead(env?: Record<string, string | undefined>): boolean;
export function packageDir(where: string): string;
export function vitestOnly(dir: string): boolean;
export function readers(dir: string): string[] | null;
export function clockTests<T extends object>(configUrl: string, test?: T, env?: Record<string, string | undefined>): T;
export function listed(dir: string, file: string): boolean;
export function listText(files: string[]): string;
export function save(dir: string, files: string[]): number;
export function readersOf(
  dir: string,
  reads: { file: string; why: string }[],
  report: { testResults?: { name: string; status: string; assertionResults?: { status: string }[] }[] },
): string[];
export function target(args: unknown[]): { path: string } | { port: number; host?: string };
