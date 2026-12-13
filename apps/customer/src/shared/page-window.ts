export function pageWindow(): Window | null {
  return typeof window === 'undefined' ? null : window;
}
