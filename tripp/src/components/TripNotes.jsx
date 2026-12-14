import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { t } from '../lib/i18n.js';
import ErrorText from './ErrorText.jsx';
import MarkdownText from './MarkdownText.jsx';

export default function TripNotes({ notes, canEdit, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [previousNotes, setPreviousNotes] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const startEditing = () => {
    setDraft(notes ?? '');
    setPreviousNotes(notes ?? null);
    setError('');
    setEditing(true);
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSave(draft === '' ? null : draft, previousNotes);
      setEditing(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card flex flex-col gap-3 p-4" aria-labelledby="trip-notes-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="trip-notes-title" className="m-0 text-sm font-semibold uppercase tracking-wide text-secondary">{t('trip.notes')}</h2>
        {canEdit && !editing && (
          <button type="button" className="flex h-11 w-11 items-center justify-center text-secondary" onClick={startEditing} aria-label={t('trip.notesEdit')} title={t('trip.notesEdit')}>
            <Pencil size={17} aria-hidden="true" />
          </button>
        )}
      </div>
      {editing ? (
        <form className="flex flex-col gap-3" onSubmit={save}>
          <label htmlFor="trip-notes" className="text-sm text-secondary">{t('trip.markdownHint')}</label>
          <textarea id="trip-notes" className="field" rows={8} maxLength={10000} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={saving} />
          <ErrorText message={error} />
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => setEditing(false)}>{t('common.cancel')}</button>
            <button type="submit" className="btn-primary" disabled={saving || !canEdit || (draft === '' ? null : draft) === previousNotes}>{t('common.save')}</button>
          </div>
        </form>
      ) : notes ? <MarkdownText>{notes}</MarkdownText> : <p className="m-0 text-sm text-secondary">{t('trip.notesEmpty')}</p>}
    </section>
  );
}
