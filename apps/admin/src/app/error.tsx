'use client';

import { RouteBoundary } from '@/components/route-boundary';

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteBoundary kind="error" digest={error.digest} onRetry={reset} />;
}
