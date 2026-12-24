import type { Plugin } from 'vite';

export type CopySplit = {
  namespace: string | null;
  languages: Record<string, Record<string, unknown>>;
  late: Record<string, string[]>;
  edits: [start: number, end: number, text: string][];
  source?: string;
};
export function splitCopy(file: string, code: string): CopySplit[];
export function withoutLanguages(code: string, splits: CopySplit[]): string;
export function copySplits(src: string): Map<string, CopySplit[]>;
export function languageFiles(
  moduleIds: readonly string[],
  splits: Map<string, CopySplit[]>,
): { files: Record<string, [name: string, source: string]>; namespaces: string[] } | null;
export function languageLine(made: { files: Record<string, [name: string, source: string]>; namespaces: string[] }): string;
export type CopySplitsCache = Map<string, Promise<Map<string, CopySplit[]>>>;
export function copyLanguages(options?: { cache?: CopySplitsCache }): Plugin;
