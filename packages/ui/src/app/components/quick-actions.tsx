import { Icon, type IconName } from './icon.js';

export type QuickAction<Id extends string> = { id: Id; label: string; icon: IconName; onPress: () => void };

/**
 * Up to four quick actions in one hairline-divided panel. `lime` names the one that is the screen's lime key;
 * on a laptop the bar's Trade key takes that place, so it goes grey there.
 */
export function QuickActions<Id extends string>({ actions, lime }: { actions: readonly QuickAction<Id>[]; lime?: Id }) {
  if (actions.length > 4) throw new RangeError('at most four quick actions');
  return (
    <div className="app-panel app-actions" role="group" aria-label="Quick actions" data-count={actions.length}>
      {actions.map((a) => (
        <button key={a.id} type="button" className={a.id === lime ? 'app-act app-act--lime' : 'app-act'} onClick={a.onPress}>
          <span className="app-act__disc">
            <Icon name={a.icon} />
          </span>
          {a.label}
        </button>
      ))}
    </div>
  );
}
