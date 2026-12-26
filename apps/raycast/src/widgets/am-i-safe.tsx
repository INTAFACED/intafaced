import { Action, ActionPanel, Icon, LaunchType, Widget, launchCommand } from '@raycast/api';
import { useAnswer } from '../ui/use-answer';
import { shortly } from '../words';

/** The card at the top of Raycast, on a Mac and on Windows. It keeps its last answer on the screen, so it always says when that was true. */
export default function AmISafeCard() {
  const { shown, loading, again } = useAnswer(false);
  const [title, subtitle] =
    shown === null
      ? ['Am I safe?', 'Looking…']
      : shown.is === 'no address'
        ? ['Am I safe?', 'Press Enter and paste your public address once.']
        : shown.is === 'no answer' || shown.is === 'wait'
          ? [shown.is === 'wait' ? 'One moment' : 'I can’t tell', shown.words]
          : shortly(shown.told);
  return (
    <Widget.Status
      title={title}
      subtitle={subtitle}
      isLoading={loading}
      actions={
        <ActionPanel>
          <Action
            title="Open Answer"
            icon={Icon.Eye}
            onAction={() => launchCommand({ name: 'am-i-safe', type: LaunchType.UserInitiated })}
          />
          <Action title="Check Again" icon={Icon.ArrowClockwise} onAction={again} />
        </ActionPanel>
      }
    />
  );
}
