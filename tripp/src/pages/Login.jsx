import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QrCode, ScanLine } from 'lucide-react';
import { get } from '../api/client.js';
import Logo from '../components/Logo.jsx';
import PasskeyLogin from '../components/PasskeyLogin.jsx';
import DevboxLogin from '../components/DevboxLogin.jsx';
import QrLoginModal from '../components/QrLoginModal.jsx';
import QrScannerModal from '../components/QrScannerModal.jsx';
import { parseScannedCode } from '../lib/qrCode.js';
import { consumeAfterLogin } from '../lib/session.js';
import { t } from '../lib/i18n.js';
import { getTagline } from '../lib/tagline.js';

export default function Login() {
  const navigate = useNavigate();
  const [qrLoginOpen, setQrLoginOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [devboxAvailable, setDevboxAvailable] = useState(null);
  const [devboxExpanded, setDevboxExpanded] = useState(false);
  const devboxHeadingRef = useRef(null);
  const scannerActiveRef = useRef(false);

  useEffect(() => () => { scannerActiveRef.current = false; }, []);

  const closeScanner = () => {
    scannerActiveRef.current = false;
    setScannerOpen(false);
  };

  const onDetected = async (value) => {
    const target = parseScannedCode(value);
    if (!target) return t('scanner.invalidCode');
    let type = target.type;
    if (type === 'invite') {
      try {
        await get(`/api/trip-invites/${target.token}`);
        type = 'trip';
      } catch (error) {
        if (error.status !== 410) return t('scanner.checkFailed');
        try {
          await get(`/api/invite/${target.token}`);
          type = 'group';
        } catch (groupError) {
          return groupError.status === 410 ? t('scanner.invalidCode') : t('scanner.checkFailed');
        }
      }
    }
    if (!scannerActiveRef.current) return null;
    if (type === 'group') {
      try {
        const settings = await get('/api/settings');
        const origin = new URL(settings?.tripp?.kvitt_public_origin);
        if (!(origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === 'localhost'))
          || origin.origin !== settings.tripp.kvitt_public_origin || origin.username || origin.password) {
          return t('scanner.checkFailed');
        }
        if (!scannerActiveRef.current) return null;
        window.location.assign(`${origin.origin}/invite/${target.token}`);
      } catch {
        return t('scanner.checkFailed');
      }
    } else {
      closeScanner();
      navigate(type === 'login' ? `/qr-login/${target.token}` : `/join/${target.token}`);
    }
    return null;
  };

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <section className="card w-full max-w-[420px] space-y-8 p-7 shadow-[var(--shadow-soft)] sm:p-8">
        <div className="flex items-center gap-4">
          <div className="flex h-[88px] w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--accent-soft)]">
            <Logo size={64} />
          </div>
          <div className="space-y-1">
            <h1 className="m-0 text-2xl font-semibold leading-tight">{t('auth.loginTitle')}</h1>
            <p className="m-0 text-sm text-secondary">{getTagline()}</p>
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <p className="m-0 text-sm text-secondary">{t('auth.loginHint')}</p>
          <PasskeyLogin
            buttonClassName="btn-secondary login-passkey w-full"
            disabled={devboxAvailable === null}
            onOpenDevbox={devboxAvailable ? () => { setDevboxExpanded(true); devboxHeadingRef.current?.focus(); } : undefined}
            onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })}
          />
          <button type="button" className="btn-secondary flex w-full items-center justify-start gap-2 text-sm" onClick={() => setQrLoginOpen(true)}>
            <QrCode size={16} aria-hidden="true" />{t('auth.loginQr')}
          </button>
          <button type="button" className="btn-secondary flex w-full items-center justify-start gap-2 text-sm" onClick={() => { scannerActiveRef.current = true; setScannerOpen(true); }}>
            <ScanLine size={16} aria-hidden="true" />{t('auth.scanQr')}
          </button>
          <DevboxLogin onAvailability={setDevboxAvailable} expanded={devboxExpanded} setExpanded={setDevboxExpanded} headingRef={devboxHeadingRef} onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })} />
          <p className="m-0 text-center text-sm text-secondary">{t('auth.noAccount')}</p>
        </div>
      </section>
      {qrLoginOpen && <QrLoginModal onClose={() => setQrLoginOpen(false)} onLoggedIn={() => navigate(consumeAfterLogin(), { replace: true })} />}
      {scannerOpen && <QrScannerModal onClose={closeScanner} onDetected={onDetected} />}
    </main>
  );
}
