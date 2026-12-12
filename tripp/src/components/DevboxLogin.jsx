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
    <div className="devbox-panel" data-expanded={expanded}>
      <button ref={headingRef} type="button" className="devbox-heading" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {t('auth.devbox')}
        {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
      </button>
      {expanded && (
        <div className="devbox-users">
          {users && (users.length ? users.map((user) => (
            <button key={user.id} type="button" className="btn-secondary devbox-user" disabled={loading || disabled} onClick={() => login(user.id)}>
              <span className="devbox-user-name">
                <span>{user.name}</span>
                {user.subtitle && <span className="text-xs text-secondary">{user.subtitle}</span>}
              </span>
              {user.is_admin && <Shield size={16} className="shrink-0" aria-label={t('auth.adminLabel')} />}
            </button>
          )) : <p className="m-0 text-sm text-secondary">{t('auth.noUsersFound')}</p>)}
          <ErrorText message={error} />
        </div>
      )}
    </div>
  );
}
