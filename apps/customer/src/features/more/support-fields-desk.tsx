import { ChooseField, Key, TextAreaField, TextField, TickRow } from '@intafaced/ui/app';
import type { SupportFields } from './support-field-types';

const KEY_OF = { primary: 'lime', secondary: 'grey', quiet: 'quiet' } as const;

export const DESK_FIELDS: SupportFields = {
  Select: (props) => <ChooseField {...props} />,
  Text: ({ onChange, ...props }) => <TextField {...props} onChange={(event) => onChange(event.target.value)} />,
  Area: ({ onChange, ...props }) => <TextAreaField {...props} onChange={(event) => onChange(event.target.value)} />,
  Check: ({ label, checked, onChange }) => (
    <TickRow checked={checked} onChange={onChange}>
      {label}
    </TickRow>
  ),
  Press: ({ tone = 'secondary', ...props }) => <Key variant={KEY_OF[tone]} {...props} />,
};
