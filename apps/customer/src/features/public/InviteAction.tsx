import { useAppProduct } from '@intafaced/ui/product';
import { InviteActionApp } from './invite-action-app';
import { InviteActionLit, type InviteActionProps } from './invite-action-lit';

export function InviteAction(props: InviteActionProps) {
  return useAppProduct() === 'desktop' ? <InviteActionApp {...props} /> : <InviteActionLit {...props} />;
}
