import { useEffect, useRef, useState } from 'react';
import { ChevronDown, QrCode } from 'lucide-react';
import { get, post } from '../api/client.js';
import { createQrDataUrl, isValidQrSession, verifyQrLoginJwt } from '../lib/qrCode.js';
import { setToken } from '../lib/session.js';
import { t } from '../lib/i18n.js';
import ErrorText from './ErrorText.jsx';
import ModalShell from './ModalShell.jsx';

const POLL_INTERVAL_MS = 3000;

export default function QrLoginModal({ onClose, onLoggedIn }) {
  const [session, setSession] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [qrError, setQrError] = useState('');
  const [showUrl, setShowUrl] = useState(false);
  const onLoggedInRef = useRef(onLoggedIn);
  onLoggedInRef.current = onLoggedIn;

  useEffect(() => {
    let active = true;
    let timer;

    const start = async () => {
      let data;
      try {
        data = await post('/api/auth/qr-login', {});
        if (!isValidQrSession(data)) throw new Error(t('qrLogin.createFailed'));
      } catch {
        if (active) {
          setError(t('qrLogin.createFailed'));
          setStatus('error');
        }
        return;
      }
      if (!active) return;
      setSession(data);
      setStatus('pending');
      try {
        setQrDataUrl(createQrDataUrl(data.loginUrl));
      } catch {
        setQrError(t('qrLogin.qrCreateFailed'));
      }

      const poll = async () => {
        try {
          const result = await get(`/api/auth/qr-login/${data.token}/status`);
          if (!active) return;
          if (result.status === 'expired') {
            setStatus('expired');
            return;
          }
          if (result.status === 'completed') {
            setStatus('completed');
            try {
              const claim = await post(`/api/auth/qr-login/${data.token}/claim`, { claimSecret: data.claimSecret });
              if (!active) return;
              if (!await verifyQrLoginJwt(claim?.jwt)) throw new Error(t('qrLogin.claimFailed'));
              if (!active) return;
              setToken(claim.jwt);
              onLoggedInRef.current();
            } catch {
              if (active) {
                setError(t('qrLogin.claimFailed'));
                setStatus('error');
              }
            }
            return;
          }
          if (result.status !== 'pending') throw new Error(t('qrLogin.pollFailed'));
          setError('');
        } catch {
          if (!active) return;
          setError(t('qrLogin.pollFailed'));
        }
        if (active) timer = setTimeout(poll, POLL_INTERVAL_MS);
      };
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    void start();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  return (
    <ModalShell title={t('qrLogin.modalTitle')} description={t('qrLogin.modalDescription')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex justify-center">
          {status === 'pending' && qrDataUrl ? (
            <img src={qrDataUrl} alt={t('qrLogin.qrAlt')} className="aspect-square w-64 max-w-full rounded-lg bg-white p-2" />
          ) : (
            <div className="flex aspect-square w-64 max-w-full flex-col items-center justify-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--accent-soft)] p-4 text-center text-sm text-secondary">
              {status === 'completed' && <QrCode size={32} aria-hidden="true" />}
              {status === 'loading' && t('qrLogin.creating')}
              {status === 'pending' && (qrError || t('qrLogin.creating'))}
              {status === 'completed' && t('qrLogin.loggingIn')}
              {status === 'expired' && t('qrLogin.expired')}
              {status === 'error' && error}
            </div>
          )}
        </div>
        {status === 'pending' && (
          <>
            <p className="m-0 text-xs text-secondary">{t('qrLogin.hint')}</p>
            <button type="button" className="flex items-center gap-1 self-start text-xs text-secondary" onClick={() => setShowUrl((value) => !value)}>
              <ChevronDown size={14} aria-hidden="true" className={showUrl ? 'rotate-180' : ''} />
              {t('qrLogin.showLink')}
            </button>
            {showUrl && <p className="m-0 break-all rounded-lg border border-[var(--border)] p-2 text-xs">{session.loginUrl}</p>}
            <ErrorText message={qrError || error} />
          </>
        )}
      </div>
    </ModalShell>
  );
}
