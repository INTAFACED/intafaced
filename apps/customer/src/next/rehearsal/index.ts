import type { ComponentType } from 'react';
import type { Read } from './room-01';

/**
 * A rehearsal of the road to the beta, with a change as wide as the new desk. It is closed again and never merged. The
 * rooms draw nothing until somebody opens one, and nobody does.
 */
export const rooms = import.meta.glob<{ default: ComponentType<{ read: Read }> }>('./room-*/index.tsx');
export const pictures = import.meta.glob<string>('./pictures/*.{webp,png}', { query: '?url', import: 'default' });
