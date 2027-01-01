import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, History, ScanLine, QrCode, Shield } from 'lucide-react';
import { get, post } from '../api/client.js';
import PasskeyButton from '../components/PasskeyButton.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import EmbeddedBrowserNotice from '../components/EmbeddedBrowserNotice.jsx';
import PasskeyRegistrationHelp from '../components/PasskeyRegistrationHelp.jsx';
import QrScannerModal from '../components/QrScannerModal.jsx';
import QrLoginModal from '../components/QrLoginModal.jsx';
import { usePasskeyAuth } from '../hooks/usePasskeyAuth.js';
import { formatPhoneNumber, getPhonePlaceholder, sanitizePhoneInput } from '../lib/phone.js';
import { useAppSettings } from '../hooks/useAppSettings.js';
import { applyThemePreference, getStoredThemePreference, getSystemTheme } from '../lib/theme.js';
import { extractInviteToken } from '../lib/inviteToken.js';
import { extractQrLoginPath } from '../lib/qrCode.js';
import { loadRegisterDraft, saveRegisterDraft } from '../lib/registerDraft.js';
import { t } from '../lib/i18n.js';
import { getInviteTokenFromSearch, navigateAfterLogin, rememberAccountDestination } from '../lib/postLoginNavigation.js';

function parseRegistrationToken(search) {
  const raw = search.startsWith('?') ? search.slice(1) : '';
  if (!raw) return '';

  if (!raw.includes('=')) {
    try {
      return decodeURIComponent(raw);
    } catch {
      return '';
    }
  }

  const params = new URLSearchParams(search);
  return params.get('token') || params.get('invite') || params.get('key') || '';
}

function useRegistrationAccess({ isRegisterMode, registrationToken, navigate }) {
  const [checkingRegistrationToken, setCheckingRegistrationToken] = useState(false);
  const [registrationTokenChecked, setRegistrationTokenChecked] = useState(false);
  const [registrationTokenValid, setRegistrationTokenValid] = useState(false);
  const hasRegistrationToken = registrationToken.trim().length > 0;

  useEffect(() => {
    if (!isRegisterMode) {
      return;
    }

    if (!hasRegistrationToken) {
      setRegistrationTokenChecked(true);
      setRegistrationTokenValid(false);
      return;
    }

    let active = true;
    setCheckingRegistrationToken(true);
    setRegistrationTokenChecked(false);
    setRegistrationTokenValid(false);

    get(`/api/auth/passkey/register-access?token=${encodeURIComponent(registrationToken)}`)
      .then((data) => {
        if (!active) return;
        setRegistrationTokenValid(Boolean(data.allowed));
      })
      .catch(() => {
        if (!active) return;
        setRegistrationTokenValid(false);
      })
      .finally(() => {
        if (active) {
          setCheckingRegistrationToken(false);
          setRegistrationTokenChecked(true);
        }
      });

    return () => {
      active = false;
    };
  }, [isRegisterMode, hasRegistrationToken, registrationToken]);

  useEffect(() => {
    if (!isRegisterMode || checkingRegistrationToken || !registrationTokenChecked) {
      return;
    }
    if (!hasRegistrationToken || !registrationTokenValid) {
      navigate('/login');
    }
  }, [checkingRegistrationToken, hasRegistrationToken, isRegisterMode, navigate, registrationTokenChecked, registrationTokenValid]);

  return {
    hasRegistrationToken,
    checkingRegistrationToken,
    registrationTokenChecked,
    registrationTokenValid,
  };
}

