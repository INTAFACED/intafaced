import { Action, ActionPanel, Detail, Icon, Keyboard } from '@raycast/api';
import type { Told } from '../engine/tell';
import { forget, keepKnown, kept } from '../keep';
import { failedText, pageOf, waitText } from '../words';
import { AddressForm } from './address-form';
import { useAnswer } from './use-answer';

/** One question, one answer. Everything around it is the same for all three. */
export function AnswerView({ text }: { text(told: Told): string }) {
  const { shown, loading, again } = useAnswer(true);
  if (shown?.is === 'no address') return <AddressForm onKept={() => void again()} />;
  const told = shown?.is === 'told' ? shown.told : null;
  return (
    <Detail
      isLoading={loading}
      markdown={
        shown === null ? '' : shown.is === 'told' ? text(shown.told) : shown.is === 'wait' ? waitText(shown.words) : failedText(shown.words)
      }
      actions={
        <ActionPanel>
          {shown?.is === 'told' && <Action.OpenInBrowser title="Open in INTAFACED" url={pageOf(shown.address)} />}
          {told && told.asks.length > 0 && (
            <Action
              title="I Know These Programs and Accounts"
              icon={Icon.Checkmark}
              onAction={async () => {
                await keepKnown([...new Set([...((await kept())?.known ?? []), ...told.asks])]);
                await again();
              }}
            />
          )}
          <Action title="Check Again" icon={Icon.ArrowClockwise} shortcut={Keyboard.Shortcut.Common.Refresh} onAction={again} />
          {shown?.is === 'told' && (
            <Action
              title="Use Another Address"
              icon={Icon.Person}
              onAction={async () => {
                await forget();
                await again();
              }}
            />
          )}
        </ActionPanel>
      }
    />
  );
}
