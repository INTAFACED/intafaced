import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { SettingsTemplate, type RoomState } from '@intafaced/ui/lit/templates';
import { uiCopy } from '../../../shared/ui-copy';
import { t as copyText } from '../copy';
import { BankTabs } from '../bank-frame/BankFrame';

export function BankSettingsRoom({
  title,
  description,
  state,
  retry,
  sectionsLabel,
  sections,
  index,
  explain,
  children,
}: {
  title: string;
  description: string;
  state: RoomState;
  retry?: () => void;
  sectionsLabel: string;
  sections: readonly (readonly [string, string])[];
  index?: ReactNode;
  explain: string;
  children: ReactNode;
}) {
  const ui = uiCopy.useCopy();
  return (
    <SettingsTemplate
      title={title}
      description={description}
      section={<BankTabs />}
      state={state}
      roomAction={
        retry ? (
          <Button tone="secondary" onClick={retry}>
            {ui.t('retry')}
          </Button>
        ) : (
          <a className="lt-button lt-button-secondary" href="/bank">
            {copyText('rooms.bank.overview')}
          </a>
        )
      }
      index={
        (state.kind === 'ready' && sections.length > 0) || index ? (
          <>
            {state.kind === 'ready' && sections.length > 0 ? (
              <nav aria-label={sectionsLabel}>
                <ul>
                  {sections.map(([id, name]) => (
                    <li key={id}>
                      <a className="lt-link" href={`#${id}`}>
                        {name}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
            {index}
          </>
        ) : undefined
      }
      sections={state.kind === 'ready' ? children : null}
      explain={<p>{explain}</p>}
    />
  );
}
