import { notFound, redirect } from 'next/navigation';
import { firstEnabledHref, isModuleEnabled, type ModuleId } from './modules';

export function requireModulePage(id: ModuleId, env: Record<string, string | undefined> = process.env): void {
  if (isModuleEnabled(id, env)) return;
  const target = firstEnabledHref(env);
  if (target) redirect(target);
  notFound();
}
