import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';

type Option = { value: string; label: string; lang?: string; disabled?: boolean };
type Own<T> = Omit<T, 'onChange' | 'value' | 'className' | 'id' | 'name'>;

type SelectProps = {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  hint?: ReactNode;
  required?: boolean;
};
type TextProps = Own<InputHTMLAttributes<HTMLInputElement>> & {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
};
type AreaProps = Own<TextareaHTMLAttributes<HTMLTextAreaElement>> & {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
};
type CheckProps = { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; required?: boolean };
type PressProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> & {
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
