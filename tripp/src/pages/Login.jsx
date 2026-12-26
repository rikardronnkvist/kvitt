import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QrCode, ScanLine } from 'lucide-react';
import Logo from '../components/Logo.jsx';
import PasskeyLogin from '../components/PasskeyLogin.jsx';
import DevboxLogin from '../components/DevboxLogin.jsx';
import QrLoginModal from '../components/QrLoginModal.jsx';
import QrScannerModal from '../components/QrScannerModal.jsx';
import EmbeddedBrowserNotice from '../components/EmbeddedBrowserNotice.jsx';
import { useQrScanner } from '../hooks/useQrScanner.js';
import { consumeAfterLogin } from '../lib/session.js';
import { t } from '../lib/i18n.js';
import { getTagline } from '../lib/tagline.js';

export default function Login() {
  const navigate = useNavigate();
  const [qrLoginOpen, setQrLoginOpen] = useState(false);
  const { scannerOpen, openScanner, closeScanner, onDetected } = useQrScanner();
  const [devboxAvailable, setDevboxAvailable] = useState(null);
  const [devboxExpanded, setDevboxExpanded] = useState(false);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const devboxHeadingRef = useRef(null);

  return (
    <main className="auth-page">
      <section className="card auth-card">
        <div className="auth-header flex items-center gap-4">
          <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--accent-soft)]">
            <Logo size={64} />
          </div>
          <div className="space-y-1">
            <h1 className="auth-title">{t('auth.loginTitle')}</h1>
            <p className="m-0 text-sm text-secondary">{getTagline()}</p>
          </div>
        </div>
        <EmbeddedBrowserNotice forceShow={passkeyFailed} />
        <div className="auth-body">
          <p className="m-0 text-sm text-secondary">{t('auth.loginHint')}</p>
          <div className="auth-actions">
            <PasskeyLogin
              buttonClassName="btn-secondary login-passkey w-full"
              disabled={devboxAvailable === null}
              onOpenDevbox={devboxAvailable ? () => { setDevboxExpanded(true); devboxHeadingRef.current?.focus(); } : undefined}
              onPasskeyFailure={() => setPasskeyFailed(true)}
              onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })}
            />
            <button type="button" className="btn-secondary w-full" onClick={() => setQrLoginOpen(true)}>
              <QrCode size={16} aria-hidden="true" />{t('auth.loginQr')}
            </button>
            <button type="button" className="btn-secondary w-full" onClick={openScanner}>
              <ScanLine size={16} aria-hidden="true" />{t('auth.scanQr')}
            </button>
          </div>
          <DevboxLogin onAvailability={setDevboxAvailable} expanded={devboxExpanded} setExpanded={setDevboxExpanded} headingRef={devboxHeadingRef} onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })} />
          <div className="auth-footer text-secondary">
            <p className="m-0">{t('auth.noAccount')}</p>
            <Link to="/about">{t('auth.aboutLink')}</Link>
          </div>
        </div>
      </section>
      {qrLoginOpen && <QrLoginModal onClose={() => setQrLoginOpen(false)} onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })} />}
      {scannerOpen && <QrScannerModal onClose={closeScanner} onDetected={onDetected} />}
    </main>
  );
}
