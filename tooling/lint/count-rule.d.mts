export interface Counted {
  total: number;
  files: Record<string, number>;
}

export function countOf(diagnostics: unknown[], rule: string): Counted;
export interface Strict {
  strict?: boolean;
}
export interface CountedStrict extends Counted {
  checked: string[];
}

export function countRule(rule: string, paths: string[], options: { strict: true }): CountedStrict;
export function countRule(rule: string, paths: string[], options?: Strict): Counted;
export function countPlanted(rule: string, files: Record<string, string>, options: { strict: true }): CountedStrict;
export function countPlanted(rule: string, files: Record<string, string>, options?: Strict): Counted;
