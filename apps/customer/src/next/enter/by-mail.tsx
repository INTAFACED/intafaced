/** The page of a link in one of our mails: a question with one press, or the letter of somebody who can't sign in. */
import { useState, type JSX } from 'react';
import type { ApiClient } from '../../shared/api';
import type { From } from '../live/door/by-mail';
import { takeGuestLetter } from '../live/door/guest-letter';
import { takeMailLink } from '../live/door/mail-links';
import { FromMail } from './from-mail';
import { LetterPage } from './letter';

export interface ByMailProps {
  from: From;
  leave: (to: string) => void;
  api: () => Pick<ApiClient, 'call'>;
}
export function ByMail({ from, leave, api }: ByMailProps): JSX.Element | null {
  const [link] = useState(() => takeMailLink(from, leave, api)),
    [letter] = useState(() => (link ? null : takeGuestLetter(from, leave, api)));
  return link ? <FromMail link={link} /> : letter && <LetterPage mine={letter} />;
}
