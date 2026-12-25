import type { Plug, Told } from '../../plug';
import { filteredAnswers, still } from '../../base/known';

export type { Told } from '../../plug';

/** The desk shows a single notice or a receipt. Neither displays all the answers. */
const NONE = still<readonly Told[]>({ is: 'known', value: [], at: 0 });
export const toldOf = (p: Plug) => filteredAnswers(p) ?? NONE;
