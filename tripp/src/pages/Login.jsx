import { useNavigate } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import PasskeyLogin from '../components/PasskeyLogin.jsx';
import DevboxLogin from '../components/DevboxLogin.jsx';
import { consumeAfterLogin } from '../lib/session.js';
import { t } from '../lib/i18n.js';

export default function Login() {
  const navigate = useNavigate();
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <section className="card w-full max-w-[420px] space-y-8 p-7 shadow-[var(--shadow-soft)] sm:p-8">
        <div className="flex items-center gap-4">
          <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--accent-soft)]">
            <Logo size={64} />
          </div>
          <div className="space-y-1">
            <h1 className="m-0 text-2xl font-semibold leading-tight">{t('auth.loginTitle')}</h1>
            <p className="m-0 text-sm text-secondary">{t('app.headerTagline')}</p>
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <p className="m-0 text-sm text-secondary">{t('auth.loginHint')}</p>
          <PasskeyLogin
            buttonClassName="btn-secondary login-passkey w-full"
            onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })}
          />
          <DevboxLogin onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })} />
          <p className="m-0 text-center text-sm text-secondary">{t('auth.noAccount')}</p>
        </div>
      </section>
    </main>
  );
}
