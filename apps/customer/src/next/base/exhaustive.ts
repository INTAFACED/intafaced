/** Compile-time exhaustiveness guard for closed unions. */
export function assertNever(value: never, label?: string): never {
  throw new Error(label ? `Unexpected ${label}: ${String(value)}` : `Unexpected value: ${String(value)}`);
}
