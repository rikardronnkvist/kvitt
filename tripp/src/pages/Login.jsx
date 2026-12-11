import { useNavigate } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import PasskeyLogin from '../components/PasskeyLogin.jsx';
import DevboxLogin from '../components/DevboxLogin.jsx';
import { consumeAfterLogin } from '../lib/session.js';
import { t } from '../lib/i18n.js';

export default function Login() {
  const navigate = useNavigate();
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <Logo size={96} />
        <h1 className="m-0 text-3xl font-bold text-brand">{t('app.name')}</h1>
        <p className="m-0 text-secondary">{t('app.tagline')}</p>
      </div>
      <div className="card flex flex-col gap-3 p-5">
        <p className="m-0 text-sm text-secondary">{t('auth.loginHint')}</p>
        <PasskeyLogin onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })} />
        <DevboxLogin onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })} />
        <p className="m-0 text-xs text-secondary">{t('auth.noAccount')}</p>
      </div>
    </main>
  );
}
