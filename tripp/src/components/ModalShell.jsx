import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { t } from '../lib/i18n.js';

export default function ModalShell({ title, description, onClose, children }) {
  const dialogRef = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--text)] shadow-[var(--shadow-soft)] backdrop:bg-black/60"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="m-0 text-xl font-semibold">{title}</h2>
          {description && <p className="mb-0 mt-1 text-sm text-secondary">{description}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg">
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="mt-6">{children}</div>
    </dialog>
  );
}
