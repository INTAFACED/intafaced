import { AsyncLocalStorage } from 'node:async_hooks';

export const spans = new AsyncLocalStorage<{ start: number; venue: (string | number)[][] }>();
