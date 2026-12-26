import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import {
  checkPasskeyAvailability, getLegacyRpIds, getPasskeyErrorMessage, loginWithLegacyPasskey, loginWithPasskey,
} from '../auth/passkey.js';
import { setToken } from '../lib/session.js';
import { t } from '../lib/i18n.js';
import ErrorText from './ErrorText.jsx';

export default function PasskeyLogin({ onLoggedIn, disabled = false, buttonClassName = 'btn-primary flex items-center justify-center gap-2', onOpenDevbox, onPasskeyFailure }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [supported, setSupported] = useState(true);
  const [hasLegacy, setHasLegacy] = useState(false);

  useEffect(() => {
    checkPasskeyAvailability().then(setSupported).catch(() => setSupported(false));
    getLegacyRpIds().then((ids) => setHasLegacy(ids.length > 0));
  }, []);

  const run = async (login) => {
    if (!supported) {
      setError(t('auth.deviceNoPasskey'));
      onPasskeyFailure?.();
      return;
    }
    setError('');
    setLoading(true);
    try {
      const data = await login();
      setToken(data.token);
      onLoggedIn();
    } catch (err) {
      setError(getPasskeyErrorMessage(err, 'login'));
      onPasskeyFailure?.();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <button type="button" className={buttonClassName} disabled={loading || disabled} onClick={onOpenDevbox || (() => run(loginWithPasskey))}>
        <KeyRound size={18} aria-hidden="true" />
        {loading ? t('common.loading') : t('auth.login')}
      </button>
      {hasLegacy && (
        <button type="button" className="btn-secondary" disabled={loading || disabled} onClick={() => run(loginWithLegacyPasskey)}>
          {t('auth.loginLegacy')}
        </button>
      )}
      <ErrorText message={error} />
    </div>
  );
}
