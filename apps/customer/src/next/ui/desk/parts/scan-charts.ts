/** A named scan keeps the intervals and studies of the independent charts, never their markets or anything from the ticket. */
import { isRecord } from '@intafaced/contracts/guards';
import type { Store } from '../boxes/store';
import { readInterval } from '../chart/steps';
import { fit, INKS, studyOf, type Ink, type Used } from '../chart/own-studies';

export interface ScanChart {
  step: string;
  studies: readonly Used[];
}

function study(raw: unknown): Used | null {
  if (!isRecord(raw)) return null;
  const { id, key, p, ink, hidden } = raw,
    def = typeof id === 'string' && studyOf(id);
  if (!def || typeof key !== 'string' || !key || !Array.isArray(p) || p.length !== def.inputs.length) return null;
  if (!def.inputs.every((input, i) => typeof p[i] === 'number' && fit(input, String(p[i])) === p[i])) return null;
  return {
    id: def.id,
    key,
    p: p as number[],
    ...(INKS.includes(ink as Ink) ? { ink: ink as Ink } : {}),
    ...(hidden === true ? { hidden } : {}),
  };
}

/** An unreadable setup must not silently turn into a different one. */
export function chartSettings(raw: unknown): ScanChart[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > 16) return undefined;
  const result: ScanChart[] = [];
  for (const one of raw as unknown[]) {
    if (!isRecord(one)) return undefined;
    const step = one['step'] ?? '1h',
      studies = one['studies'] ?? [];
    if (typeof step !== 'string' || readInterval(step) !== step || !Array.isArray(studies)) return undefined;
    const checked = studies.map(study).filter((x) => x !== null);
    if (new Set(checked.map((x) => x.key)).size !== studies.length) return undefined;
    result.push({ step, studies: checked });
  }
  return result;
}

export function settingsHere(store: Store): ScanChart[] | undefined {
  const { desk } = store.read();
  return chartSettings(store.beside().map((id) => desk.boxes[id]!.chosen ?? {}));
}
