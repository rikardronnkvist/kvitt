import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { t } from '../lib/i18n.js';

export default function ModalShell({ title, description, onClose, children, compact = false }) {
  const dialogRef = useRef(null);

  useLayoutEffect(() => {
    if (!compact) return undefined;
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, [compact]);

  function handleBackdropClick(event) {
    if (event.target === event.currentTarget) onClose();
  }

  if (compact) {
    return (
      <dialog
        ref={dialogRef}
        className="qr-modal-dialog"
        aria-label={title}
        onCancel={(event) => { event.preventDefault(); onClose(); }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
        onClick={handleBackdropClick}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="m-0 text-xl font-semibold">{title}</h2>
            {description ? <p className="mb-0 mt-1 text-sm text-[var(--text-secondary)]">{description}</p> : null}
          </div>
          <button type="button" className="qr-modal-close" onClick={onClose} aria-label={t('common.close')}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-6">{children}</div>
      </dialog>
    );
  }

  return (
    <dialog open className="modal-backdrop app-shell-modal-backdrop" aria-label={title} onClick={handleBackdropClick}>
      <div className="modal-sheet app-shell-modal-sheet">
        <section className="space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="m-0 text-xl font-semibold">{title}</h2>
              {description ? <p className="m-0 text-sm text-[var(--text-secondary)]">{description}</p> : null}
            </div>
            <button type="button" className="icon-button shrink-0" onClick={onClose} aria-label={t('common.close')}>
              <X className="h-4 w-4" />
            </button>
          </div>
          {children}
        </section>
      </div>
    </dialog>
  );
}
