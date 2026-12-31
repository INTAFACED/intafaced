import type { Plugin } from 'vite';

export function stripJsonSchemaSource(id: string, code: string): string | null;
export function stripJsonSchema(): Plugin;
