import { Action, ActionPanel, Form } from '@raycast/api';
import { useState } from 'react';
import { keepAddress } from '../keep';

/** Asked once. Only a public address is taken. A private key or secret words are refused and leave the field at once. */
export function AddressForm({ onKept }: { onKept(): void }) {
  const [text, write] = useState('');
  const [wrong, warn] = useState<string>();
  return (
    <Form
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Save Address"
            onSubmit={async () => {
              const words = await keepAddress(text);
              if (words === null) return onKept();
              write('');
              warn(words);
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="address"
        title="Public address"
        placeholder="0x…"
        value={text}
        error={wrong}
        onChange={(next) => {
          write(next);
          if (next !== '') warn(undefined);
        }}
      />
      <Form.Description text="The address of your account on Hyperliquid. Anybody can look it up, and nobody can trade with it. Never paste a private key." />
      <Form.Description text="It stays on this computer. Beta accounts can’t be shown here." />
    </Form>
  );
}
