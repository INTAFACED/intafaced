import { createApiClient } from '../../shared/api';
import { guestLetter } from '../live/door/guest-letter';
import { mailLink } from '../live/door/mail-links';
import { FromMail } from './from-mail';
import { LetterPage } from './letter';
import type { MailAddress } from '../live/mail-address';

export function mailPage(address: MailAddress, leave: (to: string) => void) {
  return 'access' in address ? (
    <LetterPage mine={guestLetter(address, createApiClient)} />
  ) : (
    <FromMail link={mailLink(address, leave, createApiClient)} />
  );
}
