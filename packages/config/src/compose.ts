export function composeServiceBlock(compose: string, service: string): string {
  const lines = compose.split('\n');
  const header = `  ${service}:`;
  const start = lines.findIndex((line) => line.trimEnd() === header);
  if (start < 0) throw new Error(`${service} service block missing from the compose file`);
  let end = start + 1;
  while (end < lines.length && (lines[end]!.trim() === '' || lines[end]!.startsWith('   '))) end += 1;
  while (end > start + 1 && lines[end - 1]!.trim() === '') end -= 1;
  return lines.slice(start, end).join('\n') + (end < lines.length ? '\n' : '');
}
