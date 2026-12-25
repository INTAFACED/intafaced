import { requireModulePage } from '@/lib/module-page-guard';
import { SupportDeskPage } from './desk-page';

export default async function SupportPage() {
  requireModulePage('support');
  return <SupportDeskPage />;
}
