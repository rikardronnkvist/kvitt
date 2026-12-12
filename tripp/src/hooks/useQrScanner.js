import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../api/client.js';
import { parseScannedCode } from '../lib/qrCode.js';
import { t } from '../lib/i18n.js';

export function useQrScanner() {
  const navigate = useNavigate();
  const [scannerOpen, setScannerOpen] = useState(false);
  const scannerActiveRef = useRef(false);

  useEffect(() => () => { scannerActiveRef.current = false; }, []);

  const openScanner = () => {
    scannerActiveRef.current = true;
    setScannerOpen(true);
  };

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

  return { scannerOpen, openScanner, closeScanner, onDetected };
}
