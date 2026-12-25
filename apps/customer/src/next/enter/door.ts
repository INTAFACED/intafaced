/** The door's part of the plug lives for the page. Loading the sheet for the first time starts its one sign-out listener. */
import { pageSession } from '../../features/session/page-session';
import { createDoor } from '../live/door';
import { takeFromMail } from '../live/door/from-mail';
import { ownWallet } from '../live/door/own-wallet';
import { api, userId } from '../live/services';
import { madeOne, pick } from '../live/wallet';

export const door = createDoor({
  api: () => api.read(),
  signedIn: () => userId.read() !== null,
  watch: userId.watch,
  arrive: pageSession.commit,
  look: () => pageSession.retryRestore(),
  wallet: () => ownWallet(api.read(), madeOne, () => pick(true)),
  fromMail: () => takeFromMail(location, (to) => history.replaceState(history.state, '', to)),
});
