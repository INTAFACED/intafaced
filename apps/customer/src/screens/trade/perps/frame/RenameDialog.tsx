import { useState } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { perpsCopy } from '../copy';
import { LAYOUT_NAME_MAX, type PerpLayout, type Refusal } from '../layouts';

const REFUSAL_WORDS: Record<Exclude<Refusal, 'too-many' | 'last'>, 'Name blank' | 'Name too long' | 'Name taken'> = {
  blank: 'Name blank',
  'too-long': 'Name too long',
  taken: 'Name taken',
};

/** Rename: one field, its refusal said under it; nothing changes until it is accepted. */
export function RenameDialog({
  layout,
  close,
  rename,
}: {
  layout: PerpLayout;
  close: () => void;
  rename: (name: string) => Refusal | null;
}) {
  const { t } = perpsCopy.useCopy();
  const [name, setName] = useState(layout.name);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const words =
    refused && refused in REFUSAL_WORDS ? t(REFUSAL_WORDS[refused as keyof typeof REFUSAL_WORDS], { count: LAYOUT_NAME_MAX }) : undefined;
  return (
    <Dialog title={t('Rename title', { name: layout.name })} closeLabel={t('Close')} onClose={close} data-testid="perps-rename">
      <form
        className="pd-rename"
        onSubmit={(e) => {
          e.preventDefault();
          setRefused(rename(name));
        }}
      >
        <Field
          label={t('Layout name')}
          value={name}
          autoComplete="off"
          data-autofocus
          error={words}
          onChange={(e) => {
            setName(e.target.value);
            setRefused(null);
          }}
        />
        <div className="pd-dialog-keys">
          <Button tone="secondary" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button tone="primary" type="submit">
            {t('Save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
