// Public waitlist and enquiry procedures use the edge's JSON tRPC endpoints.
function refusal(status, body) {
  const error = body?.error;
  const code = error?.data?.code;
  const failure = (reason, message) => ({ ok: false, reason, status, message, data: null, intafacedCode: null });

  if (body?.code === 'edge.no_route') return failure('not_routed', 'svc-edge has no route for this module');
  if (body?.code === 'edge.upstream_unavailable') return failure('unreachable', 'The service behind the edge did not answer');
  if (status === 404 && error === 'Not Found') return failure('not_mounted', body.message || 'The service does not serve this path');

  const message = typeof error?.message === 'string' && error.message ? error.message : 'Request failed';
  if (code === 'NOT_FOUND' && message.startsWith('No procedure found on path')) return failure('not_mounted', message);
  if (code === 'UNAUTHORIZED' || status === 401) return failure('unauthorized', message);
  if (code === 'FORBIDDEN' || status === 403) {
    if (error?.data?.intafacedCode === 'scope.denied') return failure('scope_denied', message);
    if (/verification tier/i.test(message)) return failure('tier_required', message);
    return failure('forbidden', message);
  }
  if (message === 'Request failed' && typeof body?.message === 'string' && body.message) return failure('error', body.message);
  return failure('error', message);
}

async function send(url, options) {
  let response;
  try {
    response = await fetch(url, { ...options, headers: { 'content-type': 'application/json' } });
  } catch {
    return { ok: false, reason: 'unreachable', status: 0, message: 'Could not reach svc-edge', data: null };
  }

  const body = await response.json().catch(() => null);
  if (response.ok && body?.result) {
    return { ok: true, reason: 'ok', status: response.status, data: body.result.data };
  }
  return refusal(response.status, body);
}

export function query(module, procedure, input) {
  const params = input == null ? '' : '?input=' + encodeURIComponent(JSON.stringify(input));
  return send(`/api/${module}/trpc/${procedure}${params}`, { method: 'GET' });
}

export function mutate(module, procedure, input = {}) {
  return send(`/api/${module}/trpc/${procedure}`, { method: 'POST', body: JSON.stringify(input) });
}
