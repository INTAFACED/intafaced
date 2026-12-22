import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
import { ChooseField, Key, TextAreaField as AppArea, TextField as AppText, TickRow, useAppProduct } from '@intafaced/ui/app';
import { Button } from '@intafaced/ui/lit';
import { CheckField, SelectField, TextAreaField, TextField } from '@intafaced/ui/lit/templates';

type Option = { value: string; label: string; lang?: string; disabled?: boolean };
type Own<T> = Omit<T, 'onChange' | 'value' | 'className' | 'id' | 'name'>;

export type SelectProps = {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  hint?: ReactNode;
  required?: boolean;
};
export type TextProps = Own<InputHTMLAttributes<HTMLInputElement>> & {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
};
export type AreaProps = Own<TextareaHTMLAttributes<HTMLTextAreaElement>> & {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
};
export type CheckProps = { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; required?: boolean };
export type PressProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> & {
  tone?: 'primary' | 'secondary' | 'quiet';
  children: ReactNode;
};

export type SupportFields = {
  Select: (props: SelectProps) => ReactNode;
  Text: (props: TextProps) => ReactNode;
  Area: (props: AreaProps) => ReactNode;
  Check: (props: CheckProps) => ReactNode;
  Press: (props: PressProps) => ReactNode;
};

const PHONE: SupportFields = {
  Select: ({ required, ...props }) => <SelectField {...props} required={required} aria-required={required} />,
  Text: (props) => <TextField {...props} />,
  Area: (props) => <TextAreaField {...props} />,
  Check: (props) => <CheckField {...props} />,
  Press: (props) => <Button {...props} />,
};

const DESKTOP: SupportFields = {
  Select: (props) => <ChooseField {...props} />,
  Text: ({ onChange, ...props }) => <AppText {...props} onChange={(event) => onChange(event.target.value)} />,
  Area: ({ onChange, ...props }) => <AppArea {...props} onChange={(event) => onChange(event.target.value)} />,
  Check: ({ label, checked, onChange }) => (
    <TickRow checked={checked} onChange={onChange}>
      {label}
    </TickRow>
  ),
  Press: ({ tone, ...props }) => <Key variant={tone === 'quiet' ? 'quiet' : 'grey'} {...props} />,
};

export function useSupportFields(): SupportFields {
  return useAppProduct() === 'desktop' ? DESKTOP : PHONE;
}
