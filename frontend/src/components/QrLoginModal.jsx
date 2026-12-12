import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createQrDataUrl } from '../lib/qrCode.js';
import { ChevronDown, QrCode } from 'lucide-react';
import ModalShell from './ModalShell.jsx';
import ErrorMessage from './ErrorMessage.jsx';
import { get, post } from '../api/client.js';
import { t } from '../lib/i18n.js';
import { navigateAfterLogin } from '../lib/postLoginNavigation.js';
import { getValidatedJwt, isQrLoginToken, verifyQrLoginJwt } from '../lib/qrLoginValidation.js';

const POLL_INTERVAL_MS = 3000;

export default function QrLoginModal({ onClose }) {
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [showUrl, setShowUrl] = useState(false);
  const pollRef = useRef(null);
  const activeRef = useRef(true);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const claimSession = useCallback(async (token, claimSecret) => {
    stopPolling();
    try {
      if (!isQrLoginToken(token)) throw new Error(t('qrLogin.claimFailed'));
      const result = await post(`/api/auth/qr-login/${token}/claim`, { claimSecret });
      if (!activeRef.current) return;
      const jwt = getValidatedJwt(result);
      if (!jwt) {
        throw new Error(t('qrLogin.claimFailed'));
      }
      if (!await verifyQrLoginJwt(jwt)) {
        throw new Error(t('qrLogin.claimFailed'));
      }
      localStorage.setItem('token', jwt);
      navigateAfterLogin(navigate);
    } catch {
      if (!activeRef.current) return;
      setError(t('qrLogin.claimFailed'));
      setStatus('error');
    }
  }, [navigate, stopPolling]);

  useEffect(() => {
    activeRef.current = true;

    post('/api/auth/qr-login', {})
      .then((data) => {
        if (!activeRef.current) return;
        if (!isQrLoginToken(data?.token) || typeof data.loginUrl !== 'string') {
          throw new Error(t('qrLogin.createFailed'));
        }
        setSession(data);
        setStatus('pending');

        try {
          setQrDataUrl(createQrDataUrl(data.loginUrl));
        } catch {
          setError(t('qrLogin.qrCreateFailed'));
        }

        pollRef.current = setInterval(async () => {
          if (!activeRef.current) return;
          try {
            const result = await get(`/api/auth/qr-login/${encodeURIComponent(data.token)}/status`);
            if (!activeRef.current) return;
            if (result.status === 'completed') {
              setStatus('completed');
              claimSession(data.token, data.claimSecret);
            } else if (result.status === 'expired') {
              stopPolling();
              setStatus('expired');
            }
          } catch {
            // transient error — keep polling
          }
        }, POLL_INTERVAL_MS);
      })
      .catch(() => {
        if (!activeRef.current) return;
        setError(t('qrLogin.createFailed'));
        setStatus('error');
      });

    return () => {
      activeRef.current = false;
      stopPolling();
    };
  }, [claimSession, stopPolling]);

  const handleClose = () => {
    stopPolling();
    onClose();
  };

  return (
    <ModalShell
      compact
      title={t('qrLogin.modalTitle')}
      description={t('qrLogin.modalDescription')}
      onClose={handleClose}
    >
      <div className="flex flex-col gap-4">
        <div className="flex justify-center">
          {status === 'loading' && (
            <div className="flex aspect-square w-64 max-w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--app-surface-muted)] p-4 text-center text-sm text-[var(--text-secondary)]">
              {t('qrLogin.creating')}
            </div>
          )}
          {status === 'pending' && qrDataUrl && (
            <img
              src={qrDataUrl}
              alt={t('qrLogin.qrAlt')}
              className="aspect-square w-64 max-w-full rounded-lg bg-white p-2"
            />
          )}
          {status === 'pending' && !qrDataUrl && !error && (
            <div className="flex aspect-square w-64 max-w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--app-surface-muted)] p-4 text-center text-sm text-[var(--text-secondary)]">
              {t('qrLogin.creating')}
            </div>
          )}
          {status === 'completed' && (
            <div className="flex aspect-square w-64 max-w-full flex-col items-center justify-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-surface-muted)] p-4 text-center text-sm text-[var(--text-secondary)]">
              <QrCode className="h-8 w-8 text-[var(--accent)]" />
              {t('qrLogin.loggingIn')}
            </div>
          )}
          {(status === 'expired' || status === 'error') && (
            <div className="flex aspect-square w-64 max-w-full flex-col items-center justify-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-surface-muted)] p-4 text-center text-sm text-[var(--text-secondary)]">
              {status === 'expired' ? t('qrLogin.expired') : (error || t('qrLogin.createFailed'))}
            </div>
          )}
        </div>

        {status === 'pending' && (
          <p className="m-0 text-xs text-[var(--text-secondary)]">
            {t('qrLogin.hint')}
          </p>
        )}

        {status === 'pending' && session?.loginUrl && (
          <>
            <button
              type="button"
              className="qr-modal-link flex items-center gap-1 self-start text-[var(--text-secondary)]"
              onClick={() => setShowUrl((v) => !v)}
            >
              <ChevronDown size={14} aria-hidden="true" className={showUrl ? 'rotate-180' : ''} />
              {t('qrLogin.showLink')}
            </button>
            {showUrl && (
              <p className="m-0 break-all rounded-lg border border-[var(--border-strong)] p-2 text-xs">
                {session.loginUrl}
              </p>
            )}
          </>
        )}

        {status !== 'expired' ? <ErrorMessage message={error} className="m-0" /> : null}
      </div>
    </ModalShell>
  );
}
