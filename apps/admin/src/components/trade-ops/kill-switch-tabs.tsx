'use client';

import type { ReactNode } from 'react';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@intafaced/ui';

export type KillSwitchTab = 'trade' | 'copy-bots' | 'strategies';

export function KillSwitchTabs({
  trade,
  copyBots,
  strategies,
  initialTab = 'trade',
}: {
  trade: ReactNode;
  copyBots: ReactNode;
  strategies: ReactNode;
  initialTab?: KillSwitchTab;
}) {
  return (
    <Tabs defaultValue={initialTab}>
      <TabsList divider>
        <TabsTab value="trade">Trade module</TabsTab>
        <TabsTab value="copy-bots">Copy and bots</TabsTab>
        <TabsTab value="strategies">Live strategies</TabsTab>
      </TabsList>
      <TabsPanel value="trade" className="pt-4">
        {trade}
      </TabsPanel>
      <TabsPanel value="copy-bots" className="pt-4">
        {copyBots}
      </TabsPanel>
      <TabsPanel value="strategies" className="pt-4">
        {strategies}
      </TabsPanel>
    </Tabs>
  );
}
