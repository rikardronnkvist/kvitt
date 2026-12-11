import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, MapPin, UserPlus } from 'lucide-react';
import Logo from '../components/Logo.jsx';
import { get, post } from '../api/client.js';
import { getPasskeyErrorMessage, registerWithPasskey } from '../auth/passkey.js';
import ErrorText from '../components/ErrorText.jsx';
import PasskeyLogin from '../components/PasskeyLogin.jsx';
import DevboxLogin from '../components/DevboxLogin.jsx';
import { formatDate, formatRange } from '../lib/format.js';
import { getToken, setToken } from '../lib/session.js';
import { t } from '../lib/i18n.js';

export default function JoinTrip() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [invite, setInvite] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [loggedIn, setLoggedIn] = useState(Boolean(getToken()));

  useEffect(() => {
    get(`/api/trip-invites/${encodeURIComponent(token)}`)
      .then((data) => setInvite(data.trip))
      .catch(() => setInvalid(true));
  }, [token]);

  const accept = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await post(`/api/trip-invites/${encodeURIComponent(token)}/accept`);
      navigate(`/trips/${result.trip_id}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const register = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await registerWithPasskey(name.trim(), token);
      setToken(data.token);
      setLoggedIn(true);
      await accept();
    } catch (err) {
      setError(getPasskeyErrorMessage(err, 'register'));
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-5 px-4 py-8">
      <div className="flex items-center justify-center gap-2 text-xl font-bold text-brand">
        <Logo size={36} />{t('app.name')}
      </div>

      {invalid && <ErrorText message={t('join.invalid')} />}
      {!invite && !invalid && <p className="text-center text-secondary">{t('common.loading')}</p>}

      {invite && (
        <>
          <div className="card flex flex-col gap-2 p-5">
            <p className="m-0 text-xs font-semibold uppercase tracking-wide text-secondary">{t('join.title')}</p>
            <h1 className="m-0 text-2xl font-bold">{invite.name}</h1>
            {invite.area && <p className="m-0 flex items-center gap-1 text-sm text-secondary"><MapPin size={14} aria-hidden="true" />{invite.area}</p>}
            {invite.description && <p className="m-0 whitespace-pre-line text-sm">{invite.description}</p>}
            {invite.date_options.length > 0 && (
              <p className="m-0 flex flex-wrap items-center gap-1 text-sm">
                <CalendarDays size={14} aria-hidden="true" />
                {invite.date_options.map((option) => formatRange(option.start_date, option.end_date)).join(' · ')}
              </p>
            )}
            <p className="m-0 text-sm text-secondary">
              {invite.created_by_name ? `${t('join.invitedBy', { name: invite.created_by_name })} · ` : ''}
              {t('join.participants', { count: invite.participant_count })}
            </p>
            {invite.response_deadline && (
              <p className="m-0 text-sm font-semibold text-accent">{t('trip.deadline', { date: formatDate(invite.response_deadline) })}</p>
            )}
          </div>

          <ErrorText message={error} />

          {loggedIn ? (
            <button type="button" className="btn-primary" disabled={busy} onClick={accept}>{t('join.accept')}</button>
          ) : (
            <>
              <div className="card flex flex-col gap-3 p-5">
                <p className="m-0 text-sm font-semibold">{t('auth.alreadyHaveAccount')}</p>
                <PasskeyLogin onLoggedIn={() => { setLoggedIn(true); accept(); }} />
                <DevboxLogin onLoggedIn={() => { setLoggedIn(true); accept(); }} />
              </div>
              <form onSubmit={register} className="card flex flex-col gap-3 p-5">
                <p className="m-0 text-sm font-semibold">{t('auth.newHere')}</p>
                <label className="flex flex-col gap-1 text-sm" htmlFor="register-name">
                  {t('auth.yourName')}
                  <input id="register-name" className="field" required maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                <button type="submit" className="btn-secondary flex items-center justify-center gap-2" disabled={busy || !name.trim()}>
                  <UserPlus size={16} aria-hidden="true" />{t('auth.createAccount')}
                </button>
              </form>
            </>
          )}
        </>
      )}
    </main>
  );
}
