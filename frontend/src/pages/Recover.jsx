import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { post } from '../api/client.js';
import { getPasskeyErrorMessage, needsAppleRegistrationHelp, startRegistrationCompat } from '../auth/passkey.js';
import { t } from '../lib/i18n.js';
import ErrorMessage from '../components/ErrorMessage.jsx';
import PasskeyRegistrationHelp from '../components/PasskeyRegistrationHelp.jsx';
import { navigateAfterLogin } from '../lib/postLoginNavigation.js';

export function RecoveryDetails({ details, confirmed, onConfirm }) {
  if (!details?.confirmation_required) return null;
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">{t('recover.confirmDetailsTitle')}</p>
      <dl className="space-y-2 text-sm">
        <div>
          <dt className="text-[var(--text-secondary)]">{t('auth.fullName')}</dt>
          <dd className="m-0 break-words">{details.full_name || t('recover.notProvided')}</dd>
        </div>
        {details.phone_enabled && (
          <div>
            <dt className="text-[var(--text-secondary)]">{t('auth.phoneLabel')}</dt>
            <dd className="m-0 break-words">{details.phone || t('recover.notProvided')}</dd>
          </div>
        )}
      </dl>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={confirmed} onChange={(event) => onConfirm(event.target.checked)} />
        {t('recover.confirmDetails')}
      </label>
    </div>
  );
}

export default function Recover() {
  const navigate = useNavigate();
  const location = useLocation();
  const token = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.get('token') || '';
  }, [location.search]);

  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [registrationHelp, setRegistrationHelp] = useState('');
  const [details, setDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(true);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (!token) {
      navigate('/login', { replace: true });
    }
  }, [token, navigate]);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    setDetails(null);
    setConfirmed(false);
    setError('');
    setDetailsLoading(true);
    post(`/api/auth/passkey/recover/${encodeURIComponent(token)}/details`, {})
      .then((result) => { if (active) setDetails(result); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setDetailsLoading(false); });
    return () => { active = false; };
  }, [token]);

  const handleRecover = async () => {
    setError('');
    setRegistrationHelp('');
    setLoading(true);
    let registering = false;
    try {
      const encodedToken = encodeURIComponent(token);
      let data;
      if (details.devbox_available) {
        data = await post(`/api/auth/passkey/recover/${encodedToken}/devbox`, { confirmDetails: confirmed });
      } else {
        const optionsResponse = await post(`/api/auth/passkey/recover/${encodedToken}/options`, {});
        registering = true;
        const response = await startRegistrationCompat(optionsResponse.options);
        registering = false;
        data = await post(`/api/auth/passkey/recover/${encodedToken}/verify`, {
          requestId: optionsResponse.requestId,
          response,
          confirmDetails: confirmed,
        });
      }
      localStorage.setItem('token', data.token);
      setDone(true);
      setTimeout(() => navigateAfterLogin(navigate), 1500);
    } catch (err) {
      if (registering && needsAppleRegistrationHelp(err)) setRegistrationHelp(err.name);
      setError(registering ? getPasskeyErrorMessage(err, 'register') : (err?.message || t('common.genericError')));
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="surface-card w-full max-w-sm space-y-4 p-8 text-center">
          <p className="text-lg font-semibold">{t(details?.devbox_available ? 'recover.devboxRegistered' : 'recover.passkeyRegistered')}</p>
          <p className="text-sm text-[var(--text-secondary)]">{t('recover.autoLogin')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="surface-card w-full max-w-sm space-y-6 p-8">
        <div className="space-y-1">
          <p className="page-title">{t('recover.title')}</p>
          <p className="text-sm text-[var(--text-secondary)]">
            {t('recover.description')}
          </p>
        </div>

        <ErrorMessage message={error} />
        {registrationHelp && <PasskeyRegistrationHelp errorName={registrationHelp} />}

        {details?.devbox_available && <p className="text-sm text-[var(--text-secondary)]">{t('recover.devboxNotice')}</p>}
        <RecoveryDetails details={details} confirmed={confirmed} onConfirm={setConfirmed} />

        <button
          type="button"
          className="btn-primary w-full"
          onClick={handleRecover}
          disabled={loading || detailsLoading || !details || (details.confirmation_required && !confirmed)}
        >
          {loading ? t('recover.waiting') : t(details?.devbox_available ? 'recover.registerDevbox' : 'recover.registerNewPasskey')}
        </button>
      </div>
    </div>
  );
}
