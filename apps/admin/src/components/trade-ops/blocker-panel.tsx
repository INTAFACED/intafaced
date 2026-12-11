'use client';

import { EmptyState } from '@intafaced/ui';
import type { Blocker, Outcome } from '@/lib/trade-ops/outcome';

export function BlockerPanel({ blocker, title, size = 'panel' }: { blocker: Blocker; title: string; size?: 'inline' | 'panel' | 'page' }) {
  return <EmptyState variant="refused" size={size} title={title} reason={blocker.text} code={`${blocker.owner} · ${blocker.need}`} />;
}

export function ReadProblem({ outcome, title }: { outcome: Exclude<Outcome<unknown>, { kind: 'ok' }>; title: string }) {
  if (outcome.kind === 'unknown') return <EmptyState variant="unavailable" size="panel" title={title} reason={outcome.message} />;
  if (outcome.blocker) return <BlockerPanel blocker={outcome.blocker} title={title} />;
  return <EmptyState variant="refused" size="panel" title={title} reason={outcome.message} code={outcome.code} />;
}
