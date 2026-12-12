import type { CSSProperties } from 'react';
import { Icon, type IconName } from './icon.js';

export type QuickAction<Id extends string> = { id: Id; label: string; accessibleName?: string; icon: IconName; onPress: () => void };

export function QuickActions<Id extends string>({
  actions,
  lime,
  bare = false,
  label = 'Quick actions',
}: {
  actions: readonly QuickAction<Id>[];
  lime?: Id;
  bare?: boolean;
  label?: string;
}) {
  if (actions.length > 4) throw new RangeError('at most four quick actions');
  const count: CSSProperties & { '--app-n': number } = { '--app-n': actions.length };
  return (
    <div
      className={bare ? 'app-actions' : 'app-panel app-actions'}
      role="group"
      aria-label={label}
      data-count={actions.length}
      style={count}
    >
      {actions.map((a) => (
        <button
          key={a.id}
          type="button"
          className={a.id === lime ? 'app-act app-act--lime' : 'app-act'}
          aria-label={a.accessibleName}
          onClick={a.onPress}
        >
          <span className="app-act__disc">
            <Icon name={a.icon} />
          </span>
          {a.label}
        </button>
      ))}
    </div>
  );
}
