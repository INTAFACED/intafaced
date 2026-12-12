import { useState, type ReactNode } from 'react';
import { Choice, Fields, Key, OptRow, Panel, PanelKeys, PLine, TextField } from '@intafaced/ui/app';
import { savePreferences, usePreferences } from '../../shared/preferences';
import { parseQuickSizes, quickSizesText } from './trading-settings';
import { tradingSettingsCopy } from './trading-settings-copy';

export function TradingSettings({ foot }: { foot?: ReactNode }) {
  const { t } = tradingSettingsCopy.useCopy();
  const preferences = usePreferences();
  const [text, setText] = useState(() => quickSizesText(preferences.quickSizes));
  const [note, setNote] = useState<'saved' | 'invalid' | 'tooMany' | null>(null);
  const bad = note === 'invalid' || note === 'tooMany';
  return (
    <Panel title={t('title')} id="view-trading" label={t('title')}>
      <PLine>{t('lead')}</PLine>
      <div className="app-optrow">
        <Choice checked disabled onChange={() => undefined}>
          {t('summary')}
        </Choice>
        <PLine>{t('summaryLocked')}</PLine>
      </div>
      <div className="app-optrow">
        <Choice checked={preferences.resetSizeOnSubmit} onChange={(checked) => savePreferences({ resetSizeOnSubmit: checked })}>
          {t('reset')}
        </Choice>
        <PLine>{t('resetHint')}</PLine>
      </div>
      <form
        className="app-optrow"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = parseQuickSizes(text);
          if (!parsed.ok) {
            setNote(parsed.reason);
            return;
          }
          savePreferences({ quickSizes: parsed.sizes });
          setText(quickSizesText(parsed.sizes));
          setNote('saved');
        }}
      >
        <Fields>
          <TextField
            label={t('quickSizes')}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setNote(null);
            }}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            bad={bad}
            aria-invalid={bad}
            hint={bad ? t(note) : t('quickSizesHint')}
          />
        </Fields>
        <PanelKeys>
          <Key variant="grey" type="submit">
            {t('save')}
          </Key>
        </PanelKeys>
        {note === 'saved' ? (
          <p role="status" className="app-pline">
            {t('saved')}
          </p>
        ) : null}
      </form>
      <OptRow name={t('share')}>
        <PLine>{t('shareOff')}</PLine>
      </OptRow>
      {foot}
    </Panel>
  );
}
