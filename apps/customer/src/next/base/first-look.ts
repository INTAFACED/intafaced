import type { CopyPart } from '../plug/copy.ts';

// A request can come from Home itself or from another room before Home mounts.
// It carries no account data and lasts only until the requested screen opens.
const requests = new WeakMap<CopyPart, true | (() => void)>();

export function firstLook(copy: CopyPart, home: () => void): void {
  const open = requests.get(copy);
  if (typeof open === 'function') open();
  else requests.set(copy, true);
  home();
}

export function onFirstLook(copy: CopyPart, open: () => void): () => void {
  if (requests.get(copy) === true) open();
  requests.set(copy, open);
  return () => {
    if (requests.get(copy) === open) requests.delete(copy);
  };
}
