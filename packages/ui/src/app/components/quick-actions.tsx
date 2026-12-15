import { stepFocus } from '../../components/step-focus.js';
import { Plane } from './collection.js';
import { Icon, type IconName } from './icon.js';
import { linkPress } from './link-press.js';

export type QuickAction<Id extends string> = {
  id: Id;
  label: string;
  accessibleName?: string;
  icon: IconName;
  href?: string;
  tone?: 'default' | 'lime' | 'danger';
  disabled?: boolean;
  onPress: () => void;
};

export function ActionBar<Id extends string>({
  actions,
  label = 'Quick actions',
}: {
  actions: readonly QuickAction<Id>[];
  label?: string;
}) {
  if (!actions.length) return null;
  return (
    <Plane
      role="group"
      data-layer="glass"
      aria-label={label}
      className="app-actionbar"
      onKeyDown={(event) => stepFocus(event, 'button:enabled, a[href]', 'row')}
    >
      {actions.map((a, i) => {
        const cls = a.tone === 'danger' ? 'app-act--danger' : a.tone === 'lime' || (!a.tone && i === 0) ? 'app-act--lime' : undefined;
        const body = (
          <>
            <Icon name={a.icon} />
            <span>{a.label}</span>
          </>
        );
        return a.href && !a.disabled ? (
          <a key={a.id} className={cls} aria-label={a.accessibleName} href={a.href} onClick={linkPress(a.onPress)}>
            {body}
          </a>
        ) : (
          <button key={a.id} className={cls} type="button" disabled={a.disabled} aria-label={a.accessibleName} onClick={a.onPress}>
            {body}
          </button>
        );
      })}
    </Plane>
  );
}
