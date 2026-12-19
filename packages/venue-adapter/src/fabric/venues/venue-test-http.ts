import type { HttpResponse } from '../transport.js';
export const json = (status: number, body: unknown): HttpResponse => ({ status, body, header: () => null });
