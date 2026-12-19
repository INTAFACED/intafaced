export function tokenEnds(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
    return Number.isFinite(payload?.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export const KEEP_MARGIN_MS = 120_000;

export function keptSession(signIn, { now = () => Date.now(), marginMs = KEEP_MARGIN_MS } = {}) {
  let held = null;
  let pending = null;
  const fetchOne = async () => {
    const fresh = await signIn();
    if (!fresh) throw new Error('the sign-in gave no access token');
    const ends = tokenEnds(fresh);
    held = ends === null ? null : { token: fresh, ends };
    return fresh;
  };
  const token = async () => {
    if (held && held.ends - marginMs > now()) return held.token;
    pending ??= fetchOne().finally(() => {
      pending = null;
    });
    return pending;
  };
  token.drop = () => {
    held = null;
  };
  return token;
}
