import type { CSSProperties } from 'react';
import { Icon, type IconName } from './icon.js';
import { linkPress } from './link-press.js';

export type QuickAction<Id extends string> = {
  id: Id;
  label: string;
  accessibleName?: string;
  icon: IconName;
  href?: string;
  tone?: 'default' | 'lime' | 'danger';
  onPress: () => void;
};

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
      className={bare ? 'app-actions app-actions--bare' : 'app-panel app-actions'}
      role="group"
      aria-label={label}
      data-count={actions.length}
      style={count}
    >
      {actions.map((a) => {
        const tone = a.tone ?? (a.id === lime ? 'lime' : 'default');
        const cls = tone === 'lime' ? 'app-act app-act--lime' : tone === 'danger' ? 'app-act app-act--danger' : 'app-act';
        const inside = (
          <>
            <span className="app-act__disc">
              <Icon name={a.icon} />
            </span>
            {a.label}
          </>
        );
        return a.href ? (
          <a key={a.id} className={cls} aria-label={a.accessibleName} href={a.href} onClick={linkPress(a.onPress)}>
            {inside}
          </a>
        ) : (
          <button key={a.id} type="button" className={cls} aria-label={a.accessibleName} onClick={a.onPress}>
            {inside}
          </button>
        );
      })}
    </div>
  );
}
