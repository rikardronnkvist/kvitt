import { useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import { getDevboxUsers, loginWithDevbox } from '../lib/devbox.js';
import { t } from '../lib/i18n.js';
import ErrorText from './ErrorText.jsx';

export default function DevboxLogin({ onLoggedIn, disabled = false }) {
  const [users, setUsers] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    getDevboxUsers()
      .then((data) => {
        if (active) setUsers(data);
      })
      .catch((err) => {
        if (active) setError(err.message || t('auth.loadDevUsersFailed'));
      });
    return () => { active = false; };
  }, []);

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
    <div className="flex flex-col gap-3 rounded-lg border p-4" style={{ borderColor: 'var(--no)' }}>
      {users && (
        <>
          <p className="m-0 text-xs font-semibold uppercase tracking-wide text-secondary">{t('auth.devbox')}</p>
          {users.length ? users.map((user) => (
            <button key={user.id} type="button" className="btn-secondary flex w-full items-center justify-between gap-2 text-left" disabled={loading || disabled} onClick={() => login(user.id)}>
              <span className="flex flex-col">
                <span>{user.name}</span>
                {user.subtitle && <span className="text-xs text-secondary">{user.subtitle}</span>}
              </span>
              {user.is_admin && <Shield size={16} aria-label={t('auth.adminLabel')} />}
            </button>
          )) : <p className="m-0 text-sm text-secondary">{t('auth.noUsersFound')}</p>}
        </>
      )}
      <ErrorText message={error} />
    </div>
  );
}
