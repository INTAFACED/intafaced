import { Icon, type IconName } from './icon.js';

/** `name` is the accessible name when the shown label alone would repeat another control's on the same page; it holds the label. */
export type QuickAction<Id extends string> = { id: Id; label: string; name?: string; icon: IconName; onPress: () => void };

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
  return (
    <div className={bare ? 'app-actions' : 'app-panel app-actions'} role="group" aria-label={label} data-count={actions.length}>
      {actions.map((a) => (
        <button
          key={a.id}
          type="button"
          className={a.id === lime ? 'app-act app-act--lime' : 'app-act'}
          aria-label={a.name}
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
