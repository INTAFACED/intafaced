import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function isEntry(moduleUrl, argv1 = process.argv[1], windows = process.platform === 'win32') {
  if (!argv1) return false;
  let path = argv1;
  try {
    path = realpathSync(argv1);
  } catch {}
  const url = pathToFileURL(path, { windows }).href;
  return windows ? url.toLowerCase() === moduleUrl.toLowerCase() : url === moduleUrl;
}
