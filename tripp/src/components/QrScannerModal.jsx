import { useEffect, useRef, useState } from 'react';
import { Camera, Keyboard, Loader2 } from 'lucide-react';
import { t } from '../lib/i18n.js';
import ErrorText from './ErrorText.jsx';
import ModalShell from './ModalShell.jsx';

const ENVIRONMENT_CAMERA = '__environment__';

function getCameraError(error) {
  const message = `${error?.name || ''} ${error?.message || ''}`.toLowerCase();
  if (message.includes('permission') || message.includes('denied') || message.includes('notallowed')) return t('scanner.permissionDenied');
  if (message.includes('secure') || message.includes('https')) return t('scanner.secureRequired');
  if (message.includes('device') || message.includes('camera') || message.includes('input')) return t('scanner.cameraNotFound');
  return t('scanner.startFailed');
}

export default function QrScannerModal({ onClose, onDetected }) {
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const handledRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  const retryTimerRef = useRef(null);
  const activeRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState(null);
  onDetectedRef.current = onDetected;

  useEffect(() => {
    let active = true;
    activeRef.current = true;
    if (!navigator.mediaDevices?.getUserMedia) {
      setLoading(false);
      setError(t('scanner.deviceUnsupported'));
    } else {
      import('@zxing/browser')
        .then(({ BrowserCodeReader }) => BrowserCodeReader.listVideoInputDevices())
        .then((videoDevices) => {
          if (!active) return;
          const valid = videoDevices.filter((device) => device.deviceId);
          setDevices(valid);
          const preferred = valid.find((device) => /back|rear|environment/i.test(device.label || ''));
          setSelectedDeviceId(preferred?.deviceId || valid[0]?.deviceId || ENVIRONMENT_CAMERA);
        })
        .catch(() => { if (active) setSelectedDeviceId(ENVIRONMENT_CAMERA); });
    }
    return () => {
      active = false;
      activeRef.current = false;
      clearTimeout(retryTimerRef.current);
    };
  }, []);

  const detect = async (value) => {
    if (handledRef.current) return;
    handledRef.current = true;
    try {
      const message = await onDetectedRef.current(value.trim());
      if (!activeRef.current) return;
      if (message) {
        setError(message);
        retryTimerRef.current = setTimeout(() => { handledRef.current = false; }, 1500);
      }
    } catch (error) {
      if (!activeRef.current) return;
      setError(error.message || t('scanner.invalidCode'));
      handledRef.current = false;
    }
  };

  useEffect(() => {
    if (!selectedDeviceId) return undefined;
    let active = true;
    setLoading(true);
    setError('');

    const start = async () => {
      try {
        const { BrowserCodeReader, BrowserMultiFormatReader } = await import('@zxing/browser');
        if (!active) return;
        const reader = new BrowserMultiFormatReader();
        const onResult = (result) => { if (active && result) void detect(result.getText()); };
        const controls = selectedDeviceId === ENVIRONMENT_CAMERA
          ? await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, videoRef.current, onResult)
          : await reader.decodeFromVideoDevice(selectedDeviceId, videoRef.current, onResult);
        if (!active) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        if (selectedDeviceId === ENVIRONMENT_CAMERA) {
          BrowserCodeReader.listVideoInputDevices().then((items) => {
            if (active) setDevices(items.filter((device) => device.deviceId));
          }).catch(() => { if (active) setError(t('scanner.cameraListFailed')); });
        }
      } catch (cameraError) {
        if (active) setError(getCameraError(cameraError));
      } finally {
        if (active) setLoading(false);
      }
    };

    void start();
    return () => {
      active = false;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [selectedDeviceId]);

  return (
    <ModalShell title={t('scanner.modalTitle')} description={t('scanner.modalDescription')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {devices.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <Camera size={16} aria-hidden="true" />
            <span className="sr-only">{t('scanner.selectCamera')}</span>
            <select className="field flex-1" value={selectedDeviceId || ''} onChange={(event) => setSelectedDeviceId(event.target.value)}>
              {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || t('scanner.camera', { number: index + 1 })}</option>)}
            </select>
          </label>
        )}
        <div className="relative overflow-hidden rounded-lg border border-[var(--border)] bg-black">
          <video ref={videoRef} className="h-64 w-full object-cover" muted playsInline autoPlay />
          {loading && <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/50 text-sm text-white"><Loader2 size={16} className="animate-spin" aria-hidden="true" />{t('scanner.startingCamera')}</div>}
        </div>
        <p className="m-0 text-xs text-secondary">{t('scanner.manualHelp')}</p>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void detect(manualInput); }}>
          <input className="field min-w-0 flex-1" value={manualInput} onChange={(event) => setManualInput(event.target.value)} placeholder={t('scanner.manualPlaceholder')} aria-label={t('scanner.manualPlaceholder')} />
          <button type="submit" className="btn-secondary flex shrink-0 items-center gap-2"><Keyboard size={16} aria-hidden="true" />{t('scanner.open')}</button>
        </form>
        {error ? <ErrorText message={error} /> : <p className="m-0 text-xs text-secondary">{t('scanner.allowCameraHint')}</p>}
      </div>
    </ModalShell>
  );
}
