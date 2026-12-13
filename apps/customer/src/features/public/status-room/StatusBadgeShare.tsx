import { useState } from 'react';
import { ChooseField, Key, Panel, PanelKeys, TextAreaField, TextField } from '@intafaced/ui/app';
import type { StatusPage } from '../status';
import { statusCopy } from '../status-copy';

const statusBadgeUrl = (origin: string, componentId: string | null) =>
  `${origin}/api/notify/status/badge.svg${componentId ? `?component=${encodeURIComponent(componentId)}` : ''}`;

const escapeAttr = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function StatusBadgeShare({ components }: { components: StatusPage['components'] }) {
  const copy = statusCopy.useCopy();
  const [componentId, setComponentId] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | 'failed'>(false);
  const origin = typeof location === 'undefined' ? '' : location.origin;
  const image = statusBadgeUrl(origin, componentId);
  const alt = componentId ? `${components.find((c) => c.id === componentId)?.name ?? componentId} status` : copy.t('title');
  const snippet = `<a href="${escapeAttr(`${origin}/status`)}"><img src="${escapeAttr(image)}" alt="${escapeAttr(alt)}"></a>`;

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
    } catch {
      setCopied('failed');
    }
  }

  return (
    <Panel title={copy.t('shareTitle')} headingId="status-share" testId="status-share">
      <p className="app-pline">{copy.t('shareLead')}</p>
      <div className="app-fields">
        <ChooseField
          label={copy.t('shareWhat')}
          value={componentId ?? ''}
          onChange={(value) => {
            setComponentId(value || null);
            setCopied(false);
          }}
          options={[
            { value: '', label: copy.t('shareWholePage') },
            ...components.map((component) => ({ value: component.id, label: component.name })),
          ]}
        />
        <p className="app-pline">
          <img src={image} alt={alt} data-testid="status-share-image" />
        </p>
        <TextField
          label={copy.t('shareImageLink')}
          readOnly
          value={image}
          data-testid="status-share-url"
          onFocus={(event) => event.currentTarget.select()}
        />
        <TextAreaField
          label={copy.t('shareSnippet')}
          readOnly
          rows={3}
          value={snippet}
          data-testid="status-share-snippet"
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
      <PanelKeys>
        <Key variant="grey" onClick={() => void copySnippet()}>
          {copied === true ? copy.t('shareCopied') : copy.t('shareCopy')}
        </Key>
      </PanelKeys>
      {copied === 'failed' ? (
        <p className="app-pline" role="alert" data-testid="status-share-copy-failed">
          {copy.t('shareCopyFailed')}
        </p>
      ) : null}
    </Panel>
  );
}
