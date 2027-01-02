import type { ComponentProps } from 'react';
import { later } from '../../columns/later.tsx';

/** What two of the lists of the bar above hold. They lie behind a press, so they come with what else a press can open (`WAY_OUT`). */
export const Held = later<ComponentProps<typeof import('./DeskLists').Held>>(() => import('./DeskLists').then((m) => m.Held));
