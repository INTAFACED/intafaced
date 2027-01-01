import type { Plugin } from 'vite';
export function shopPluginFiles(): readonly (readonly [name: string, text: string])[];
export function shopPlugin(): Plugin;
