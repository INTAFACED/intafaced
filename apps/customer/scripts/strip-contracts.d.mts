import type { Plugin } from 'vite';

export function stripContractsSource(id: string, code: string, options?: { stripInput?: boolean }): string | null;
export function stripContracts(env?: Record<string, string | undefined>): Plugin;
export function stripRoomNotesSource(id: string, code: string): string | null;
export function stripRoomNotes(env?: Record<string, string | undefined>): Plugin;
