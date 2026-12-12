import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Shield } from 'lucide-react';
import { getDevboxUsers, loginWithDevbox } from '../lib/devbox.js';
import { t } from '../lib/i18n.js';
import ErrorText from './ErrorText.jsx';

export default function DevboxLogin({ onLoggedIn, disabled = false, onAvailability, expanded, setExpanded, headingRef }) {
  const [users, setUsers] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    getDevboxUsers()
      .then((data) => {
        if (active) {
          setUsers(data);
          onAvailability?.(data !== null);
        }
      })
      .catch((err) => {
        if (active) setError(err.message || t('auth.loadDevUsersFailed'));
      });
    return () => { active = false; };
  }, [onAvailability]);

  const login = async (userId) => {
    setError('');
    setLoading(true);
    try {
      await loginWithDevbox(userId);
      onLoggedIn();
    } catch (err) {
      setError(err.message || t('auth.loginDevUserFailed'));
    } finally {
      setLoading(false);
    }
  };

  if (!users && !error) return null;

  return (
    <div className={`fixed bottom-4 right-4 z-50 flex max-h-[60dvh] flex-col gap-2 overflow-hidden rounded-lg border bg-[var(--surface)] p-3 shadow-lg ${expanded ? 'w-[min(17rem,calc(100vw-2rem))]' : 'w-40'}`} style={{ borderColor: 'var(--no)' }}>
      <button ref={headingRef} type="button" className="flex min-h-8 items-center justify-between gap-2 text-left text-xs font-semibold uppercase tracking-wide text-secondary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {t('auth.devbox')}
        {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
      </button>
      {expanded && (
        <div className="flex flex-col gap-1 overflow-y-auto">
          {users && (users.length ? users.map((user) => (
            <button key={user.id} type="button" className="btn-secondary devbox-user flex w-full items-center justify-between gap-2 text-left !min-h-8 !px-2 !py-1 !text-sm" disabled={loading || disabled} onClick={() => login(user.id)}>
              <span className="flex flex-col">
                <span>{user.name}</span>
                {user.subtitle && <span className="text-xs text-secondary">{user.subtitle}</span>}
              </span>
              {user.is_admin && <Shield size={16} aria-label={t('auth.adminLabel')} />}
            </button>
          )) : <p className="m-0 text-sm text-secondary">{t('auth.noUsersFound')}</p>)}
          <ErrorText message={error} />
        </div>
      )}
    </div>
  );
}
