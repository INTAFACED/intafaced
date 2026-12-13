export function listenHost(env: NodeJS.ProcessEnv = process.env): string {
  return env.HTTP_HOST?.trim() || '0.0.0.0';
}
