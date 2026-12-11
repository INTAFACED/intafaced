const READ_TOLERANT_MODULES: ReadonlySet<string> = new Set(['academy', 'blueprint', 'indexer', 'quant', 'support', 'tax', 'notify']);

export function authorityTimeoutFor(
  method: string,
  module: string,
  env: { EDGE_AUTHORITY_STRICT_TIMEOUT_MS: number; EDGE_AUTHORITY_READ_TIMEOUT_MS: number },
): number {
  const read = method === 'GET' || method === 'HEAD';
  return read && READ_TOLERANT_MODULES.has(module) ? env.EDGE_AUTHORITY_READ_TIMEOUT_MS : env.EDGE_AUTHORITY_STRICT_TIMEOUT_MS;
}
