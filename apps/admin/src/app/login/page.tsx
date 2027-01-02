import { FounderLogin } from '@/components/founder-login';
import { wantedPage } from '@/lib/wanted-page';

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { to } = await searchParams;
  return (
    <main className="adm-login">
      <div className="adm-brand adm-brand--stacked">
        <span className="adm-lockup adm-lockup--stacked" role="img" aria-label="INTAFACED" />
        <small>Founder console</small>
      </div>
      <h1>Sign in to your workspace</h1>
      <p>Use your INTAFACED identity and second factor.</p>
      <FounderLogin to={wantedPage(to)} />
    </main>
  );
}
