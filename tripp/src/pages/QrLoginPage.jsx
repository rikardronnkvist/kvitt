import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { checkPasskeyAvailability, getPasskeyErrorMessage, loginWithPasskey } from '../auth/passkey.js';
import Logo from '../components/Logo.jsx';
import ErrorText from '../components/ErrorText.jsx';
import { isQrLoginToken } from '../lib/qrCode.js';
import { getToken } from '../lib/session.js';
import { t } from '../lib/i18n.js';

export default function QrLoginPage() {
  const { token } = useParams();
  const [supported, setSupported] = useState(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const validToken = isQrLoginToken(token);

  useEffect(() => {
    let active = true;
    checkPasskeyAvailability()
      .then((available) => { if (active) setSupported(available); })
      .catch(() => { if (active) setSupported(false); });
    return () => { active = false; };
  }, []);

  const complete = async () => {
    if (!validToken) {
      setError(t('qrLogin.completeFailed'));
      return;
    }
    setError('');
    setLoading(true);
    try {
      const { token: jwt } = await loginWithPasskey();
      const response = await fetch(`/api/auth/qr-login/${token}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jwt }),
      });
      if (!response.ok) throw new Error(t('qrLogin.completeFailed'));
      setDone(true);
    } catch (err) {
      setError(getPasskeyErrorMessage(err, 'login'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <section className="card w-full max-w-[420px] space-y-8 p-7 shadow-[var(--shadow-soft)] sm:p-8">
        <div className="flex items-center gap-4">
          <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--accent-soft)]"><Logo size={64} /></div>
          <div>
            <h1 className="m-0 text-2xl font-semibold leading-tight">{t('auth.loginTitle')}</h1>
            {!done && <p className="mb-0 mt-1 text-sm text-secondary">{t('qrLogin.pageDescription')}</p>}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          {done ? (
            <>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--accent-soft)] p-4 text-center">
                <p className="m-0 font-semibold">{t('qrLogin.successTitle')}</p>
                <p className="mb-0 mt-1 text-sm text-secondary">{t('qrLogin.successDescription')}</p>
              </div>
              <Link to={getToken() ? '/' : '/login'} replace className="btn-primary flex w-full items-center justify-center">{t('qrLogin.returnToApp')}</Link>
            </>
          ) : (
            <>
              {!validToken && <ErrorText message={t('qrLogin.completeFailed')} />}
              {supported === false && <ErrorText message={t('auth.deviceNoPasskey')} />}
              <button type="button" className="btn-secondary login-passkey w-full" disabled={loading || supported !== true || !validToken} onClick={complete}>
                <KeyRound size={18} aria-hidden="true" />{loading ? t('qrLogin.startPasskey') : t('auth.login')}
              </button>
              <ErrorText message={error} />
            </>
          )}
        </div>
      </section>
    </main>
  );
}
