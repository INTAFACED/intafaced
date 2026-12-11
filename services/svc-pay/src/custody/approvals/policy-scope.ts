import { CustodyTaskExecutionError } from './errors.js';
import type { TaskExecutor } from './service.js';

export function policyScopeApplier(appliers: Readonly<Record<string, TaskExecutor>>): TaskExecutor {
  return async (task) => {
    const kind = task.payload.kind;
    const run = typeof kind === 'string' ? appliers[kind] : undefined;
    if (!run) throw new CustodyTaskExecutionError('custody_policy.kind_unknown', `no applier for policy kind ${JSON.stringify(kind)}`);
    await run(task);
  };
}
