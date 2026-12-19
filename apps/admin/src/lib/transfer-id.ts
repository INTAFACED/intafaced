export function transferIdOf(raw: string | null): string | null {
  const id = raw?.trim() ?? '';
  return id.length >= 8 && id.length <= 64 && !/\p{Cc}/u.test(id) ? id : null;
}
