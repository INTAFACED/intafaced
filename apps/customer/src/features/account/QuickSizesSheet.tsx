import { useState, type ReactNode } from 'react';
import { Fields, Key, PLine, Rows, Sheet, TextField } from '@intafaced/ui/app';
import { savePreferences, usePreferences } from '../../shared/preferences';
import { parseQuickSizes, quickSizesText } from './trading-settings';
import { tradingSettingsCopy } from './trading-settings-copy';
import { SwitchRow } from './SettingsRows';

/** Settings' Quick sizes sheet (/view#quick, as drawn): the sizes, and the order form's after-send choice, one tap from the Quick sizes row. */
export function QuickSizesSheet({ onClose, foot }: { onClose: () => void; foot?: ReactNode }) {
  const { t } = tradingSettingsCopy.useCopy();
  const preferences = usePreferences();
  const [text, setText] = useState(() => quickSizesText(preferences.quickSizes));
  const [note, setNote] = useState<'saved' | 'invalid' | 'tooMany' | null>(null);
  const bad = note === 'invalid' || note === 'tooMany';
  return (
    <Sheet
      title={t('quickSizes')}
      onClose={onClose}
      test={false}
      foot={
        <Key variant="lime" type="submit" form="view-quick-sizes">
          {t('save')}
        </Key>
      }
    >
      <form
        id="view-quick-sizes"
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
        {note === 'saved' ? (
          <p role="status" className="app-pline">
            {t('saved')}
          </p>
        ) : null}
      </form>
      <Rows>
        <SwitchRow
          name={t('reset')}
          sub={t('resetHint')}
          checked={preferences.resetSizeOnSubmit}
          onChange={(checked) => savePreferences({ resetSizeOnSubmit: checked })}
        />
      </Rows>
      {foot}
      <PLine>{t('lead')}</PLine>
    </Sheet>
  );
}
