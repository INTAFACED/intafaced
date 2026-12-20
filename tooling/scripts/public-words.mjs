export function publicWords(publicOrigin, value) {
  if (!publicOrigin) return value;
  return value.replace(/\bTEST: (\p{L})/gu, (_, first) => first.toUpperCase());
}
