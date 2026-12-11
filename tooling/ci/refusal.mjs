export function refusalDetail(headers, text) {
  const parts = [];
  let message = '';
  try {
    message = JSON.parse(text)?.message ?? '';
  } catch {
    message = text ?? '';
  }
  message = String(message).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (message) parts.push(`GitHub: ${message}`);
  const h = (k) => headers?.get?.(k) ?? null;
  const remaining = h('x-ratelimit-remaining');
  const reset = Number(h('x-ratelimit-reset'));
  if (remaining !== null) {
    parts.push(
      `rate limit remaining ${remaining}${Number.isFinite(reset) && reset > 0 ? `, resets ${new Date(reset * 1000).toISOString()}` : ''}`,
    );
  }
  if (h('retry-after') !== null) parts.push(`retry-after ${h('retry-after')}s`);
  if (h('x-github-request-id') !== null) parts.push(`request ${h('x-github-request-id')}`);
  return parts.length ? ` (${parts.join('; ')})` : '';
}

export function budgetSpentUntil(status, headers) {
  if (status !== 403 && status !== 429) return null;
  const h = (k) => headers?.get?.(k) ?? null;
  const reset = Number(h('x-ratelimit-reset'));
  if (h('x-ratelimit-remaining') !== '0' || !Number.isFinite(reset) || reset <= 0) return null;
  return new Date(reset * 1000).toISOString();
}
