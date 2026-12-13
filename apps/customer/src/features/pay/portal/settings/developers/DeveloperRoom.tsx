import type { ReactNode } from 'react';
import type { PortalRoom } from '../../routes';
import { SettingsRoom, type Account } from '../../volt/SettingsRoom';
import { useSettingsBApi, type SettingsBApi } from '../b-client';
import { DeveloperNav } from './DeveloperNav';

function Live({ children }: { children: (api: SettingsBApi) => ReactNode }) {
  return <>{children(useSettingsBApi())}</>;
}

export function DeveloperRoom({
  room,
  explain,
  children,
}: {
  room: PortalRoom;
  explain: ReactNode;
  children: (api: SettingsBApi, account: Account) => ReactNode;
}) {
  return (
    <SettingsRoom index={<DeveloperNav room={room} />} explain={explain}>
      {(account) => <Live>{(api) => children(api, account)}</Live>}
    </SettingsRoom>
  );
}
