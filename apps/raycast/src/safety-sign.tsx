import { Icon, LaunchType, MenuBarExtra, launchCommand, open } from '@raycast/api';
import { useAnswer } from './ui/use-answer';
import { pageOf, shortly } from './words';

/** Three shapes, not three colours: a circle while nothing needs the person, a warning sign when a trade does, a question mark when I can't tell. */
const SHAPES = { yes: Icon.Circle, no: Icon.Warning, 'cant tell': Icon.QuestionMarkCircle } as const;

export default function SafetySign() {
  const { shown, loading } = useAnswer(false);
  const safe = shown?.is === 'told' ? shown.told.safe : null;
  const [title, why] =
    shown === null
      ? ['Looking…', null]
      : shown.is === 'no address'
        ? ['Paste your public address once', null]
        : shown.is === 'no answer' || shown.is === 'wait'
          ? [shown.is === 'wait' ? 'One moment' : 'I can’t tell', shown.words]
          : shortly(shown.told);
  return (
    <MenuBarExtra icon={SHAPES[safe?.is ?? 'cant tell']} tooltip={title} isLoading={loading}>
      <MenuBarExtra.Item
        title={title}
        subtitle={why ?? undefined}
        onAction={() => launchCommand({ name: 'am-i-safe', type: LaunchType.UserInitiated })}
      />
      {shown?.is === 'told' && <MenuBarExtra.Item title="Open in INTAFACED" onAction={() => open(pageOf(shown.address))} />}
    </MenuBarExtra>
  );
}
