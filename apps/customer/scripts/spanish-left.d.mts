import type { Said } from '../src/next/speech/app/says.ts';

export function textsOf(code: string, file: string): { text: string; line: number; drawn: boolean }[];
export function isSaid(text: string, said: Said, file?: string): boolean;
