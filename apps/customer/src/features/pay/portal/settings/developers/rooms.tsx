import type { RoomDef } from '../../rooms-model';
import type { PortalRoom } from '../../routes';
import { developersCopy as c } from './copy';
import { KeysRoom } from './Keys';
import { LinkButton } from '../../volt/parts';

export const developersRooms: Record<PortalRoom, RoomDef> = {
  'developer-keys': {
    header: () => ({
      title: c.t('keysTitle'),
      purpose: c.t('keysPurpose'),
      action: <LinkButton href="#create">{c.t('createKeyAction')}</LinkButton>,
    }),
    here: '/pay/developer/keys',
    render: (_route, { authority }) => <KeysRoom scopes={authority?.scopes ?? []} />,
  },
};
