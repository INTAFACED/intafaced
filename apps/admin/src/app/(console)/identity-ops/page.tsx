import { redirect } from 'next/navigation';
import { requireModulePage } from '@/lib/module-page-guard';

export default function Page() {
  requireModulePage('identity-ops');
  redirect('/identity-ops/keys');
}
