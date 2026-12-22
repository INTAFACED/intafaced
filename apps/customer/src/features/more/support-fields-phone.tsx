import { Button } from '@intafaced/ui/lit';
import { CheckField, SelectField, TextAreaField, TextField } from '@intafaced/ui/lit/templates';
import type { SupportFields } from './support-field-types';

export const PHONE_FIELDS: SupportFields = {
  Select: ({ required, ...props }) => <SelectField {...props} required={required} aria-required={required} />,
  Text: (props) => <TextField {...props} />,
  Area: (props) => <TextAreaField {...props} />,
  Check: (props) => <CheckField {...props} />,
  Press: (props) => <Button {...props} />,
};
