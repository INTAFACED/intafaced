import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * True when the module at `moduleUrl` (its `import.meta.url`) is the script node was started with. `file://` + the
 * path is not that URL on Windows (`C:\\…` against `file:///C:/…`), behind a symlink or with a space in the path, and
 * a script whose check never matches exits 0 having done nothing (#16310).
 */
export function isEntry(moduleUrl, argv1 = process.argv[1], windows = process.platform === 'win32') {
  if (!argv1) return false;
  let path = argv1;
  try {
    path = realpathSync(argv1);
  } catch {}
  const url = pathToFileURL(path, { windows }).href;
  return windows ? url.toLowerCase() === moduleUrl.toLowerCase() : url === moduleUrl;
}
