export function submitProps({ disabled, changed, refused = false }: { disabled: boolean; changed: boolean; refused?: boolean }) {
  return { disabled, 'data-primary': changed && !disabled && !refused ? ('true' as const) : ('false' as const) };
}
