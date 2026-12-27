import { useEffect, useState } from 'react';
import {
  checkPasskeyAvailability,
  getLegacyRpIds,
  getPasskeyErrorMessage,
  loginWithLegacyPasskey,
  loginWithPasskey,
  registerWithPasskey,
} from '../auth/passkey.js';
import { t } from '../lib/i18n.js';
import { post } from '../api/client.js';
import { navigateAfterLogin } from '../lib/postLoginNavigation.js';

export function usePasskeyAuth({ navigate, setError }) {
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(true);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const [legacyPasskeyAvailable, setLegacyPasskeyAvailable] = useState(false);

  useEffect(() => {
    let active = true;
    checkPasskeyAvailability()
      .then((available) => {
        if (active) {
          setPasskeySupported(available);
        }
      })
      .catch(() => {
        if (active) {
          setPasskeySupported(false);
        }
      });

    getLegacyRpIds().then((rpIds) => {
      if (active) {
        setLegacyPasskeyAvailable(rpIds.length > 0);
      }
    });

    return () => {
      active = false;
    };
  }, []);

  const finishAuth = (data) => {
    localStorage.setItem('token', data.token);
    navigateAfterLogin(navigate);
  };

  const ensurePasskeySupport = () => {
    if (passkeySupported) {
      return true;
    }

    setError(t('auth.deviceNoPasskey'));
    setPasskeyFailed(true);
    return false;
  };

  const handlePasskeySignup = async (displayName, phone, registrationToken, devboxAvailable = false) => {
    if (!devboxAvailable && !ensurePasskeySupport()) {
      return;
    }

    setError('');
    setPasskeyFailed(false);
    setPasskeyLoading(true);
    try {
      const data = devboxAvailable
        ? await post('/api/auth/devbox/register', { displayName, phone, registration_token: registrationToken })
        : await registerWithPasskey(displayName, phone, registrationToken);
      finishAuth(data);
    } catch (error) {
      if (!error.status) setPasskeyFailed(true);
      setError(getPasskeyErrorMessage(error, 'register'));
    } finally {
      setPasskeyLoading(false);
    }
  };

  const runPasskeyLogin = async (login) => {
    if (!ensurePasskeySupport()) {
      return;
    }

    setError('');
    setPasskeyFailed(false);
    setPasskeyLoading(true);
    try {
      const data = await login();
      finishAuth(data);
    } catch (error) {
      setPasskeyFailed(true);
      setError(getPasskeyErrorMessage(error, 'login'));
    } finally {
      setPasskeyLoading(false);
    }
  };

  const handlePasskeyLogin = () => runPasskeyLogin(loginWithPasskey);
  const handleLegacyPasskeyLogin = () => runPasskeyLogin(loginWithLegacyPasskey);

  return {
    passkeyLoading,
    passkeyFailed,
    legacyPasskeyAvailable,
    handlePasskeySignup,
    handlePasskeyLogin,
    handleLegacyPasskeyLogin,
  };
}
