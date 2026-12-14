export function plainCode(code: string): string {
  if (!/^[a-z0-9]+(?:_[a-z0-9]+)+$/i.test(code)) return code;
  const words = code.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
