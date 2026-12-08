import type { Plugin } from 'vite';

export type CopySplit = {
  /** null for an area's cut: its languages move with the catalog that gathers it (gatheredSplits). */
  namespace: string | null;
  languages: Record<string, Record<string, unknown>>;
  late: Record<string, string[]>;
  edits: [start: number, end: number, text: string][];
  /** A gathered catalog's or an area's split: the source it was read from, the only one it applies to. */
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
export function copyLanguages(): Plugin;
