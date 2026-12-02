// The bell's pieces (BellPopover and the row it shares with Home): the lit kit in @intafaced/ui/lit, beside the data pieces in
// ./data (same arrangement as features/home/screen/deps.ts and features/money/screen/deps.ts). The notifications centre itself draws with the
// Volt kit and never imports this file.
export { Button, Popover, PopoverContent, PopoverTitle, PopoverTrigger, StateBlock } from '@intafaced/ui/lit';
export * from './data';
