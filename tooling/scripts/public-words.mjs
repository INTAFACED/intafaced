export function publicWords(publicOrigin, value) {
  if (!publicOrigin) return value;
  return value.replace(/\bTEST: (\p{L})/gu, (_, first) => first.toUpperCase());
}

export function publicName(publicOrigin, name) {
  if (!publicOrigin) return name;
  const m = /^TEST (\p{L})(.*)$/su.exec(name);
  return m ? `${m[1].toUpperCase()}${m[2]} (test)` : publicWords(publicOrigin, name);
}

export function publicCopy(publicOrigin, value) {
  if (!publicOrigin) return value;
  if (typeof value === 'string') return publicName(publicOrigin, value);
  if (Array.isArray(value)) return value.map((v) => publicCopy(publicOrigin, v));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, publicCopy(publicOrigin, v)]));
  return value;
}

export const stackPublicOrigin = (env = process.env) => env.LOCAL_STACK_PUBLIC_ORIGIN?.trim() || null;