function useDevboxUsers({ setError }) {
  const [devboxUsers, setDevboxUsers] = useState([]);
  const [devboxAvailable, setDevboxAvailable] = useState(null);
  const [devboxLoading, setDevboxLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setDevboxLoading(true);

    fetch('/api/auth/devbox/users')
      .then(async (response) => {
        if (!active) return;
        if (response.status === 404) {
          setDevboxAvailable(false);
          setDevboxUsers([]);
          return;
        }

        if (!response.ok) {
          let message = t('auth.loadDevUsersFailed');
          try {
            const data = await response.json();
            message = data.error || message;
          } catch {
            message = response.statusText || message;
          }
          throw new Error(message);
        }

        const data = await response.json();
        if (!Array.isArray(data.users)) throw new Error(t('auth.loadDevUsersFailed'));
        setDevboxUsers(data.users);
        setDevboxAvailable(true);
      })
      .catch((requestError) => {
        if (!active) return;
        setError(requestError.message || t('auth.loadDevUsersFailed'));
        setDevboxAvailable(null);
        setDevboxUsers([]);
      })
      .finally(() => {
        if (active) {
          setDevboxLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [setError]);

  return { devboxUsers, devboxAvailable, devboxLoading };
}

function RegistrationNotice({ hasRegistrationToken, checkingRegistrationToken, hasValidRegistrationToken }) {
  if (!hasRegistrationToken) {
    return (
      <p className="m-0 rounded-lg border border-[var(--border-strong)] bg-[var(--app-surface-muted)] px-3 py-2 text-sm text-[var(--text-secondary)]">
        {t('auth.registerClosed')}
      </p>
    );
  }

  if (checkingRegistrationToken) {
    return (
      <p className="m-0 rounded-lg border border-[var(--border-strong)] bg-[var(--app-surface-muted)] px-3 py-2 text-sm text-[var(--text-secondary)]">
        {t('auth.registerLinkVerifying')}
      </p>
    );
  }

  if (!hasValidRegistrationToken) {
    return (
      <p className="m-0 rounded-lg border border-[color:color-mix(in_srgb,var(--danger)_20%,transparent)] bg-[color:color-mix(in_srgb,var(--danger)_8%,transparent)] px-3 py-2 text-sm text-[var(--danger)]">
        {t('auth.registerLinkInvalid')}
      </p>
    );
  }

  return null;
}

function RegisterSection({
  hasRegistrationToken,
  checkingRegistrationToken,
  hasValidRegistrationToken,
  registerForm,
  setRegisterForm,
  phoneEnabled,
  phoneFormat,
  isBusy,
  hasValidRegisterName,
  passkeyLoading,
  devboxAvailable,
  retry,
  onPasskeySignup,
}) {
  return (
    <>
      <RegistrationNotice
        hasRegistrationToken={hasRegistrationToken}
        checkingRegistrationToken={checkingRegistrationToken}
        hasValidRegistrationToken={hasValidRegistrationToken}
      />
      <label className="field-label">
        {t('auth.fullName')}
        <input
          name="full_name"
          value={registerForm.full_name}
          onChange={(event) => setRegisterForm((previous) => ({ ...previous, full_name: event.target.value }))}
          disabled={!hasValidRegistrationToken}
          minLength={3}
        />
      </label>
      {phoneEnabled ? (
        <label className="field-label">
          {t('auth.phoneLabel')}
          <input
            name="phone"
            type="tel"
            value={registerForm.phone}
            onChange={(event) => setRegisterForm((previous) => ({ ...previous, phone: sanitizePhoneInput(event.target.value) }))}
            onBlur={(event) => setRegisterForm((previous) => ({ ...previous, phone: formatPhoneNumber(event.target.value, phoneFormat) }))}
            disabled={!hasValidRegistrationToken}
            placeholder={getPhonePlaceholder(phoneFormat)}
            autoComplete="tel"
            pattern="[\d+\-\s]*"
          />
        </label>
      ) : null}
      <div className="space-y-4">
        <PasskeyButton
          label={t(devboxAvailable ? 'auth.signupDevbox' : retry ? 'auth.retrySignup' : 'auth.signupPasskey')}
          loadingLabel={t('auth.startPasskey')}
          loading={passkeyLoading}
          disabled={isBusy || !hasValidRegistrationToken || !hasValidRegisterName}
          onClick={onPasskeySignup}
        />
      </div>
    </>
  );
}

function LoginSection({
  isBusy,
  devboxAvailable,
  passkeyLoading,
  handlePasskeyLogin,
  legacyPasskeyAvailable,
  handleLegacyPasskeyLogin,
  setIsScannerOpen,
  setIsQrLoginOpen,
}) {
  return (
    <div className="auth-actions">
      <PasskeyButton
        label={t('auth.loginPasskey')}
        loadingLabel={t('auth.startPasskey')}
        loading={passkeyLoading}
        disabled={isBusy || devboxAvailable === null}
        onClick={handlePasskeyLogin}
      />
      {legacyPasskeyAvailable ? (
        <button type="button" className="btn-secondary w-full" disabled={isBusy} onClick={handleLegacyPasskeyLogin}>
          <History className="h-4 w-4" />
          {t('auth.loginLegacyPasskey')}
        </button>
      ) : null}
      <button type="button" className="btn-secondary w-full" disabled={isBusy} onClick={() => setIsQrLoginOpen(true)}>
        <QrCode className="h-4 w-4" />
        {t('auth.loginQr')}
      </button>
      <button type="button" className="btn-secondary w-full" disabled={isBusy} onClick={() => setIsScannerOpen(true)}>
        <ScanLine className="h-4 w-4" />
        {t('auth.scanInviteQr')}
      </button>
    </div>
  );
}

function DevboxSection({ devboxUsers, isBusy, onLogin, expanded, setExpanded, headingRef }) {
  return (
    <div className="devbox-panel" data-expanded={expanded}>
      <button ref={headingRef} type="button" className="devbox-heading" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {t('auth.devbox')}
        {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
      </button>
      {expanded && <div className="devbox-users">
        {devboxUsers.length ? devboxUsers.map((user) => (
          <button
            key={user.id}
            type="button"
            className="btn-secondary devbox-user"
            onClick={() => onLogin(user.id)}
            disabled={isBusy}
          >
            <span className="devbox-user-name">
              <span>{user.name}</span>
              {user.subtitle ? <span className="text-xs text-[var(--text-secondary)]">{user.subtitle}</span> : null}
            </span>
            {user.is_admin ? (
              <Shield size={16} className="shrink-0" aria-label={t('auth.adminLabel')} />
            ) : null}
          </button>
        )) : (
          <p className="m-0 text-sm text-[var(--text-secondary)]">{t('auth.noUsersFound')}</p>
        )}
      </div>}
    </div>
  );
}

function AuthFooter({ isRegisterMode, hasRegistrationToken, registrationToken, inviteToken }) {
  const renderFooterContent = () => {
    if (!isRegisterMode) {
      if (!hasRegistrationToken) {
        return t('auth.registerRequiresInvite');
      }

      return (
        <>
          {t('auth.noAccount')} <Link to={inviteToken ? `/register?invite=${encodeURIComponent(inviteToken)}` : `/register?${encodeURIComponent(registrationToken)}`}>{t('auth.register')}</Link>
        </>
      );
    }

    return (
      <>
        {t('auth.alreadyHaveAccount')} <Link to={inviteToken ? `/login?invite=${encodeURIComponent(inviteToken)}` : '/login'}>{t('auth.login')}</Link>
      </>
    );
  };

  return (
    <div className="auth-footer text-[var(--text-secondary)]">
      <p className="m-0">{renderFooterContent()}</p>
      <Link to="/about">{t('auth.aboutLink')}</Link>
    </div>
  );
}

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { settings: appSettings } = useAppSettings();
  const isRegisterRoute = useMemo(() => location.pathname === '/register', [location.pathname]);
  const registrationToken = useMemo(() => parseRegistrationToken(location.search), [location.search]);
  const inviteToken = getInviteTokenFromSearch(location.search);
  const [registerForm, setRegisterForm] = useState(() => ({ phone: '', ...loadRegisterDraft(registrationToken) }));
  const [devboxLoginLoading, setDevboxLoginLoading] = useState(false);
  const [devboxExpanded, setDevboxExpanded] = useState(false);
  const devboxHeadingRef = useRef(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isQrLoginOpen, setIsQrLoginOpen] = useState(false);
  const [error, setError] = useState('');
  const isRegisterMode = isRegisterRoute;
  const {
    hasRegistrationToken,
    checkingRegistrationToken,
    registrationTokenValid,
  } = useRegistrationAccess({ isRegisterMode, registrationToken, navigate });
  const { devboxUsers, devboxAvailable, devboxLoading } = useDevboxUsers({ setError });
  const hasValidRegistrationToken = hasRegistrationToken && registrationTokenValid;
  const hasValidRegisterName = registerForm.full_name.trim().length >= 3;
  const {
    passkeyLoading,
    passkeyFailed,
    registrationHelp,
    legacyPasskeyAvailable,
    handlePasskeySignup,
    handlePasskeyLogin,
    handleLegacyPasskeyLogin,
  } = usePasskeyAuth({ navigate, setError });
  const isBusy = passkeyLoading || devboxLoading || devboxLoginLoading || checkingRegistrationToken || (isRegisterMode && devboxAvailable === null);

  const openDevbox = () => {
    setDevboxExpanded(true);
    devboxHeadingRef.current?.focus();
  };

  useEffect(() => {
    if (isRegisterMode && registrationToken) saveRegisterDraft(registrationToken, registerForm);
  }, [isRegisterMode, registrationToken, registerForm]);

  useEffect(() => {
    rememberAccountDestination(location.search);
  }, [location.search]);

  useEffect(() => {
    if (location.pathname !== '/login') {
      return undefined;
    }

    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = getSystemTheme();
      document.documentElement.dataset.themePreference = 'system';
    }

    return () => {
      applyThemePreference(getStoredThemePreference());
    };
  }, [location.pathname]);

  const onPasskeySignup = async () => {
    const displayName = registerForm.full_name.trim();
    if (displayName.length < 3) {
      setError(t('auth.nameMinChars'));
      return;
    }

    if (!hasValidRegistrationToken) {
      setError(t('auth.registerClosedShort'));
      return;
    }

    await handlePasskeySignup(
      displayName,
      appSettings.phone_enabled ? formatPhoneNumber(registerForm.phone, appSettings.phone_format) : '',
      registrationToken,
      devboxAvailable,
    );
  };

  const handleDevboxUserLogin = async (userId) => {
    setError('');
    setDevboxLoginLoading(true);
    try {
      const response = await post('/api/auth/devbox/login', { user_id: userId });
      localStorage.setItem('token', response.token);
      navigateAfterLogin(navigate);
    } catch (loginError) {
      setError(loginError.message || t('auth.loginDevUserFailed'));
    } finally {
      setDevboxLoginLoading(false);
    }
  };

  const handleScannedCode = (value) => {
    const inviteToken = extractInviteToken(value);
    if (inviteToken) {
      setIsScannerOpen(false);
      navigate(`/invite/${inviteToken}`);
      return;
    }

    const loginPath = extractQrLoginPath(value);
    if (loginPath) {
      setIsScannerOpen(false);
      navigate(loginPath, { state: { returnTo: location.pathname + location.search + location.hash } });
      return;
    }

    setError(t('scanner.invalidCode'));
  };

  return (
    <main className="auth-page">
      <section className="surface-card auth-card">
        <div className="space-y-4">
          <div className="auth-header flex items-center gap-4">
            <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--app-surface-muted)]">
              <img src="/kvitt.png" alt="Kvitt logo" className="h-16 w-16 object-contain" />
            </div>
            <div className="space-y-1">
              <h1 className="auth-title">{t('auth.loginTitle')}</h1>
              <p className="m-0 text-sm text-[var(--text-secondary)]">{window.__kvittConfig?.tagline || import.meta.env.VITE_TAGLINE || t('common.defaultTagline')}</p>
            </div>
          </div>
        </div>

        <EmbeddedBrowserNotice forceShow={passkeyFailed} />

        <form className="auth-body" onSubmit={(event) => event.preventDefault()}>
          {!isRegisterMode && <p className="m-0 text-sm text-[var(--text-secondary)]">{t('auth.loginHint')}</p>}
          {isRegisterMode ? (
            <RegisterSection
              hasRegistrationToken={hasRegistrationToken}
              checkingRegistrationToken={checkingRegistrationToken}
              hasValidRegistrationToken={hasValidRegistrationToken}
              registerForm={registerForm}
              setRegisterForm={setRegisterForm}
              phoneEnabled={appSettings.phone_enabled}
              phoneFormat={appSettings.phone_format}
              isBusy={isBusy}
              hasValidRegisterName={hasValidRegisterName}
              passkeyLoading={passkeyLoading}
              devboxAvailable={devboxAvailable}
              retry={Boolean(registrationHelp)}
              onPasskeySignup={onPasskeySignup}
            />
          ) : (
            <LoginSection
              isBusy={isBusy}
              devboxAvailable={devboxAvailable}
              passkeyLoading={passkeyLoading}
              handlePasskeyLogin={devboxAvailable ? openDevbox : handlePasskeyLogin}
              legacyPasskeyAvailable={legacyPasskeyAvailable}
              handleLegacyPasskeyLogin={handleLegacyPasskeyLogin}
              setIsScannerOpen={setIsScannerOpen}
              setIsQrLoginOpen={setIsQrLoginOpen}
            />
          )}

          <ErrorMessage message={error} />
          {isRegisterMode && registrationHelp && <PasskeyRegistrationHelp errorName={registrationHelp} formSaved />}

          <AuthFooter
            isRegisterMode={isRegisterMode}
            hasRegistrationToken={hasRegistrationToken}
            registrationToken={registrationToken}
            inviteToken={inviteToken}
          />
        </form>
      </section>

      {devboxAvailable ? (
        <DevboxSection devboxUsers={devboxUsers} isBusy={isBusy} onLogin={handleDevboxUserLogin} expanded={devboxExpanded} setExpanded={setDevboxExpanded} headingRef={devboxHeadingRef} />
      ) : null}

      {isScannerOpen ? (
        <QrScannerModal
          onClose={() => setIsScannerOpen(false)}
          onDetected={handleScannedCode}
        />
      ) : null}

      {isQrLoginOpen ? (
        <QrLoginModal onClose={() => setIsQrLoginOpen(false)} />
      ) : null}
    </main>
  );
}
