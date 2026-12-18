import { format, resolveConfig } from 'prettier';
import { renderAppCss } from './tokens.js';

export async function formattedAppCss(target: string): Promise<string> {
  const options = (await resolveConfig(target)) ?? {};
  return format(renderAppCss(), { ...options, filepath: target });
}
