import type { Plugin } from 'vite';

export function stripContractsSource(
  id: string,
  code: string,
  options?: { stripInput?: boolean; neighbour?: (file: string) => ReadonlySet<string> },
): string | null;
export function stripContracts(env?: Record<string, string | undefined>): Plugin;
