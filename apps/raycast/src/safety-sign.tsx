import { Icon, LaunchType, MenuBarExtra, launchCommand, open } from '@raycast/api';
import { useAnswer } from './ui/use-answer';
import { clock, pageOf } from './words';

/** Three shapes, not three colours: a circle while nothing needs the person, a warning sign when a trade does, a question mark when I can't tell. */
const SIGNS = { yes: Icon.Circle, no: Icon.Warning, 'cant tell': Icon.QuestionMarkCircle } as const;

export default function SafetySign() {
  const { shown, loading } = useAnswer();
  const safe = shown?.is === 'told' ? shown.told.safe : null;
  const [title, why] =
    shown === null
      ? ['Looking…', null]
      : shown.is === 'no address'
        ? ['Paste your public address once', null]
        : shown.is === 'no answer'
          ? ['I can’t tell', shown.words]
          : [`${shown.told.safe.words}, at ${clock(shown.told.at)}`, shown.told.safe.why];
  return (
    <MenuBarExtra icon={SIGNS[safe?.is ?? 'cant tell']} tooltip={why ?? title} isLoading={loading}>
      <MenuBarExtra.Item
        title={title}
        subtitle={why ?? undefined}
        onAction={() => launchCommand({ name: 'am-i-safe', type: LaunchType.UserInitiated })}
      />
      {shown?.is === 'told' && <MenuBarExtra.Item title="Open in INTAFACED" onAction={() => open(pageOf(shown.address))} />}
    </MenuBarExtra>
  );
}
