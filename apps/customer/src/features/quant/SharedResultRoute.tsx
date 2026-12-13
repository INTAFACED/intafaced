import { SharedResult } from './shared-result/SharedResultRoom';

function shareToken(path: string): string | null {
  const segment = /^\/quant\/share\/([^/]+)$/.exec(path)?.[1];
  if (!segment) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export default function SharedResultRoute({ path }: { path: string }) {
  const token = shareToken(path);
  return token ? <SharedResult key={token} token={token} /> : null;
}
